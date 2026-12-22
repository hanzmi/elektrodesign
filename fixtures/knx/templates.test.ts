import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ROOM_TEMPLATES,
  type RoomTemplate,
  roomTemplateSchema,
} from '../../packages/catalog/src/index';
import { History, type Id, type Project } from '../../packages/core/src/index';
import {
  type KnxPlanRequest,
  type RoomRequest,
  addControlLink,
  knxPlanCommands,
  planKnx,
} from '../../packages/electrical/src/index';
import cs from '../../apps/web/src/locales/cs.json';
import { type KnxHouse, buildKnxHouse, itemOf } from './house';

const plan = (
  s: KnxHouse,
  rooms: RoomRequest[],
  groupAddresses: KnxPlanRequest['groupAddresses'] = 'none',
) => planKnx(s.p, { rooms, groupAddresses }, { itemOf, ids: s.ids, templates: ROOM_TEMPLATES });
const room = (s: KnxHouse, key: string, over: Partial<RoomRequest> = {}): RoomRequest => ({
  roomId: s.rooms[key]!,
  variant: 'basic',
  ...over,
});
const status = (r: ReturnType<typeof plan>, i = 0) =>
  Object.fromEntries(r.rooms[i]!.slots.map((x) => [x.slotId, x.status]));
/** Navržené stisky „1S toggle“ a jejich cílový prvek. */
const presses = (r: ReturnType<typeof plan>) =>
  r.items.flatMap((i) =>
    i.kind === 'controlLink'
      ? [i.binding ? `${i.binding.key}${i.binding.long ? 'L' : 'S'} ${i.binding.action}` : 'čidlo']
      : [],
  );
const dataDir = new URL('../../packages/catalog/data/room-templates/', import.meta.url);

describe('datové soubory šablon', () => {
  it('projdou schématem, mají obě varianty a každý text má překlad', () => {
    const files = readdirSync(dataDir).map((f) =>
      roomTemplateSchema.parse(JSON.parse(readFileSync(new URL(f, dataDir), 'utf8'))),
    );
    expect(files.map((t) => t.id).sort()).toEqual([
      'bathroom',
      'bedroom',
      'child-room',
      'hall',
      'living-kitchen',
      'technical',
    ]);
    expect(ROOM_TEMPLATES).toHaveLength(files.length);
    const texts = cs.knxTemplate;
    for (const t of files) {
      expect(texts.name).toHaveProperty([t.id]);
      for (const v of Object.values(t.variants))
        for (const s of v.slots) expect(texts.slot).toHaveProperty([s.id]);
    }
  });

  it('chybnou šablonu odmítne: neznámý slot, povel k jinému druhu, stisk dvakrát, verze', () => {
    const bedroom = ROOM_TEMPLATES.find((t) => t.id === 'bedroom')!;
    const broken = (edit: (t: RoomTemplate) => void) => {
      const t = structuredClone(bedroom);
      edit(t);
      return roomTemplateSchema.safeParse(t).success;
    };
    expect(broken(() => {})).toBe(true);
    expect(broken((t) => (t.variants.basic.keys[0]!.slot = 'light.none'))).toBe(false);
    expect(broken((t) => (t.variants.basic.keys[0]!.action = 'up'))).toBe(false);
    expect(broken((t) => t.variants.basic.keys.push(t.variants.basic.keys[0]!))).toBe(false);
    expect(broken((t) => Object.assign(t, { schemaVersion: 2 }))).toBe(false);
  });
});

describe('párování šablony s místností', () => {
  it('spáruje přístroje ložnice a navrhne stisky; nic nedokresluje', () => {
    const s = buildKnxHouse();
    const r = plan(s, [room(s, 'bedroom')]);
    expect(r.rooms[0]).toMatchObject({ templateId: 'bedroom', unmatched: [] });
    expect(status(r)).toEqual({
      'button.main': 'matched',
      'light.main': 'matched',
      blind: 'matched',
      contact: 'matched',
    });
    expect(presses(r)).toEqual([
      '1S toggle',
      '1L brighter',
      '2S off',
      '2L darker',
      '3L up',
      '3S stepUp',
      '4L down',
      '4S stepDown',
    ]);
    expect(r.conflicts).toEqual([]);
    const devices = s.p.devices;
    for (const c of knxPlanCommands(r)) s.run(c);
    expect(s.p.devices).toBe(devices);
    // podruhé už není co navrhnout a nic se nehlásí jako konflikt
    const again = plan(s, [room(s, 'bedroom')]);
    expect(again.items).toEqual([]);
    expect(again.conflicts).toEqual([]);
  });

  it('chybějící přístroj a povel, který přístroj neumí, ohlásí', () => {
    const s = buildKnxHouse();
    const r = plan(s, [room(s, 'bath', { variant: 'comfort' })]);
    expect(status(r)).toMatchObject({
      'light.main': 'matched',
      'light.mirror': 'missing',
      blind: 'missing',
      motion: 'missing',
    });
    expect(presses(r)).toEqual(['1S toggle', '2S off']);
    // svítidlo je na spínacím kanálu
    expect(r.conflicts.map((c) => [c.code, c.key])).toEqual([
      ['notSupported', 1],
      ['notSupported', 2],
    ]);
  });

  it('víc možností vrátí k výběru a sám nevybírá', () => {
    const s = buildKnxHouse();
    const r = plan(s, [room(s, 'living')]);
    expect(status(r)).toMatchObject({
      'light.main': 'ambiguous',
      'light.kitchen': 'waiting',
      blind: 'ambiguous',
    });
    const main = r.rooms[0]!.slots.find((x) => x.slotId === 'light.main')!;
    expect(main.options.map((o) => o.deviceId)).toEqual([
      s.devices['cctA'],
      s.devices['cctB'],
      s.devices['mono'],
    ]);
    expect(presses(r)).toEqual([]);

    const [a, b] = main.options;
    const chosen = plan(s, [
      room(s, 'living', {
        choices: { 'light.main': a!.key, 'light.kitchen': b!.key, blind: null },
      }),
    ]);
    expect(status(chosen)).toMatchObject({
      'light.main': 'matched',
      'light.kitchen': 'matched',
      blind: 'omitted',
    });
    expect(() =>
      plan(s, [room(s, 'living', { choices: { 'light.main': a!.key, 'light.kitchen': a!.key } })]),
    ).toThrow(/dva sloty/);
    expect(() => plan(s, [room(s, 'living', { choices: { nic: null } })])).toThrow(/nemá slot/);
  });

  it('obsazené klávesy zůstanou celé beze změny a hlásí se jako konflikt', () => {
    const s = buildKnxHouse();
    const before = structuredClone(s.p.controlLinks);
    const options = plan(s, [room(s, 'living')]).rooms[0]!.slots;
    const [a, b] = options.find((x) => x.slotId === 'light.main')!.options;
    const r = plan(s, [
      room(s, 'living', {
        choices: {
          'light.main': a!.key,
          'light.kitchen': b!.key,
          blind: options.find((x) => x.slotId === 'blind')!.options[0]!.key,
        },
      }),
    ]);
    // volná je jen klávesa 5
    expect(presses(r)).toEqual(['5L up', '5S stepUp']);
    expect(new Set(r.conflicts.map((c) => `${c.code} ${c.key}`))).toEqual(
      new Set(['keyTaken 1', 'keyTaken 2', 'keyTaken 3', 'keyTaken 4', 'keyTaken 6']),
    );
    for (const c of knxPlanCommands(r)) s.run(c);
    expect(s.p.controlLinks).toMatchObject(before);
  });

  it('místnost bez jednoznačné šablony vrátí seznam; dvě stejně pojmenované se nepletou', () => {
    const s = buildKnxHouse();
    const r = plan(s, [room(s, 'roomA'), room(s, 'roomB')]);
    for (const x of r.rooms) {
      expect(x.templateId).toBeNull();
      expect(x.templateOptions).toEqual(['bedroom', 'child-room', 'living-kitchen']);
    }
    const chosen = plan(s, [
      room(s, 'roomA', { templateId: 'bedroom' }),
      room(s, 'roomB', { templateId: 'child-room', variant: 'comfort' }),
    ]);
    const controllers = (id: Id) =>
      new Set(
        chosen.items.flatMap((i) =>
          i.kind === 'controlLink' && i.roomId === id ? [i.controllerId] : [],
        ),
      );
    expect(controllers(s.rooms['roomA']!)).toEqual(new Set([s.devices['roomAButton']]));
    expect(controllers(s.rooms['roomB']!)).toEqual(new Set([s.devices['roomBButton']]));
  });

  it('klávesy nad počet tlačítka a tlačítko s neznámým počtem kláves ohlásí', () => {
    const s = buildKnxHouse();
    const tech = plan(s, [room(s, 'hall')]);
    expect(presses(tech)).toEqual(['1S toggle']);
    const study = plan(s, [room(s, 'study', { templateId: 'bedroom' })]);
    expect(study.rooms[0]!.unmatched).toContainEqual({
      key: `d:${s.devices['studyDisplay']}`,
      deviceId: s.devices['studyDisplay'],
      kind: 'button',
      reason: 'keysUnknown',
    });
    const small = plan(s, [room(s, 'hall', { variant: 'comfort' })]);
    expect(small.conflicts.filter((c) => c.code === 'keyOutOfRange').map((c) => c.key)).toEqual([
      2, 2,
    ]);
    // čidlo pohybu spíná světlo bez klávesy
    expect(presses(small)).toContain('čidlo');
  });

  it('zamčený ovladač nezmění', () => {
    const s = buildKnxHouse();
    const id = s.devices['bedroomButton']!;
    s.p = { ...s.p, devices: { ...s.p.devices, [id]: { ...s.p.devices[id]!, locked: true } } };
    const r = plan(s, [room(s, 'bedroom')]);
    expect(presses(r)).toEqual([]);
    expect(new Set(r.conflicts.map((c) => c.code))).toEqual(new Set(['controllerLocked']));
  });

  it('adresy jen spárovaných funkcí; uložení je jedna vratná dávka', () => {
    const s = buildKnxHouse();
    const r = plan(s, [room(s, 'bedroom')], 'matched');
    const ga = r.items.filter((i) => i.kind === 'groupAddress');
    expect(new Set(ga.map((i) => i.deviceId))).toEqual(
      new Set([s.devices['bedroomLight'], s.devices['bedroomBlind'], s.devices['bedroomContact']]),
    );
    const before: Project = s.p;
    const h = new History(before);
    h.executeBatch(knxPlanCommands(r), s.user, 'Šablony');
    expect(Object.keys(h.state.controlLinks).length).toBeGreaterThan(
      Object.keys(before.controlLinks).length,
    );
    h.undo();
    expect(h.state).toEqual(before);
    expect(h.canUndo).toBe(false);
  });

  it('klávesa s jinou vazbou od uživatele se nepřepíše ani při opakování', () => {
    const s = buildKnxHouse();
    s.run(
      addControlLink({
        controllerId: s.devices['bedroomButton']!,
        target: { kind: 'channel', panelDeviceId: s.panel['AK2']!, channel: 1 },
        function: 'switch',
        binding: { key: 1, long: false, action: 'on' },
      }),
    );
    const r = plan(s, [room(s, 'bedroom')]);
    // ani dlouhý stisk obsazené klávesy
    expect(presses(r).some((x) => x.startsWith('1'))).toBe(false);
    expect(r.conflicts.map((c) => c.code)).toEqual(['keyTaken', 'keyTaken']);
  });
});
