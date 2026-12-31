import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type AmpacityRow,
  type CableSizingSettings,
  type Command,
  History,
  type Id,
  type Project,
  addFloor,
  batchContext,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { setCableReserves, setCableType } from './cable-commands';
import {
  type RemedyKind,
  proposeCableRemedy,
  remedyState,
  solvedBySplit,
  withSection,
  withoutSharedCorridors,
} from './cable-remedy';
import { setCableSizing } from './cable-sizing';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  updatePanelDevice,
} from './connection-commands';
import { type CableRow, cableTable } from './routing';
import { setRuleOverride } from './wiring-commands';

const base = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const profile = loadBuiltinProfile('CZ-2026-12');
/** Smyšlené tabulky pro test, záměrně kulatá čísla. */
const row = (sectionMm2: number, izA: number): AmpacityRow => ({
  method: 'X',
  material: 'Cu',
  insulation: 'PVC',
  loadedCores: 2,
  sectionMm2,
  izA,
});
const TABLES: Partial<CableSizingSettings> = {
  powerFactor: 1,
  methods: { floorConduit: 'X' },
  ampacity: [row(2.5, 20), row(4, 28), row(6, 40)],
  temperature: { ambientC: 25, PVC: 1, XLPE: null },
  offRouteCircuits: 1,
  grouping: [
    { circuits: 2, factor: 0.8 },
    { circuits: 3, factor: 0.7 },
    { circuits: 6, factor: 0.5 },
  ],
  source: 'test',
};

/** Tři zásuvkové obvody po 16 A, kabely 3×2,5 v jednom svazku. */
function setup(watts: number | null = 2000, rating = 16) {
  const itemOf = (code: string): CatalogItem | null => {
    const i = base.get(code) ?? null;
    return i?.electrical && code === 'GEN-ZAS-1' && watts !== null
      ? { ...i, electrical: { ...i.electrical, powerW: watts } }
      : i;
  };
  const opts = { itemOf, profile };
  const ids = createSeededIdGenerator(7);
  let p: Project = createProject({ name: 'D' }, ids);
  const user = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  const auto = (c: Command) => (p = execute(p, c, { ids, actor: 'automation' }).state);
  user(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  user(setCableReserves({ boxMm: 0, panelMm: 0 }));
  user(setCableSizing(TABLES));
  user(setRuleOverride({ ruleId: 'CABLE.VOLTAGE_DROP', key: 'maxDropPct', value: 5 }));
  const place = (code: string, x: number) => {
    const id = ids.next();
    user(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode: code,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const panelId = ids.next();
  user(createPanel({ id: panelId, deviceId: place('GEN-RZV', 0), label: 'RH' }));
  const circuits = [1, 2, 3].map((n) => {
    const fa = ids.next();
    auto(
      addPanelDevice({
        id: fa,
        panelId,
        kind: 'breaker',
        label: 'FA' + n,
        poles: 1,
        ratedCurrentA: rating,
      }),
    );
    const socket = place('GEN-ZAS-1', 3000 * n);
    auto(
      connectDevice({
        deviceId: socket,
        to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 },
      }),
    );
    return { fa, socket };
  });
  /** Kabely v daných svazcích: číslo = společný úsek. */
  const cables = (bundles: number[] = [1, 1, 1], lengthM = 10): CableRow[] =>
    cableTable(p, opts).rows.map((r) => {
      const n = circuits.findIndex((c) => c.socket === r.deviceId);
      return {
        ...r,
        lengthMm: lengthM * 1000,
        segments: [
          { laying: 'floorConduit', edgeId: ('edge' + (bundles[n] ?? 'x' + r.deviceId)) as Id },
        ] as unknown as NonNullable<CableRow['segments']>,
      };
    });
  const state = (bundles?: number[], lengthM?: number) =>
    remedyState(p, cables(bundles, lengthM), opts);
  const all = (kind: RemedyKind) => new Map(state().remedies.map((r) => [r.key, kind]));
  return {
    get p() {
      return p;
    },
    ids,
    opts,
    user,
    auto,
    place,
    circuits,
    cables,
    state,
    all,
  };
}

it('označení s jiným průřezem zachová tvar', () => {
  expect(withSection('CYKY-J 3×2,5', 4)).toBe('CYKY-J 3×4');
  expect(withSection('CYKY-J 3x1.5 mm2', 2.5)).toBe('CYKY-J 3x2.5 mm2');
  expect(withSection('H05VV-F 3G1,5', 2.5)).toBe('H05VV-F 3G2,5');
  expect(withSection('J-Y(St)Y 2×2×0,8', 1)).toBeNull();
  expect(withSection(null, 4)).toBeNull();
});

describe('porovnání možností', () => {
  it('svazek tří obvodů: větší průřez, menší jistič i rozdělení', () => {
    // 20 · 0,7 = 14 A < 16 A; 4 mm² dá 19,6 A
    const s = setup();
    const { remedies, over } = s.state();
    expect(over).toBe(3);
    expect(remedies).toHaveLength(3);
    expect(remedies[0]).toMatchObject({
      key: s.circuits[0]!.fa,
      inA: 16,
      section: { changes: [{ from: 'CYKY-J 3×2,5', to: 'CYKY-J 3×4' }], left: 0, reason: null },
      breaker: { toA: 13, loadUnknown: false, reason: null },
      split: { maxCircuits: 2, reason: null },
    });
    expect(remedies[0]!.cables[0]!.izA).toBeCloseTo(14, 9);
  });

  it('nižší jistič nesmí být pod známým příkonem, neznámý příkon přizná', () => {
    const s = setup(3200);
    expect(s.state().remedies[0]!.breaker).toMatchObject({ toA: null, reason: 'noRating' });
    const unknown = setup(null);
    expect(unknown.state().remedies[0]!.breaker).toMatchObject({ toA: 13, loadUnknown: true });
  });

  it('příkon nad jističem průřez ani nižší jistič nevyřeší', () => {
    const s = setup(5000);
    expect(s.state().remedies[0]).toMatchObject({
      section: { changes: [], left: 1, reason: 'overloaded' },
      breaker: { toA: null, reason: 'overloaded' },
      split: { maxCircuits: null, reason: 'overloaded' },
    });
  });

  it('kabel sám mimo svazek nerozdělí a bez většího průřezu v tabulce to řekne', () => {
    const s = setup(2000, 50);
    const r = s.state([1, 2, 3]).remedies[0]!;
    expect(r.split).toEqual({ maxCircuits: null, reason: 'notBundled' });
    expect(r.section).toEqual({ changes: [], left: 1, reason: 'noSection' });
    expect(s.state().remedies[0]!.split.reason).toBe('notEnough');
  });

  it('průřez, který tabulka pro uložení nemá, přeskočí', () => {
    const s = setup();
    s.user(
      setCableSizing({ ampacity: [row(2.5, 20), { ...row(4, 28), method: 'Y' }, row(6, 40)] }),
    );
    expect(s.state().remedies[0]!.section.changes[0]!.to).toBe('CYKY-J 3×6');
  });

  it('úbytek na konci řady zvětší celou cestu od jističe, jen u toho obvodu', () => {
    const s = setup(1500);
    const end = s.place('GEN-ZAS-1', 20000);
    s.auto(
      connectDevice({
        deviceId: end,
        to: { kind: 'device', deviceId: s.circuits[0]!.socket },
      }),
    );
    s.user(setCableSizing({ ampacity: [row(2.5, 60), row(4, 80), row(6, 90)] }));
    // 2·80·3000/(56,05·2,5·230) = 6,5 % a polovina za ním: na 5 % stačí až 6 a 4 mm²
    const { remedies } = s.state([1, 2, 3], 80);
    expect(remedies).toHaveLength(1);
    const [r] = remedies;
    expect(r!.cables.map((c) => [c.overLoad, c.overDrop])).toContainEqual([false, true]);
    expect(r!.section.reason).toBeNull();
    expect(r!.section.changes.map((c) => c.deviceId).sort()).toEqual(
      [end, s.circuits[0]!.socket].sort(),
    );
    expect(r!.split.reason).toBe('notBundled');
    expect(r!.breaker.reason).toBe('noRating');
    const plan = proposeCableRemedy(s.state([1, 2, 3], 80), new Map([[r!.key, 'section']]), {
      ...s.opts,
      ids: s.ids,
    });
    expect(plan.after.over).toBe(0);
  });
});

describe('použití vybraných změn', () => {
  it('každý obvod jinak, jeden krok zpět a stejný výsledek jako úplný výpočet', () => {
    const s = setup();
    const today = s.state();
    const [a, b] = today.remedies;
    const plan = proposeCableRemedy(
      today,
      new Map([
        [a!.key, 'section'],
        [b!.key, 'breaker'],
      ]),
      { ...s.opts, ids: s.ids },
    );
    expect(plan.before).toBe(3);
    expect(plan.after.over).toBe(1);
    expect(plan.changes.map((c) => c.kind)).toEqual(['section', 'breaker']);
    const history = new History(s.p);
    history.executeBatch(
      plan.commands,
      batchContext({ ids: s.ids, actor: 'automation' }, plan.manualCommands),
      'náprava',
    );
    const next = history.state;
    expect(next.panelDevices[s.circuits[1]!.fa]!.ratedCurrentA).toBe(13);
    expect(next.panelDevices[s.circuits[1]!.fa]!.origin).toBe('auto');
    expect(Object.values(next.cables)).toMatchObject([
      { deviceId: s.circuits[0]!.socket, cableType: 'CYKY-J 3×4', origin: 'auto' },
    ]);
    history.undo();
    expect(history.state).toEqual(s.p);
  });

  it('ruční a zamčené kabely a přístroje zůstanou beze změny', () => {
    const s = setup();
    const [a, b, c] = s.circuits;
    s.user(setCableType({ deviceId: a!.socket, kind: 'power', cableType: 'CYKY-O 3×2,5' }));
    s.auto(setCableType({ deviceId: b!.socket, kind: 'power', cableType: 'CYKY-J 3×2,5' }));
    s.user(updatePanelDevice({ id: a!.fa, label: 'FA1' }));
    const locked = structuredClone(s.p) as Project;
    for (const x of Object.values(locked.cables))
      if (x.deviceId === b!.socket) Object.assign(x, { locked: true });
    Object.assign(locked.panelDevices[b!.fa]!, { locked: true });
    Object.assign(locked.panelDevices[c!.fa]!, { modelCode: 'OEZ-41640' });
    const today = remedyState(locked, s.cables(), s.opts);
    expect(today.remedies.map((r) => [r.section.reason, r.breaker.reason])).toEqual([
      ['cableKept', 'breakerKept'],
      ['cableKept', 'breakerKept'],
      [null, 'breakerKept'],
    ]);
    for (const kind of ['section', 'breaker'] as const) {
      const plan = proposeCableRemedy(today, new Map(today.remedies.map((r) => [r.key, kind])), {
        ...s.opts,
        ids: s.ids,
      });
      for (const x of Object.values(locked.cables)) expect(plan.preview.cables[x.id]).toBe(x);
      expect(plan.preview.panelDevices).toBe(locked.panelDevices);
    }
  });

  it('bez výběru nic nemění', () => {
    const s = setup();
    const today = s.state();
    const plan = proposeCableRemedy(today, new Map(), { ...s.opts, ids: s.ids });
    expect(plan.commands).toEqual([]);
    expect(plan.after).toBe(today);
  });

  it('rozdělení svazku: po něm se ostatní obvody posoudí znovu', () => {
    const s = setup();
    const today = s.state();
    const setting = withoutSharedCorridors(s.p, s.ids);
    // FA1 vede sám, FA2 a FA3 zůstaly spolu: 20 · 0,8 = 16 A stačí všem
    const state = remedyState(setting.project, s.cables([1, 2, 2]), s.opts);
    const separated = { state, setting: setting.command, commands: [] };
    expect(solvedBySplit(today, state).size).toBe(3);
    const [a, b] = today.remedies;
    const plan = proposeCableRemedy(
      today,
      new Map<string, RemedyKind>([
        [a!.key, 'split'],
        [b!.key, 'section'],
      ]),
      { ...s.opts, ids: s.ids },
      separated,
    );
    expect(plan).toMatchObject({ split: true, changes: [], before: 3 });
    expect(plan.after.over).toBe(0);
    expect(plan.preview.autoRoute?.sharedCorridors).toBe(false);
    expect(plan.manualCommands).toEqual([setting.command]);
    // nevybrané rozdělení nastavení nemění
    const other = proposeCableRemedy(
      today,
      new Map([[a!.key, 'section']]),
      { ...s.opts, ids: s.ids },
      separated,
    );
    expect(other.split).toBe(false);
    expect(other.preview.autoRoute).toEqual(s.p.autoRoute);
  });
});
