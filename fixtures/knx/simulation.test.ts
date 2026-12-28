import { describe, expect, it } from 'vitest';
import { ROOM_TEMPLATES } from '../../packages/catalog/src/index';
import type { Id, KeyAction } from '../../packages/core/src/index';
import {
  type KnxFunctionData,
  type KnxSimEvent,
  addControlLink,
  knxPlanCommands,
  planKnx,
  setKnxFunction,
  simulateKnx,
} from '../../packages/electrical/src/index';
import { buildKnxHouse, itemOf } from './house';

function setup() {
  const s = buildKnxHouse();
  const light = s.devices['hallLight']!;
  const button = s.devices['hallButton']!;
  const add = (data: KnxFunctionData) => {
    const id = s.ids.next();
    s.run(setKnxFunction({ id, data }));
    return id;
  };
  const off = add({
    kind: 'central',
    name: 'Vše vypnout',
    scope: { kind: 'project' },
    role: 'light.switch',
    except: [],
  });
  const scenes = add({
    kind: 'scenes',
    name: 'Scény',
    scope: { kind: 'project' },
    scenes: [
      {
        number: 3,
        name: 'Kino',
        states: [
          { deviceId: s.devices['bedroomLight']!, role: 'light.value', value: 20 },
          { deviceId: s.devices['bedroomBlind']!, role: 'blind.position', value: 100 },
        ],
      },
    ],
  });
  const plan = planKnx(
    s.p,
    { groupAddresses: 'all' },
    { itemOf, ids: s.ids, templates: ROOM_TEMPLATES },
  );
  for (const c of knxPlanCommands(plan)) s.run(c);
  const link = (
    controllerId: Id,
    target: Parameters<typeof addControlLink>[0]['target'],
    fn: 'switch' | 'dim' | 'blind' | 'scene',
    action?: KeyAction,
    key = 1,
    scene?: number,
  ): Id => {
    const before = new Set(Object.keys(s.p.controlLinks));
    s.run(
      addControlLink({
        controllerId,
        target,
        function: fn,
        ...(action ? { binding: { key, long: false, action, ...(scene ? { scene } : {}) } } : {}),
      }),
    );
    return Object.keys(s.p.controlLinks).find((k) => !before.has(k)) as Id;
  };
  const channel = (label: string, ch: number) => ({
    kind: 'channel' as const,
    panelDeviceId: s.panel[label]!,
    channel: ch,
  });
  const fn = (functionId: Id) => ({ kind: 'function' as const, functionId });
  const play = (events: KnxSimEvent[], withoutStatus: Id[] = []) =>
    simulateKnx(s.p, events, { itemOf, withoutStatus });
  const ch = (label: string, n: number) => `ch:${s.panel[label]}:${n}`;
  return { s, light, button, add, off, scenes, link, channel, fn, play, ch };
}
const press = (linkId: Id): KnxSimEvent => ({ kind: 'press', linkId });

describe('simulace KNX', () => {
  it('ukáže cestu tlačítko → adresa → kanál aktoru → svítidlo a stav zpět', () => {
    const { s, light, button, link, channel, play, ch } = setup();
    const id = link(button, channel('AK2', 1), 'switch', 'toggle');
    const { steps, state } = play([press(id)]);
    expect(steps[0]!.issues).toEqual([]);
    expect(steps[0]!.telegrams).toMatchObject([
      {
        sourceId: button,
        status: false,
        address: '1/0/1',
        value: 1,
        effects: [
          {
            deviceIds: [light],
            target: { kind: 'channel', panelDeviceId: s.panel['AK2'], channel: 1 },
            before: { on: false },
            after: { on: true },
          },
        ],
      },
      { sourceId: light, status: true, address: '1/3/1', value: 1 },
    ]);
    expect(state.elements[ch('AK2', 1)]).toMatchObject({ on: true, level: null });
    expect(play([press(id), press(id)]).state.elements[ch('AK2', 1)]!.on).toBe(false);
  });

  it('po centrálním vypnutí přepne podle skutečného stavu, bez zpětné vazby stisk propadne', () => {
    const { s, light, button, off, link, channel, fn, play, ch } = setup();
    const toggle = link(button, channel('AK2', 1), 'switch', 'toggle');
    const all = link(s.devices['bathButton']!, fn(off), 'switch', 'off', 2);
    const events = [press(toggle), press(all), press(toggle)];
    const ok = play(events);
    expect(ok.steps[1]!.telegrams[0]!.address).toBe('0/0/1');
    expect(ok.state.elements[ch('AK2', 1)]!.on).toBe(true);
    expect(ok.steps[2]!.issues).toEqual([]);

    const blind = play(events, [light]);
    expect(blind.steps[0]!.issues).toEqual(['noStatus']);
    expect(blind.steps[2]!.issues).toEqual(['noStatus', 'stale']);
    expect(blind.state.elements[ch('AK2', 1)]!.on).toBe(false);
    // druhý stisk už souhlasí
    expect(play([...events, press(toggle)], [light]).state.elements[ch('AK2', 1)]!.on).toBe(true);
  });

  it('žaluzie jede, krok ji zastaví a polohu zná až na dorazu', () => {
    const { s, link, channel, play, ch } = setup();
    const at = channel('AK1', 3);
    const b = s.devices['studyDisplay']!;
    const down = link(b, at, 'blind', 'down', 1);
    const stop = link(b, at, 'blind', 'stepUp', 2);
    const of = (events: KnxSimEvent[]) => play(events).state.elements[ch('AK1', 3)];
    expect(of([press(down)])).toMatchObject({ moving: 'down', position: null });
    expect(of([press(down), press(stop)])).toMatchObject({ moving: null, position: null });
    expect(of([press(down), { kind: 'elapse' }])).toMatchObject({ moving: null, position: 100 });
  });

  it('scéna nastaví uložené hodnoty, neznámé číslo ohlásí', () => {
    const { s, scenes, link, fn, play, ch } = setup();
    const b = s.devices['studyDisplay']!;
    const kino = link(b, fn(scenes), 'scene', 'scene', 1, 3);
    const r = play([press(kino)]);
    expect(r.steps[0]!.telegrams[0]).toMatchObject({ role: 'scene', value: 3 });
    expect(r.state.elements[ch('AK4', 2)]).toMatchObject({ on: true, level: 20 });
    expect(r.state.elements[ch('AK1', 3)]).toMatchObject({ position: 100 });
    // scénu ze sady smazali až po zapojení klávesy
    s.run(
      setKnxFunction({
        id: scenes,
        data: { kind: 'scenes', name: 'Scény', scope: { kind: 'project' }, scenes: [] },
      }),
    );
    expect(play([press(kino)]).steps[0]!.issues).toEqual(['sceneUndefined']);
  });

  it('čidlo rozsvítí a po zpoždění vypne, časový program pošle povel', () => {
    const { s, off, add, link, channel, play, ch } = setup();
    const motion = s.devices['hallMotion']!;
    expect(play([{ kind: 'sensor', deviceId: motion, on: true }]).steps[0]!.issues).toEqual([
      'noLink',
    ]);
    link(motion, channel('AK2', 1), 'switch');
    add({ kind: 'offDelay', deviceId: motion, seconds: 90 });
    const program = add({
      kind: 'schedule',
      name: 'Noc',
      days: [1],
      at: { kind: 'time', minutes: 1320 },
      functionId: off,
      value: 0,
    });
    const on: KnxSimEvent = { kind: 'sensor', deviceId: motion, on: true };
    const lit = play([on]);
    expect(lit.state).toMatchObject({ sensors: [motion] });
    expect(lit.state.elements[ch('AK2', 1)]!.on).toBe(true);
    expect(play([on, { kind: 'elapse' }]).state.elements[ch('AK2', 1)]!.on).toBe(false);
    const night = play([on, { kind: 'schedule', functionId: program }]);
    expect(night.steps[1]!.telegrams[0]).toMatchObject({ sourceId: null, address: '0/0/1' });
    expect(night.state.elements[ch('AK2', 1)]!.on).toBe(false);
  });

  it('vazba bez adresy a stmívání', () => {
    const { s, link, channel, play, ch } = setup();
    const b = s.devices['studyDisplay']!;
    const up = link(b, channel('AK4', 2), 'dim', 'brighter', 1);
    const down = link(b, channel('AK4', 2), 'dim', 'darker', 2);
    const of = (events: KnxSimEvent[]) => play(events).state.elements[ch('AK4', 2)];
    expect(of([press(up), press(up)])).toMatchObject({ on: true, level: 50 });
    expect(of([press(up), press(down), press(down)])).toMatchObject({ on: true, level: 1 });
    expect(of([press(down)])).toMatchObject({ on: false, level: 0 });
    s.p = { ...s.p, groupAddresses: {} };
    expect(play([press(up)]).steps[0]).toMatchObject({ issues: ['noAddress'], telegrams: [] });
  });

  it('projekt ani předchozí stav nemění', () => {
    const { s, button, link, channel, play } = setup();
    const id = link(button, channel('AK2', 1), 'switch', 'toggle');
    const before = JSON.stringify(s.p);
    play([press(id), { kind: 'elapse' }]);
    expect(JSON.stringify(s.p)).toBe(before);
  });
});
