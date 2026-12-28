import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ROOM_TEMPLATES } from '../../packages/catalog/src/index';
import {
  DEFAULT_KNX_SCHEME,
  History,
  type GroupAddress,
  type Id,
  type Project,
  execute,
} from '../../packages/core/src/index';
import {
  KnxRangeError,
  type KnxPlanRequest,
  knxIndex,
  knxPlanCommands,
  planKnx,
  proposeWiring,
  setGroupAddress,
  setGroupAddressScheme,
  setKnxScheme,
} from '../../packages/electrical/src/index';
import { parseProject, projectSchema, stableStringify } from '../../packages/io/src/index';
import { loadBuiltinProfile } from '../../packages/rules/src/index';
import { describe, expect, it } from 'vitest';
import { type KnxHouse, buildKnxHouse, itemOf } from './house';

const plan = (s: KnxHouse, request: Partial<KnxPlanRequest> = {}) =>
  planKnx(
    s.p,
    { groupAddresses: 'all', ...request },
    { itemOf, ids: s.ids, templates: ROOM_TEMPLATES },
  );
const apply = (s: KnxHouse, excluded?: ReadonlySet<string>) => {
  const commands = knxPlanCommands(plan(s), excluded);
  for (const c of commands) s.run(c);
  return commands;
};
const addresses = (p: Project) => Object.values(p.groupAddresses);
/** Adresy funkce, do které prvek patří: role → adresa. */
const of = (s: KnxHouse, key: string) => {
  const index = knxIndex(s.p, itemOf);
  const e = index.elementOf({ kind: 'device', deviceId: s.devices[key]! })!;
  return Object.fromEntries([...index.addressesOf(e)].map(([r, g]) => [r, g.address]));
};
const channel = (s: KnxHouse, label: string, n: number) => ({
  kind: 'channel' as const,
  panelDeviceId: s.panel[label]!,
  channel: n,
});

describe('skupinové adresy podle rolí', () => {
  it('hlavní = oblast, střední = role, podskupina stejná ve všech rolích funkce', () => {
    const s = buildKnxHouse();
    apply(s);
    expect(of(s, 'hallLight')).toEqual({ 'light.switch': '1/0/1', 'light.switchStatus': '1/3/1' });
    expect(of(s, 'livingBlindA')).toEqual({
      'blind.move': '2/0/1',
      'blind.step': '2/1/1',
      'blind.position': '2/2/1',
      'blind.slat': '2/3/1',
      'blind.positionStatus': '2/4/1',
      'blind.slatStatus': '2/5/1',
    });
    expect(of(s, 'livingContact')).toEqual({ 'contact.state': '3/0/1' });
    expect(of(s, 'hallMotion')).toEqual({ 'motion.state': '4/0/1' });
    // do vyhrazené centrální skupiny nic nepatří a žádná adresa se neopakuje
    const all = addresses(s.p).map((g) => g.address);
    expect(all.some((a) => a.startsWith('0/'))).toBe(false);
    expect(new Set(all).size).toBe(all.length);
    expect(s.p.knxScheme).toEqual(DEFAULT_KNX_SCHEME);
    expect(projectSchema.safeParse(s.p).error).toBeUndefined();
  });

  it('CCT pásek na dvou kanálech je jedno světlo s jednou sadou adres', () => {
    const s = buildKnxHouse();
    apply(s);
    const cct = of(s, 'cctA');
    expect(Object.keys(cct)).toEqual([
      'light.switch',
      'light.dim',
      'light.value',
      'light.switchStatus',
      'light.valueStatus',
      'light.cct',
      'light.cctStatus',
    ]);
    expect(new Set(Object.values(cct).map((a) => a.split('/')[2])).size).toBe(1);
    const channels = addresses(s.p).flatMap((g) =>
      g.target.kind === 'channel' && g.target.panelDeviceId === s.panel['AK3']
        ? [g.target.channel]
        : [],
    );
    expect(new Set(channels)).toEqual(new Set([1, 3]));
    // vazba na druhý kanál pásku vysílá na jeho společnou adresu
    const index = knxIndex(s.p, itemOf);
    expect(index.addressFor({ target: channel(s, 'AK3', 2), function: 'dim' })?.address).toBe(
      cct['light.dim'],
    );
  });

  it.each([
    ['GEN-LED24-RGB', 3, ['colour.rgb', 'colour.rgbStatus']],
    ['GEN-LED24-RGBW', 4, ['colour.rgbw', 'colour.rgbwStatus']],
    ['GEN-LED24-RGBCCT', 5, ['light.cct', 'light.cctStatus', 'colour.rgb', 'colour.rgbStatus']],
  ] as const)('barevný pásek %s má barvu a její stav se stejnou podskupinou', (code, n, roles) => {
    const s = buildKnxHouse();
    const id = s.devices['cctA']!;
    const ak = s.panel['AK3']!;
    s.p = {
      ...s.p,
      devices: { ...s.p.devices, [id]: { ...s.p.devices[id]!, catalogCode: code } },
      panelDevices: { ...s.p.panelDevices, [ak]: { ...s.p.panelDevices[ak]!, channels: 8 } },
      connections: Object.fromEntries(
        Object.entries(s.p.connections).flatMap(([key, c]) => {
          if (c.to.kind !== 'panelDevice' || c.to.panelDeviceId !== ak) return [[key, c]];
          const more = Array.from({ length: n - 1 }, (_, i) => i + 2);
          return c.deviceId === id ? [[key, { ...c, to: { ...c.to, channel: 1, more } }]] : [];
        }),
      ),
    };
    const own = knxIndex(s.p, itemOf).elementOf({ kind: 'device', deviceId: id })!;
    expect(own.span).toHaveLength(n);
    apply(s);
    const found = of(s, 'cctA');
    expect(Object.keys(found).slice(5)).toEqual(roles);
    expect(new Set(Object.values(found).map((a) => a.split('/')[2])).size).toBe(1);
    expect(knxIndex(s.p, itemOf).skipped).not.toContainEqual({ deviceId: id, reason: 'colour' });
    expect(projectSchema.safeParse(s.p).error).toBeUndefined();
  });

  it('název nese místnost, prvek a roli; víc stejných prvků dostane pořadí', () => {
    const s = buildKnxHouse();
    apply(s);
    const names = addresses(s.p)
      .filter((g) => g.role === 'light.switch')
      .map((g) => g.name);
    expect(names).toContain('101 Zádveří – Stropní svítidlo – spínání');
    expect(names).toContain('204 Pracovna – Stropní svítidlo 1 – spínání');
    expect(names).toContain('204 Pracovna – Stropní svítidlo 2 – spínání');
    expect(new Set(names).size).toBe(names.length);
  });

  it('objekty, které nemusí mít každý přístroj, označí k ověření', () => {
    const s = buildKnxHouse();
    apply(s);
    const verify = new Map(addresses(s.p).map((g) => [g.role, g.verify ?? false]));
    expect(verify.get('light.switch')).toBe(false);
    expect(verify.get('light.switchStatus')).toBe(true);
    expect(verify.get('light.cct')).toBe(true);
    expect(verify.get('contact.state')).toBe(false);
  });

  it('je deterministický a druhé spuštění nic nezmění', () => {
    const list = (s: KnxHouse) => addresses(s.p).map((g) => [g.address, g.name]);
    const a = buildKnxHouse();
    const b = buildKnxHouse();
    apply(a);
    apply(b);
    expect(list(a)).toEqual(list(b));
    const before = a.p;
    expect(apply(a)).toEqual([]);
    expect(a.p).toBe(before);
  });

  it('ruční a zamčené adresy nechá být, nové dostanou první volné číslo', () => {
    const s = buildKnxHouse();
    s.run(
      setGroupAddress({
        target: channel(s, 'AK2', 6),
        function: 'switch',
        role: 'light.switch',
        address: '1/0/1',
        name: 'Moje',
        dpt: '1.001',
      }),
    );
    s.run(
      setGroupAddress({
        target: channel(s, 'AK1', 7),
        function: 'blind',
        address: '2/4/1',
        name: 'X',
      }),
    );
    const manual = addresses(s.p);
    const first = manual[0]!;
    s.p = {
      ...s.p,
      groupAddresses: { ...s.p.groupAddresses, [first.id]: { ...first, locked: true } },
    };
    const before = structuredClone(s.p.groupAddresses);
    apply(s);
    for (const [id, g] of Object.entries(before)) expect(s.p.groupAddresses[id as Id]).toEqual(g);
    expect(of(s, 'hallLight')['light.switch']).toBe('1/0/2');
    // obsazená jediná role zabere podskupinu celé funkci
    expect(of(s, 'livingBlindA')['blind.move']).toBe('2/0/2');
    // funkce s ruční adresou se doplní na stejnou podskupinu
    expect(of(s, 'studyLight2')).toEqual({
      'light.switch': '1/0/1',
      'light.switchStatus': '1/3/1',
    });
  });

  it('nový přístroj dostane další číslo a staré adresy zůstanou', () => {
    const s = buildKnxHouse();
    apply(s);
    const before = structuredClone(s.p.groupAddresses);
    const id = s.place('GEN-KNX-PIR', s.p.floorOrder[0]!, 600, 3000);
    const items = plan(s).items;
    expect(items.map((i) => i.kind === 'groupAddress' && [i.deviceId, i.address])).toEqual([
      [id, '4/0/2'],
    ]);
    apply(s);
    expect(s.p.groupAddresses).toMatchObject(before);
  });

  it('plná hlavní skupina skončí srozumitelnou chybou', () => {
    const s = buildKnxHouse();
    const fill = (n: number) => {
      const groupAddresses: Record<Id, GroupAddress> = {};
      for (let sub = 0; sub < n; sub++) {
        const id = s.ids.next();
        groupAddresses[id] = {
          id,
          origin: 'manual',
          locked: false,
          target: channel(s, 'AK2', 100 + sub),
          function: 'switch',
          address: `4/0/${255 - sub}`,
          name: '',
        };
      }
      s.p = { ...s.p, groupAddresses };
    };
    fill(255); // volná zůstala jen nula
    expect(
      plan(s).items.find((i) => i.key.startsWith('ga:d:' + s.devices['hallMotion'])),
    ).toMatchObject({ address: '4/0/0' });
    fill(256);
    expect(() => plan(s)).toThrow(KnxRangeError);
    expect(() => plan(s)).toThrow(/Hlavní skupina 4 \(Pohyb\) je plná.*101 Zádveří/);
  });

  it('upravené schéma platí pro nové adresy', () => {
    const s = buildKnxHouse();
    const scheme = structuredClone(DEFAULT_KNX_SCHEME);
    scheme.areas.light.main = 7;
    scheme.roles['light.switch'].middle = 5;
    scheme.roles['light.cct'].middle = 0;
    s.run(setKnxScheme({ scheme }));
    apply(s);
    expect(of(s, 'hallLight')).toEqual({ 'light.switch': '7/5/1', 'light.switchStatus': '7/3/1' });
    scheme.areas.blind.main = 7;
    expect(() => execute(s.p, setKnxScheme({ scheme }), s.user)).toThrow(/vlastní hlavní skupinu/);
    scheme.areas.blind.main = 9;
    expect(() => execute(s.p, setKnxScheme({ scheme }), s.auto)).toThrow();
  });

  it('návrh je jedna dávka: krok zpět vrátí původní stav; vyřazené položky vynechá', () => {
    const s = buildKnxHouse();
    const before = s.p;
    const h = new History(before);
    const p1 = plan(s, { busAddresses: true });
    const skip = p1.items.find((i) => i.kind === 'groupAddress')!;
    h.executeBatch(knxPlanCommands(p1, new Set([skip.key])), s.user, 'KNX');
    expect(h.state).not.toEqual(before);
    expect(addresses(h.state).some((g) => g.name === (skip as { name: string }).name)).toBe(false);
    h.undo();
    expect(h.state).toEqual(before);
    expect(knxPlanCommands(p1, new Set(p1.items.map((i) => i.key)))).toEqual([]);
  });

  it('návrh zapojení strukturu podle rolí jen doplní a přepnutí na starší strukturu ji nesmaže', () => {
    const s = buildKnxHouse();
    apply(s);
    const before = structuredClone(s.p.groupAddresses);
    const profile = loadBuiltinProfile('CZ-2026-12');
    const wiring = () => proposeWiring(s.p, { itemOf, profile, ids: s.ids });
    const ga = (w: ReturnType<typeof wiring>) => w.changes.filter((c) => c.kind === 'groupAddress');
    expect(ga(wiring())).toEqual([]);
    s.run(setGroupAddressScheme({ scheme: 'functionFloor' }));
    for (const cmd of wiring().commands) s.run(cmd, s.auto);
    expect(s.p.groupAddresses).toMatchObject(before);
  });
});

describe('fyzické adresy', () => {
  const propose = (s: KnxHouse) => plan(s, { groupAddresses: 'none', busAddresses: true });

  it('doplní prvky, aktory, vstupy i bránu na jejich linii; stávající nechá', () => {
    const s = buildKnxHouse();
    const before = structuredClone(s.p.busMembers);
    const items = propose(s).items;
    const used = Object.keys(before).length;
    expect(items.map((i) => 'address' in i && i.address)).toEqual(
      Array.from({ length: 8 }, (_, i) => `1.1.${used + 1 + i}`),
    );
    for (const c of knxPlanCommands({ items, setup: [] })) s.run(c);
    expect(s.p.busMembers).toMatchObject(before);
    const members = Object.values(s.p.busMembers).map((m) =>
      m.member.kind === 'device' ? m.member.deviceId : m.member.panelDeviceId,
    );
    expect(new Set(members)).toEqual(
      new Set([
        ...Object.entries(s.devices).flatMap(([, id]) =>
          s.p.devices[id]!.catalogCode.startsWith('GEN-KNX') ? [id] : [],
        ),
        ...Object.values(s.panel),
      ]),
    );
    expect(propose(s).items).toEqual([]);
  });

  it('projektu bez linie ji založí a bez ní přístroje nepřidá', () => {
    const s = buildKnxHouse();
    s.p = { ...s.p, busLines: {}, busMembers: {} };
    const r = propose(s);
    expect(r.items[0]).toMatchObject({ kind: 'busLine', address: '1.1' });
    expect(knxPlanCommands(r, new Set([r.items[0]!.key]))).toEqual([]);
    for (const c of knxPlanCommands(r)) s.run(c);
    expect(Object.values(s.p.busLines)).toHaveLength(1);
  });

  it('plná linie skončí chybou', () => {
    const s = buildKnxHouse();
    const busMembers: Project['busMembers'] = {};
    for (let index = 1; index <= 255; index++) {
      const id = s.ids.next();
      const member = { kind: 'device' as const, deviceId: s.ids.next() };
      busMembers[id] = { id, origin: 'manual', locked: false, member, lineId: s.lineId, index };
    }
    s.p = { ...s.p, busMembers };
    expect(() => propose(s)).toThrow(/Linie 1\.1 je plná/);
  });
});

describe('uložení projektu', () => {
  it('fyzická adresa binárního vstupu a brány projde kontrolou souboru', () => {
    const s = buildKnxHouse();
    for (const c of knxPlanCommands(plan(s, { groupAddresses: 'none', busAddresses: true })))
      s.run(c);
    expect(Object.values(s.p.busMembers).map((m) => m.member)).toContainEqual({
      kind: 'panelDevice',
      panelDeviceId: s.panel['BI1'],
    });
    expect(projectSchema.safeParse(s.p).error).toBeUndefined();
  });
});

/** Uložený projekt pro e2e a ruční zkoušení; po změně domu ho přepíše UPDATE_FIXTURES=1. */
it('uložený zkušební projekt odpovídá stavbě v house.ts', () => {
  const file = fileURLToPath(new URL('./house.project.json', import.meta.url));
  const p = buildKnxHouse().p;
  if (process.env['UPDATE_FIXTURES']) writeFileSync(file, stableStringify(p));
  expect(parseProject(JSON.parse(readFileSync(file, 'utf8')))).toEqual(parseProject(p));
});
