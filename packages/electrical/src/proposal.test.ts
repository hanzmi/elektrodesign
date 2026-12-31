import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CATALOG_CZ, type CatalogItem } from '@ed/catalog';
import {
  type Command,
  type CommandContext,
  type Id,
  type InstallMode,
  type Project,
  type RoomType,
  SUGGESTED_PROTECTION,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addRoom, createAssembly, placeDevice, removeDevice, updateDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import {
  addControlLink,
  addPanelDevice,
  connectDevice,
  createPanel,
  disconnectDevice,
  removeControlLink,
  setConnectionLocked,
  updatePanelDevice,
} from './connection-commands';
import { circuitDevices, linkStatus, traceToPanel } from './connections';
import { collectFindings } from './findings';
import { groupAddressCsv } from './knx-export';
import { busLineReport, proposeWiring, segmentUnits } from './proposal';
import { cableTable } from './routing/table';
import {
  circuitAt,
  setCircuitPhase,
  setGroupAddress,
  setGroupAddressScheme,
  setInstallMode,
  setProtectionDefaults,
  setRuleOverride,
} from './wiring-commands';

interface Fixture {
  rooms: { number: string; name: string; type: RoomType; rect: [number, number, number, number] }[];
  panel: { label: string; at: [number, number] };
  devices: { key: string; code: string; at: [number, number] }[];
}

const fixture: Fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../fixtures/m3b/dum-navrh.json', import.meta.url)),
    'utf8',
  ),
);
const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string): CatalogItem | null => byCode.get(code) ?? null;
const profile = loadBuiltinProfile('CZ-2026-12');

/** Projekt z fixture: místnosti s ručním obrysem, rozvaděč RP a prvky volně v půdorysu. */
function build(mode: InstallMode = 'classic') {
  const ids = createSeededIdGenerator(303);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'M3b' }, ids);
  const run = (cmd: Command, ctx = user) => (p = execute(p, cmd, ctx).state);
  run(addFloor({ name: '1.NP' }));
  const floorId = p.floorOrder[0]!;
  for (const r of fixture.rooms) {
    const [x1, y1, x2, y2] = r.rect;
    run(
      addRoom({
        floorId,
        number: r.number,
        name: r.name,
        type: r.type,
        boundary: {
          kind: 'manual',
          polygon: [
            { x: x1, y: y1 },
            { x: x2, y: y1 },
            { x: x2, y: y2 },
            { x: x1, y: y2 },
          ],
        },
      }),
    );
  }
  const place = (code: string, [x, y]: [number, number]) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x, y, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: null,
      }),
    );
    return id;
  };
  const rzv = place('GEN-RZV', fixture.panel.at);
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: rzv, label: fixture.panel.label }));
  const key = new Map<string, Id>();
  for (const d of fixture.devices) key.set(d.key, place(d.code, d.at));
  if (mode !== 'classic') run(setInstallMode({ mode }));
  const k = (name: string) => key.get(name)!;
  const propose = () => proposeWiring(p, { itemOf, profile, ids });
  /** Použije návrh jako automatika (stejně jako jeden dávkový krok v aplikaci). */
  const apply = (proposal = propose()) => {
    for (const cmd of proposal.commands) run(cmd, auto);
    return proposal;
  };
  return {
    get p() {
      return p;
    },
    run,
    k,
    place,
    panelId,
    propose,
    apply,
    floorId,
    ids,
  };
}

type Setup = ReturnType<typeof build>;

const upstreamOf = (s: Setup, key: string) => {
  const c = Object.values(s.p.connections).find((x) => x.deviceId === s.k(key));
  return c?.to.kind === 'device' ? c.to.deviceId : c ? `pd:${c.to.panelDeviceId}` : null;
};
const terminalOf = (s: Setup, key: string) => traceToPanel(s.p, s.k(key)).terminal;
const labelOfPd = (s: Setup, id: Id) => s.p.panelDevices[id]!.label;
const breakers = (s: Setup) =>
  Object.values(s.p.panelDevices)
    .filter((d) => d.kind === 'breaker')
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }));
const circuitOf = (s: Setup, key: string) => circuitDevices(s.p, terminalOf(s, key)!);

describe('návrh zapojení – klasika (M3b B2–B4)', () => {
  it('bez rozvaděče nic nenavrhne a upozorní', () => {
    const ids = createSeededIdGenerator(1);
    let p = createProject({ name: 'x' }, ids);
    p = execute(p, addFloor({ name: '1.NP' }), { ids, actor: 'user' }).state;
    const r = proposeWiring(p, { itemOf, profile, ids });
    expect(r.commands).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toContain('noPanel');
  });

  it('připojí všechny silové prvky až do rozvaděče, KNX prvky silově ne', () => {
    const s = build();
    s.apply();
    for (const d of fixture.devices) {
      const knx = d.code.startsWith('GEN-KNX');
      expect(linkStatus(s.p, s.k(d.key)), d.key).toBe(knx ? 'none' : 'connected');
    }
  });

  it('dva rozvaděče nerozdělí zásuvky jednoho pokoje mezi dva jističe', () => {
    const s = build();
    s.run(createPanel({ deviceId: s.place('GEN-RZV', [5700, 2400]), label: 'R2' }));
    s.apply();
    expect(terminalOf(s, 'Z1')).not.toBeNull();
    for (const z of ['Z2', 'Z3', 'Z4']) expect(terminalOf(s, z)).toEqual(terminalOf(s, 'Z1'));
  });

  it('zásuvky: jeden obvod na místnost, i pro jedinou zásuvku, řetěz od rozvaděče', () => {
    const s = build();
    s.apply();
    expect(upstreamOf(s, 'Z1')).toMatch(/^pd:/);
    expect(upstreamOf(s, 'Z2')).toBe(s.k('Z1'));
    const first = circuitOf(s, 'Z1');
    const second = circuitOf(s, 'Z6');
    for (const z of ['Z1', 'Z2', 'Z3', 'Z4']) expect(first).toContain(s.k(z));
    for (const z of ['Z6', 'Z7']) expect(second).toContain(s.k(z));
    expect(second).not.toContain(s.k('Z1'));
    for (const z of ['Z5', 'Z8']) expect(circuitOf(s, z)).toEqual([s.k(z)]);
    expect(first.length + second.length).toBe(6);
  });

  it('řetěz zkrátí 2-opt: nejbližší soused by se v ložnici křížil (M4b)', () => {
    const s = build();
    const z9 = s.place('GEN-ZAS-1', [6100, 5900]);
    const z10 = s.place('GEN-ZAS-1', [7300, 5500]);
    s.apply();
    // nejbližší soused: Z6, Z10, Z9, Z7 (o 1,2 m delší); 2-opt: Z6, Z9, Z10, Z7
    expect(circuitOf(s, 'Z6')).toEqual([s.k('Z6'), z9, z10, s.k('Z7')]);
  });

  it('klasické světlo: svítidla za spínačem téže místnosti a vazba spínač → svítidlo (Q15)', () => {
    const s = build();
    s.apply();
    for (const [lum, sw] of [
      ['L1', 'S1'],
      ['L2', 'S1'],
      ['LED1', 'S1'],
      ['L3', 'S2'],
      ['L4', 'S3'],
      ['L5', 'S4'],
    ] as const) {
      expect(upstreamOf(s, lum), lum).toBe(s.k(sw));
      const link = Object.values(s.p.controlLinks).find(
        (l) =>
          l.controllerId === s.k(sw) &&
          l.target.kind === 'device' &&
          l.target.deviceId === s.k(lum),
      );
      expect(link, `${sw} → ${lum}`).toMatchObject({ function: 'switch', origin: 'auto' });
    }
    expect(upstreamOf(s, 'S1')).toMatch(/^pd:/);
  });

  it('žaluzie: motor za žaluziovým spínačem, sporák 400 V na vlastním jističi', () => {
    const s = build();
    s.apply();
    expect(upstreamOf(s, 'M1')).toBe(s.k('SZ1'));
    expect(circuitOf(s, 'PP1')).toEqual([s.k('PP1')]);
  });

  it('chybí-li jistič, přidá nové FA01… s parametry null; volné existující použije dřív', () => {
    const s = build();
    const fa = 'FA01';
    s.run(addPanelDevice({ panelId: s.panelId, kind: 'breaker', label: fa, ratedCurrentA: 16 }));
    const r = s.apply();
    const list = breakers(s);
    // zásuvky 4 místností + světla 4 místností + žaluzie + sporák
    expect(list).toHaveLength(10);
    expect(list.map((b) => b.label)).toEqual([
      'FA01',
      'FA02',
      'FA03',
      'FA04',
      'FA05',
      'FA06',
      'FA07',
      'FA08',
      'FA09',
      'FA10',
    ]);
    expect(list[0]).toMatchObject({ origin: 'manual', ratedCurrentA: 16 });
    expect(list.slice(1).every((b) => b.origin === 'auto' && b.ratedCurrentA === null)).toBe(true);
    expect(r.changes.filter((c) => c.kind === 'addPanelDevice')).toHaveLength(9);
    // první obvod (nejblíž rozvaděči) jde na existující FA01
    expect(
      Object.values(s.p.connections).some(
        (c) => c.to.kind === 'panelDevice' && labelOfPd(s, c.to.panelDeviceId) === fa,
      ),
    ).toBe(true);
  });

  it('bez max. počtu vývodů v profilu skupiny nedělí a upozorní (hodnotu nevymýšlí)', () => {
    const s = build();
    const r = s.propose();
    const codes = r.warnings.map((w) => w.code);
    expect(codes).toContain('maxOutletsMissing');
    expect(r.warnings.find((w) => w.code === 'maxOutletsMissing')?.params).toMatchObject({
      kind: 'socket',
    });
  });

  it('limit rozdělí zásuvky uvnitř místnosti, zbytek nepřipojí k jiné', () => {
    const s = build();
    s.run(setRuleOverride({ ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET', key: 'maxOutlets', value: 3 }));
    s.run(setRuleOverride({ ruleId: 'CIRCUIT.OWN_BATHROOM', key: 'required', value: true }));
    s.run(setRuleOverride({ ruleId: 'CIRCUIT.OWN_OUTDOOR', key: 'required', value: true }));
    s.apply();
    const sockets = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6', 'Z7', 'Z8'];
    const circuits = new Map<string, string[]>();
    for (const z of sockets) {
      const t = terminalOf(s, z)!;
      const key = `${t.panelDeviceId}#${t.channel}`;
      circuits.set(key, [...(circuits.get(key) ?? []), z]);
    }
    for (const list of circuits.values()) expect(list.length).toBeLessThanOrEqual(3);
    expect([...circuits.values()]).toContainEqual(['Z5']);
    expect([...circuits.values()]).toContainEqual(['Z8']);
    expect([...circuits.values()]).toContainEqual(['Z6', 'Z7']);
    expect(circuits.size).toBe(5);
  });
});

describe('opakovaný návrh (M3b B6, B7 – povinný test)', () => {
  it('zásuvky v rámečku: připojí se jen vedoucí, druhá je na něj propojená v krabici', () => {
    const s = build();
    const extra = s.place('GEN-ZAS-1', [1150, 100]);
    s.run(
      createAssembly({ deviceIds: [s.k('Z1'), extra], orientation: 'horizontal', pitchMm: 71 }),
    );
    s.apply();
    expect(upstreamOf(s, 'Z1')).not.toBe(extra);
    const c = Object.values(s.p.connections).find((x) => x.deviceId === extra)!;
    expect(c.to).toEqual({ kind: 'device', deviceId: s.k('Z1') });
    expect(traceToPanel(s.p, extra).terminal).toEqual(terminalOf(s, 'Z1'));
    // nikdo jiný se na člena rámečku nepřipojuje
    expect(
      Object.values(s.p.connections).filter(
        (x) => x.to.kind === 'device' && x.to.deviceId === extra,
      ),
    ).toEqual([]);
    expect(s.propose().commands).toEqual([]);
  });

  it('druhý návrh po přijetí nic nemění', () => {
    const s = build('hybrid');
    s.apply();
    const again = s.propose();
    expect(again.changes).toEqual([]);
    expect(again.commands).toEqual([]);
  });

  it('ruční a zamčené připojení, ruční fáze a ruční adresa přežijí opakovaný přepočet', () => {
    const s = build('hybrid');
    s.apply();
    // ruční přepojení Z4 za Z1 a zamčení Z6
    s.run(connectDevice({ deviceId: s.k('Z4'), to: { kind: 'device', deviceId: s.k('Z1') } }));
    s.run(setConnectionLocked({ deviceId: s.k('Z6'), locked: true }));
    const z6Before = structuredClone(
      Object.values(s.p.connections).find((c) => c.deviceId === s.k('Z6')),
    );
    const fa = breakers(s)[1]!;
    s.run(setCircuitPhase({ panelDeviceId: fa.id, phase: 'L3' }));
    const ga = Object.values(s.p.groupAddresses)[0]!;
    s.run(setGroupAddress({ target: ga.target, function: ga.function, address: '9/7/200' }));

    const r = s.propose();
    // apply běží jako automatika: kdyby návrh sahal na ruční/zamčené, execute vyhodí AutomationGuardError
    expect(() => s.apply(r)).not.toThrow();
    expect(upstreamOf(s, 'Z4')).toBe(s.k('Z1'));
    expect(Object.values(s.p.connections).find((c) => c.deviceId === s.k('Z6'))).toEqual(z6Before);
    expect(Object.values(s.p.circuits).find((c) => c.panelDeviceId === fa.id)).toMatchObject({
      phase: 'L3',
      origin: 'manual',
    });
    expect(Object.values(s.p.groupAddresses).find((g) => g.id === ga.id)?.address).toBe('9/7/200');
    expect(s.propose().commands).toEqual([]);
  });
});

describe('fáze (M3b B5)', () => {
  it('sporák 3f, ostatní obvody rozložené rovnoměrně na L1–L3', () => {
    const s = build();
    s.apply();
    const phaseOf = (id: Id) =>
      Object.values(s.p.circuits).find((c) => c.panelDeviceId === id)?.phase;
    const t = terminalOf(s, 'PP1')!;
    expect(phaseOf(t.panelDeviceId)).toBe('3f');
    const counts = { L1: 0, L2: 0, L3: 0 };
    for (const b of breakers(s)) {
      const ph = phaseOf(b.id);
      if (ph && ph !== '3f') counts[ph] += 1;
    }
    expect(counts.L1 + counts.L2 + counts.L3).toBe(9);
    expect(
      Math.max(...Object.values(counts)) - Math.min(...Object.values(counts)),
    ).toBeLessThanOrEqual(1);
  });

  it('upozorní na prvky bez příkonu (počítá se 0 W, nic se nedosazuje)', () => {
    const s = build();
    expect(s.propose().warnings.map((w) => w.code)).toContain('powerUnknown');
  });
});

describe('KNX: aktory, vazby, linie a adresy (M3b B8, B9)', () => {
  it('hybrid: svítidla a žaluzie na kanály aktorů, zásuvky klasicky', () => {
    const s = build('hybrid');
    s.run(
      addPanelDevice({
        panelId: s.panelId,
        kind: 'knxActuator',
        label: 'AK1',
        channelType: 'switch',
        channels: 4,
      }),
    );
    const r = s.apply();
    const pdOf = (key: string) => s.p.panelDevices[terminalOf(s, key)!.panelDeviceId]!;
    for (const lum of ['L1', 'L2', 'L3', 'L4', 'L5']) {
      expect(pdOf(lum).kind, lum).toBe('knxActuator');
      expect(pdOf(lum).channelType).toBe('switch');
      expect(upstreamOf(s, lum)).toMatch(/^pd:/);
    }
    expect(pdOf('LED1').channelType).toBe('ledCv');
    expect(pdOf('M1').channelType).toBe('blind');
    expect(pdOf('Z1').kind).toBe('breaker');
    // AK1 má 4 kanály; páté svítidlo na nový aktor se stejným počtem kanálů (Q14)
    const switchAks = Object.values(s.p.panelDevices).filter(
      (d) => d.kind === 'knxActuator' && d.channelType === 'switch',
    );
    expect(switchAks.map((a) => a.channels)).toEqual([4, 4]);
    expect(switchAks[0]!.label).toBe('AK1');
    expect(new Set(Object.values(s.p.panelDevices).map((d) => d.label)).size).toBe(
      Object.values(s.p.panelDevices).length,
    );
    // aktory LED a žaluzií bez vzoru: počet kanálů null + upozornění
    expect(r.warnings.map((w) => w.code)).toContain('actuatorChannelsUnknown');
  });

  it('KNX tlačítko ovládá kanály KNX prvků své místnosti (funkce podle kanálu)', () => {
    const s = build('hybrid');
    s.apply();
    const links = Object.values(s.p.controlLinks).filter((l) => l.controllerId === s.k('T1'));
    const fnOf = (key: string) => {
      const t = terminalOf(s, key)!;
      return links.find(
        (l) =>
          l.target.kind === 'channel' &&
          l.target.panelDeviceId === t.panelDeviceId &&
          l.target.channel === t.channel,
      )?.function;
    };
    expect(fnOf('L1')).toBe('switch');
    expect(fnOf('L2')).toBe('switch');
    expect(fnOf('LED1')).toBe('dim');
    expect(fnOf('M1')).toBe('blind');
    expect(links).toHaveLength(4);
  });

  it('linie 1.1 u rozvaděče: aktory první, pak tlačítka a čidla', () => {
    const s = build('hybrid');
    s.apply();
    const lines = Object.values(s.p.busLines);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ area: 1, line: 1, panelId: s.panelId, supplyMa: null });
    const members = Object.values(s.p.busMembers).sort((a, b) => a.index - b.index);
    const aks = Object.values(s.p.panelDevices).filter((d) => d.kind === 'knxActuator');
    expect(members.slice(0, aks.length).every((m) => m.member.kind === 'panelDevice')).toBe(true);
    expect(members.map((m) => m.index)).toEqual(members.map((_, i) => i + 1));
    expect(
      members.slice(aks.length).map((m) => (m.member.kind === 'device' ? m.member.deviceId : null)),
    ).toEqual([s.k('T1'), s.k('PIR1')]);
  });

  it('skupinové adresy funkce/podlaží/pořadí; schéma podlaží/funkce na přání', () => {
    const s = build('hybrid');
    s.apply();
    const addr = () =>
      Object.values(s.p.groupAddresses)
        .map((g) => `${g.function} ${g.address}`)
        .sort();
    expect(addr()).toEqual(['blind 3/0/1', 'dim 2/0/1', 'switch 1/0/1', 'switch 1/0/2']);
    const named = Object.values(s.p.groupAddresses).find((g) => g.function === 'blind')!;
    expect(named.name).toContain('Obývák');
    s.run(setGroupAddressScheme({ scheme: 'floorFunction' }));
    s.apply();
    expect(addr()).toEqual(['blind 0/3/1', 'dim 0/2/1', 'switch 0/1/1', 'switch 0/1/2']);
  });

  it('klasické vazby spínač → svítidlo skupinovou adresu nedostanou', () => {
    const s = build('classic');
    s.apply();
    expect(Object.values(s.p.groupAddresses)).toEqual([]);
  });

  it('kontrola linie: 4 × M + N ≤ 256, neznámý typ TP1 počítá jako TP1-64, odběr a zdroj', () => {
    expect(segmentUnits({ tp64: 64, tp256: 0, unknown: 0 }, 4)).toBe(256);
    expect(segmentUnits({ tp64: 10, tp256: 100, unknown: 2 }, 4)).toBe(148);
    const s = build('hybrid');
    s.apply();
    const rep = busLineReport(s.p, { itemOf, profile });
    expect(rep).toHaveLength(1);
    const r0 = rep[0]!;
    expect(r0.address).toBe('1.1');
    expect(r0.budget).toBe(256);
    expect(r0.issues).toEqual(
      expect.arrayContaining(['supplyUnknown', 'currentUnknown', 'tp1Unknown']),
    );
    expect(r0.issues).not.toContain('tooManyDevices');
  });

  describe('KNX tlačítko po přepojení prvku na jiný kanál', () => {
    const channelOf = (s: Setup, key: string) => {
      const to = Object.values(s.p.connections).find((c) => c.deviceId === s.k(key))!.to;
      if (to.kind !== 'panelDevice') throw Error('není na kanálu');
      return { kind: 'channel' as const, panelDeviceId: to.panelDeviceId, channel: to.channel };
    };
    const targetsOf = (s: Setup) =>
      Object.values(s.p.controlLinks)
        .filter((l) => l.controllerId === s.k('T1') && l.target.kind === 'channel')
        .map((l) => l.target);
    /** Motor odpojený a jeho kanál zamčený jiným prvkem: návrh ho musí dát jinam. */
    const moved = () => {
      const s = build('knx');
      s.apply();
      const from = channelOf(s, 'M1');
      s.run(disconnectDevice({ deviceId: s.k('M1') }));
      s.run(updatePanelDevice({ id: from.panelDeviceId, channels: 1, channelType: 'switch' }));
      return { s, from };
    };
    const only = (s: Setup) =>
      s.apply(proposeWiring(s.p, { itemOf, profile, ids: s.ids, only: new Set([s.k('M1')]) }));

    it('navržená vazba jde za prvkem, na prázdný kanál žádná nezbyde', () => {
      const { s, from } = moved();
      expect(targetsOf(s)).toContainEqual(from);
      only(s);
      const to = channelOf(s, 'M1');
      expect(to).not.toEqual(from);
      expect(targetsOf(s)).toContainEqual(to);
      expect(targetsOf(s)).not.toContainEqual(from);
    });

    it('ruční a zamčená vazba zůstane a ohlásí se jednou za cíl', () => {
      const { s, from } = moved();
      const other = s.place('GEN-KNX-TL6', [900, 4700]);
      s.run(
        addControlLink({
          controllerId: other,
          target: from,
          function: 'blind',
          binding: { key: 3, long: false, action: 'up' },
        }),
      );
      const auto = Object.values(s.p.controlLinks).find(
        (l) => l.controllerId === s.k('T1') && JSON.stringify(l.target) === JSON.stringify(from),
      )!;
      s.run(removeControlLink({ id: auto.id }));
      s.run(addControlLink({ controllerId: s.k('T1'), target: from, function: 'blind' }));
      only(s);
      expect(targetsOf(s)).toContainEqual(from);
      const idle = collectFindings(s.p, { itemOf, profile }).filter(
        (f) => f.code === 'linkNoTarget',
      );
      expect(idle).toHaveLength(1);
      expect(idle[0]!.params['controls']).toMatch(/\(3\)/);
      expect(idle[0]!.params['controls']).not.toContain('–');
    });
  });

  it('ETS popíše oba stisky klávesy ve společné adrese jen jednou', () => {
    const s = build('hybrid');
    const controllerId = s.place('GEN-KNX-TL6', [900, 4700]);
    const target = { kind: 'device', deviceId: s.k('L1') } as const;
    const add = (long: boolean) =>
      s.run(
        addControlLink({
          controllerId,
          target,
          function: 'switch',
          binding: { key: 6, long, action: long ? 'off' : 'on' },
        }),
      );
    add(false);
    add(true);
    expect(() => add(true)).toThrow(/obsazen|přiřazený/);
    s.run(setGroupAddress({ target, function: 'switch', address: '1/2/6', name: 'Světlo' }));
    s.apply();
    const rows = groupAddressCsv(s.p)
      .split('\r\n')
      .filter((row) => row.includes('"1/2/6"'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('klávesa 6 · krátký stisk · Zapnout');
    expect(rows[0]).toContain('klávesa 6 · dlouhý stisk · Vypnout');
    expect(rows[0]).toContain('DPST-1-1');
  });
  it('export skupinových adres pro ETS: tři úrovně, datové typy podle funkce', () => {
    const s = build('hybrid');
    s.apply();
    const csv = groupAddressCsv(s.p);
    expect(csv.startsWith('﻿"Group name","Address"')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines[1]).toBe('"Spínání","1/-/-","","","","","Auto"');
    expect(lines[2]).toBe('"1.NP","1/0/-","","","","","Auto"');
    expect(lines[3]).toMatch(/^"Obývák – .+ – spínání","1\/0\/1","","","","DPST-1-1","Auto"$/);
    expect(lines.filter((l) => l.includes('DPST-1-8'))).toHaveLength(1);
    expect(lines.filter((l) => l.includes('DPST-3-7'))).toHaveLength(1);
  });
});

describe('slaboproud mimo elektro automatiku (v2 S1 A6)', () => {
  it('návrh zapojení, kabelová tabulka ani nálezy slaboproudé prvky nezahrnou', () => {
    const s = build();
    const lv = ['GEN-DZ-2', 'GEN-TV', 'GEN-AP', 'GEN-KAM', 'GEN-EZS-PIR', 'GEN-EZS-MK'].map(
      (c, i) => s.place(c, [800 + i * 400, 100]),
    );
    const proposal = s.apply();
    expect(Object.keys(s.p.connections).length).toBeGreaterThan(0);
    for (const id of lv) {
      expect(Object.values(s.p.connections).some((c) => c.deviceId === id)).toBe(false);
      expect(proposal.changes.some((ch) => ch.kind === 'connect' && ch.deviceId === id)).toBe(
        false,
      );
    }
    const rows = cableTable(s.p, { itemOf, profile }).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => lv.includes(r.deviceId))).toBe(false);
    const findings = collectFindings(s.p, { itemOf, profile });
    expect(findings.some((f) => f.entity.kind === 'device' && lv.includes(f.entity.id as Id))).toBe(
      false,
    );
  });
});

describe('návrh zapojení – LED pásky 12/24 V', () => {
  const to = (s: Setup, id: Id) =>
    Object.values(s.p.connections).find((c) => c.deviceId === id)?.to ?? null;
  const ofKind = (s: Setup, kind: string, channelType: string | null = null) =>
    Object.values(s.p.panelDevices).filter(
      (d) => d.kind === kind && (channelType === null || d.channelType === channelType),
    );

  it('KNX: barvy na kanály LED aktoru, zdroj podle napětí s jističem, opakování nic nemění', () => {
    const s = build('knx');
    const rgb = s.place('GEN-LED24-RGB', [1000, 1000]);
    const cct = s.place('GEN-LED24-CCT', [1500, 1000]);
    const w12 = s.place('GEN-LED12-1', [2000, 1000]);
    s.run(updateDevice({ id: w12, led: { wattsPerM: 9.6, lengthM: 2 } }));
    const r = s.apply();
    const spans = [rgb, cct].map((id) => to(s, id) as { channel: number; more?: number[] });
    const used = spans.flatMap((t) => [t.channel, ...(t.more ?? [])]);
    expect(used).toHaveLength(5);
    expect(new Set(used).size).toBe(5);
    // každé napětí má svůj aktor a zdroj, zdroj svůj jistič
    const a24 = (to(s, rgb) as { panelDeviceId: Id }).panelDeviceId;
    const a12 = (to(s, w12) as { panelDeviceId: Id }).panelDeviceId;
    expect((to(s, cct) as { panelDeviceId: Id }).panelDeviceId).toBe(a24);
    expect(a12).not.toBe(a24);
    const supplyOf = (id: Id) => s.p.panelDevices[s.p.panelDevices[id]!.supplyId!]!;
    expect(supplyOf(a24)).toMatchObject({ kind: 'dcSupply', dcVoltageV: 24 });
    expect(supplyOf(a12)).toMatchObject({ kind: 'dcSupply', dcVoltageV: 12 });
    expect(supplyOf(supplyOf(a24).id).kind).toBe('breaker');
    expect(supplyOf(supplyOf(a24).id).id).not.toBe(supplyOf(supplyOf(a12).id).id);
    // výkon zdroje se nevymýšlí
    expect(supplyOf(a24).dcPowerW ?? null).toBeNull();
    expect(r.warnings).toContainEqual({
      code: 'dcPowerUnknown',
      params: { label: supplyOf(a12).label, watts: 20 },
    });
    expect(r.warnings).toContainEqual({
      code: 'dcLoadUnknown',
      params: { label: supplyOf(a24).label },
    });
    // i jistič zdroje má fázi
    expect(circuitAt(s.p, supplyOf(supplyOf(a24).id).id, 1)?.phase).toMatch(/^L[123]$/);
    expect(s.propose().changes).toEqual([]);
  });

  it('použije existující aktor a zdroj, pásek s více barvami než volných kanálů jde na nový', () => {
    const s = build('knx');
    const ids = { act: 'ACT' as Id, dc: 'DC' as Id };
    s.run(
      addPanelDevice({
        id: ids.act,
        panelId: s.panelId,
        kind: 'knxActuator',
        label: 'LED1',
        channelType: 'ledCv',
        channels: 5,
      }),
    );
    s.run(
      addPanelDevice({
        id: ids.dc,
        panelId: s.panelId,
        kind: 'dcSupply',
        label: 'Z1',
        dcVoltageV: 24,
      }),
    );
    const manual = s.place('GEN-LED24-CCT', [1500, 1000]);
    const fixed = { kind: 'panelDevice' as const, panelDeviceId: ids.act, channel: 3, more: [2] };
    s.run(connectDevice({ deviceId: manual, to: fixed }));
    const one = s.place('GEN-LED24-CCT', [1000, 1000]);
    const rgb = s.place('GEN-LED24-RGB', [2000, 1000]);
    s.apply();
    expect(to(s, manual)).toEqual(fixed);
    const spots = [one, rgb].map((id) => to(s, id) as { panelDeviceId: Id; channel: number });
    expect(spots.filter((t) => t.panelDeviceId === ids.act)).toEqual([
      expect.objectContaining({ channel: expect.any(Number) }),
    ]);
    // jiný aktor než ruční dostane stejný počet kanálů i zdroj; zdroj 24 V se nepřidává
    const other = spots.find((t) => t.panelDeviceId !== ids.act)!.panelDeviceId;
    expect(s.p.panelDevices[other]).toMatchObject({ channels: 5, supplyId: ids.dc });
    expect(ofKind(s, 'dcSupply')).toHaveLength(1);
    expect(s.p.panelDevices[ids.dc]!.supplyId).toBeNull();
    expect(s.propose().changes).toEqual([]);
  });

  it('klasika: pásek za zdroj nebo ovladač v místnosti, bez zdroje jen upozorní', () => {
    const s = build();
    const psu = s.place('GEN-LED-ZDR24', [1000, 1000]);
    const ctl = s.place('GEN-LED-OVL5', [1200, 1000]);
    const rgb = s.place('GEN-LED24-RGB', [1500, 1000]);
    const w12 = s.place('GEN-LED12-1', [1600, 1000]);
    const dig = s.place('GEN-LED24-DIG', [1700, 1000]);
    const r = s.apply();
    expect(to(s, ctl)).toEqual({ kind: 'device', deviceId: psu });
    expect(to(s, rgb)).toEqual({ kind: 'device', deviceId: ctl });
    expect(to(s, w12)).toBeNull();
    expect(to(s, dig)).toBeNull();
    expect(r.warnings).toContainEqual({ code: 'noLedSource', params: { count: 2 } });
    expect(ofKind(s, 'knxActuator')).toHaveLength(0);
    expect(s.propose().changes).toEqual([]);
  });

  it('odebraný pásek odebere i navržený aktor, zdroj a jeho jistič', () => {
    const s = build('knx');
    // vývod pro LED z fixture by navržený aktor držel dál
    s.run(removeDevice({ id: s.k('LED1') }));
    s.apply();
    const before = Object.keys(s.p.panelDevices).length;
    const strip = s.place('GEN-LED12-1', [1000, 1000]);
    s.apply();
    expect(ofKind(s, 'dcSupply')).toHaveLength(1);
    s.run(removeDevice({ id: strip }));
    s.apply();
    expect(ofKind(s, 'dcSupply')).toHaveLength(0);
    expect(Object.keys(s.p.panelDevices)).toHaveLength(before);
    expect(s.propose().changes).toEqual([]);
  });
});

describe('jištění v návrhu zapojení', () => {
  const defaults = SUGGESTED_PROTECTION;
  const rcds = (s: Setup) =>
    Object.values(s.p.panelDevices)
      .filter((d) => d.kind === 'rcd')
      .sort((a, b) => a.label.localeCompare(b.label));
  const codes = (r: { warnings: { code: string }[] }) => r.warnings.map((w) => w.code);
  const setup = (mode: InstallMode = 'classic', d = defaults) => {
    const s = build(mode);
    s.run(setProtectionDefaults({ defaults: d }));
    return s;
  };
  const pdOf = (s: Setup, key: string) => s.p.panelDevices[terminalOf(s, key)!.panelDeviceId]!;

  it('bez potvrzených hodnot nic nevyplní a řekne to', () => {
    const s = build();
    const r = s.apply();
    expect(codes(r)).toContain('protectionMissing');
    expect(breakers(s).every((d) => d.ratedCurrentA === null && d.rcdId === null)).toBe(true);
    expect(Object.values(s.p.panelDevices).some((d) => ['rcd', 'spd'].includes(d.kind))).toBe(
      false,
    );
  });

  it('výchozí hodnoty nastaví jen uživatel', () => {
    const s = build();
    expect(() =>
      execute(s.p, setProtectionDefaults({ defaults }), {
        ids: createSeededIdGenerator(1),
        actor: 'automation',
      }),
    ).toThrow();
  });

  it('jistič podle druhu obvodu, chránič nad ním a SPD v hlavním rozvaděči', () => {
    const s = setup();
    s.apply();
    expect(pdOf(s, 'Z1')).toMatchObject({ ratedCurrentA: 16, characteristic: 'B', poles: 1 });
    const lit = s.p.panelDevices[terminalOf(s, 'L1')!.panelDeviceId]!;
    expect(lit).toMatchObject({ ratedCurrentA: 10, characteristic: 'B', poles: 1 });
    expect(rcds(s).length).toBeGreaterThan(0);
    for (const r of rcds(s)) {
      expect(r).toMatchObject({
        ratedCurrentA: 40,
        residualMa: 30,
        rcdType: 'A',
        poles: 4,
        origin: 'auto',
      });
      const under = breakers(s).filter((b) => b.rcdId === r.id).length;
      expect(under).toBeGreaterThan(0);
      expect(under).toBeLessThanOrEqual(6);
    }
    expect(breakers(s).every((b) => b.rcdId !== null)).toBe(true);
    expect(Object.values(s.p.panelDevices).filter((d) => d.kind === 'spd')).toHaveLength(1);
    const found = collectFindings(s.p, {
      itemOf,
      profile,
      cables: cableTable(s.p, { itemOf, profile }).rows,
    }).map((f) => f.code);
    for (const code of ['socketNoRcd', 'noRating', 'noSpd', 'manyCircuits'])
      expect(found).not.toContain(code);
  });

  it('druhý návrh nic nemění, změněná výchozí hodnota se propíše', () => {
    for (const mode of ['classic', 'hybrid', 'knx'] as const) {
      const s = setup(mode);
      s.apply();
      expect(s.propose().commands).toEqual([]);
    }
    const s = setup();
    s.apply();
    s.run(
      setProtectionDefaults({
        defaults: { ...defaults, rcd: { ...defaults.rcd!, ratedCurrentA: 63, maxCircuits: 2 } },
      }),
    );
    s.apply();
    expect(rcds(s).every((r) => r.ratedCurrentA === 63)).toBe(true);
    for (const r of rcds(s))
      expect(breakers(s).filter((b) => b.rcdId === r.id).length).toBeLessThanOrEqual(2);
    expect(s.propose().commands).toEqual([]);
  });

  it('jen zásuvky pod chráničem: ostatní jističe zůstanou bez něj', () => {
    const s = setup('classic', { ...defaults, rcd: { ...defaults.rcd!, groups: [] } });
    s.apply();
    expect(pdOf(s, 'Z1').rcdId).not.toBeNull();
    expect(pdOf(s, 'L1').rcdId).toBeNull();
  });

  it('ruční a zamčené přístroje a přístroje z importu nepřepíše', () => {
    const s = setup();
    const manual = s.apply() && pdOf(s, 'Z1');
    s.run(updatePanelDevice({ id: manual.id, ratedCurrentA: 13, rcdId: null }));
    const other = breakers(s).find((b) => b.id !== manual.id)!;
    const lock = (id: Id, patch: object) => ({
      ...s.p,
      panelDevices: { ...s.p.panelDevices, [id]: { ...s.p.panelDevices[id]!, ...patch } },
    });
    const next = { ...defaults, breakers: { ...defaults.breakers } };
    for (const g of Object.keys(next.breakers) as (keyof typeof next.breakers)[])
      next.breakers[g] = { ratedCurrentA: 6, characteristic: 'C' };
    for (const patch of [{ locked: true }, { review: 'pending' }]) {
      const p = {
        ...(lock(other.id, patch) as Project),
        protectionDefaults: next,
      };
      const r = proposeWiring(p, { itemOf, profile, ids: createSeededIdGenerator(9) });
      expect(r.preview.panelDevices[manual.id]).toEqual(p.panelDevices[manual.id]);
      expect(r.preview.panelDevices[other.id]).toEqual(p.panelDevices[other.id]);
      const third = breakers(s).find((b) => b.id !== manual.id && b.id !== other.id)!;
      expect(r.preview.panelDevices[third.id]!.ratedCurrentA).toBe(6);
    }
  });

  it('jistič nad dovolený proud kabelu ani pod proud spotřebiče nenavrhne', () => {
    const big = setup('classic', {
      ...defaults,
      breakers: { ...defaults.breakers, socket: { ratedCurrentA: 63, characteristic: 'B' } },
    });
    const r = big.apply();
    expect(codes(r)).toContain('protectionCable');
    expect(pdOf(big, 'Z1').ratedCurrentA).toBeNull();
    expect(big.propose().commands).toEqual([]);
    // nižší jistič z nápravy kabelů zůstane, vyšší než kabel ne
    const id = pdOf(big, 'Z1').id;
    const ours = { ids: big.ids, actor: 'automation' as const };
    for (const [ratedCurrentA, kept] of [
      [10, 10],
      [50, null],
    ] as const) {
      const lowered = execute(big.p, updatePanelDevice({ id, ratedCurrentA }), ours).state;
      const next = proposeWiring(lowered, { itemOf, profile, ids: big.ids });
      expect(next.preview.panelDevices[id]!.ratedCurrentA).toBe(kept);
    }

    const s = setup();
    const strong = (code: string) => {
      const item = itemOf(code);
      return item?.category === 'luminaire'
        ? { ...item, electrical: { ...item.electrical!, powerW: 5000 } }
        : item;
    };
    const plan = proposeWiring(s.p, { itemOf: strong, profile, ids: s.ids });
    expect(codes(s.apply(plan))).toContain('protectionLoad');
    expect(pdOf(s, 'L1').ratedCurrentA).toBeNull();
  });

  it('spotřebič bez počtu fází nechá na uživateli', () => {
    const s = setup();
    const wallbox = s.place('GEN-PP-WALLBOX', [1500, 100]);
    const r = s.apply();
    expect(codes(r)).toContain('protectionPhases');
    const pd = s.p.panelDevices[traceToPanel(s.p, wallbox).terminal!.panelDeviceId]!;
    expect(pd).toMatchObject({ ratedCurrentA: null, rcdId: null });
  });

  it('zapojení jen vybraných prvků nesáhne na hotové přístroje', () => {
    const s = build();
    s.apply();
    s.run(setProtectionDefaults({ defaults }));
    const before = structuredClone(s.p.panelDevices);
    const added = s.place('GEN-PP-TROUBA', [1500, 100]);
    const r = proposeWiring(s.p, { itemOf, profile, ids: s.ids, only: new Set([added]) });
    for (const id of Object.keys(before) as Id[])
      expect(r.preview.panelDevices[id]).toEqual(before[id]);
    const pd = r.preview.panelDevices[traceToPanel(r.preview, added).terminal!.panelDeviceId]!;
    expect(pd).toMatchObject({ ratedCurrentA: 16, poles: 1 });
    expect(pd.rcdId).not.toBeNull();
    expect(Object.values(r.preview.panelDevices).some((d) => d.kind === 'spd')).toBe(false);
  });
});
