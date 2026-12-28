import { describe, expect, it } from 'vitest';
import {
  AutomationGuardError,
  CommandError,
  applyPatches,
  defineCommand,
  execute,
  isCommandRegistered,
} from './command';
import {
  addFloor,
  setMaterialPrice,
  saveInvoice,
  deleteInvoice,
  setConduitLayers,
  removeFloor,
  renameProject,
  setFloorFlags,
  updateFloor,
  updateProjectSettings,
} from './commands';
import { deleteDiaryEntry, saveDiaryEntry } from './site';
import { canAutomationModify } from './entity';
import type { Id } from './ids';
import { SCHEMA_VERSION } from './model';
import { fixture } from './testing';

describe('příkazy', () => {
  it('nový projekt má aktuální verzi schématu a výchozí profil', () => {
    const { project } = fixture();
    expect(project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(project.rulesProfile).toBe('CZ-2026-12');
    expect(project.mainBreakerA).toBeNull();
  });

  it('příkaz vrátí nový stav a patche; inverzní patche vrátí původní stav', () => {
    const { project, user } = fixture();
    const r = execute(project, renameProject({ name: '  Dům  ' }), user);
    expect(r.state.name).toBe('Dům');
    expect(project.name).toBe('Test');
    expect(r.patches).toEqual([{ op: 'replace', path: ['name'], value: 'Dům' }]);
    expect(applyPatches(r.state, r.inversePatches)).toEqual(project);
  });

  it('neplatný vstup vyhodí CommandError a stav nemění', () => {
    const { project, user } = fixture();
    expect(() => execute(project, renameProject({ name: ' ' }), user)).toThrow(CommandError);
    expect(() => execute(project, { type: 'nic', payload: null }, user)).toThrow(/Neznámý/);
  });

  it('nelze zaregistrovat stejný typ dvakrát', () => {
    expect(isCommandRegistered('project.rename')).toBe(true);
    expect(() => defineCommand('project.rename', () => {})).toThrow(/už zaregistrovaný/);
  });

  it('podlaží: přidání, úprava, odebrání', () => {
    const { project, user } = fixture();
    let s = execute(project, addFloor({ name: '1.NP', clearHeightMm: 2750 }), user).state;
    const id = s.floorOrder[0] as Id;
    expect(s.floors[id]).toMatchObject({
      name: '1.NP',
      origin: 'manual',
      locked: false,
      clearHeightMm: 2750,
    });
    s = execute(
      s,
      updateFloor({ id, name: 'Přízemí', elevationMm: 0, clearHeightMm: 2800 }),
      user,
    ).state;
    expect(s.floors[id]?.name).toBe('Přízemí');
    s = execute(s, removeFloor({ id }), user).state;
    expect(s.floorOrder).toEqual([]);
    expect(() => execute(s, updateFloor({ id }), user)).toThrow(CommandError);
    expect(() => execute(s, removeFloor({ id }), user)).toThrow(CommandError);
  });

  it('podlaží s existujícím ID nejde přidat znovu', () => {
    const { project, user } = fixture();
    const s = execute(project, addFloor({ name: 'A' }), user).state;
    const id = s.floorOrder[0] as Id;
    expect(() => execute(s, addFloor({ name: 'B', id }), user)).toThrow(/už existuje/);
  });

  it('nastavení projektu', () => {
    const { project, user } = fixture();
    const s = execute(
      project,
      updateProjectSettings({
        network: 'TN-S',
        mainBreakerA: 25,
        voltageV: 230,
        rulesProfile: 'CZ-2026-12',
      }),
      user,
    ).state;
    expect(s).toMatchObject({ network: 'TN-S', mainBreakerA: 25 });
  });
});

describe('ochrana ručních a zamčených entit před automatikou', () => {
  const setup = () => {
    const f = fixture();
    let s = execute(f.project, addFloor({ name: 'auto', origin: 'auto' }), f.auto).state;
    s = execute(s, addFloor({ name: 'ruční' }), f.user).state;
    s = execute(s, addFloor({ name: 'zamčené', origin: 'auto' }), f.user).state;
    const [autoId, manualId, lockedId] = s.floorOrder as [Id, Id, Id];
    s = execute(s, setFloorFlags({ id: lockedId }), f.user).state;
    s = execute(s, setFloorFlags({ id: lockedId, locked: true }), f.user).state;
    return { ...f, s, autoId, manualId, lockedId };
  };

  it('canAutomationModify', () => {
    expect(canAutomationModify({ origin: 'auto', locked: false })).toBe(true);
    expect(canAutomationModify({ origin: 'manual', locked: false })).toBe(false);
    expect(canAutomationModify({ origin: 'auto', locked: true })).toBe(false);
  });

  it('automatika vytváří entity s origin=auto a smí měnit auto entity', () => {
    const { s, auto, autoId } = setup();
    expect(s.floors[autoId]?.origin).toBe('auto');
    const r = execute(s, updateFloor({ id: autoId, name: 'přepočteno' }), auto);
    expect(r.state.floors[autoId]?.name).toBe('přepočteno');
  });

  it.each(['manualId', 'lockedId'] as const)('automatika nezmění ani nesmaže %s', (key) => {
    const ctx = setup();
    const id = ctx[key];
    expect(() => execute(ctx.s, updateFloor({ id, name: 'x' }), ctx.auto)).toThrow(
      AutomationGuardError,
    );
    expect(() => execute(ctx.s, removeFloor({ id }), ctx.auto)).toThrow(AutomationGuardError);
  });

  it('automatika neobejde ochranu nahrazením celé kolekce', () => {
    const { s, auto, manualId } = setup();
    const wipe = defineCommand<null>('test.wipeFloors', (draft) => {
      draft.floors = {};
      draft.floorOrder = [];
    });
    try {
      execute(s, wipe(null), auto);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AutomationGuardError);
      expect([manualId, s.floorOrder[2]]).toContain((e as AutomationGuardError).entityId);
    }
  });

  it('automatika smí přidávat nové entity vedle chráněných a chráněné zůstanou bajtově stejné', () => {
    const { s, auto, manualId, lockedId } = setup();
    const r = execute(s, addFloor({ name: 'nové' }), auto);
    expect(JSON.stringify(r.state.floors[manualId])).toBe(JSON.stringify(s.floors[manualId]));
    expect(JSON.stringify(r.state.floors[lockedId])).toBe(JSON.stringify(s.floors[lockedId]));
  });

  it('zámek a původ mění jen uživatel', () => {
    const { s, auto, autoId } = setup();
    expect(() => execute(s, setFloorFlags({ id: autoId, locked: true }), auto)).toThrow(
      /jen uživatel/,
    );
    expect(() => execute(s, setFloorFlags({ id: 'X' as Id }), setup().user)).toThrow(/neexistuje/);
  });

  it('uživatel smí měnit cokoli', () => {
    const { s, user, lockedId } = setup();
    expect(
      execute(s, setFloorFlags({ id: lockedId, origin: 'manual', locked: false }), user).state
        .floors[lockedId],
    ).toMatchObject({ origin: 'manual', locked: false });
  });
});

it('odstraní jen vybavení a zóny mazaného podlaží a umožní obnovu', () => {
  const { project, user } = fixture();
  let s = project;
  for (const name of ['A', 'B']) {
    s = execute(s, addFloor({ name, clearHeightMm: 2700 }), user).state;
    const floorId = s.floorOrder.at(-1)!;
    const base = {
      floorId,
      origin: 'manual' as const,
      locked: false,
      x: 0,
      y: 0,
      widthMm: 900,
      heightMm: 900,
    };
    const e = user.ids.next(),
      z = user.ids.next();
    s = {
      ...s,
      equipment: { ...s.equipment, [e]: { ...base, id: e, kind: 'shower' } },
      protectionZones: { ...s.protectionZones, [z]: { ...base, id: z, name } },
    };
  }
  const result = execute(s, removeFloor({ id: s.floorOrder[0]! }), user);
  for (const items of [result.state.equipment, result.state.protectionZones]) {
    expect(Object.values(items).map((i) => i.floorId)).toEqual([s.floorOrder[1]]);
  }
  expect(applyPatches(result.state, result.inversePatches)).toEqual(s);
});

it('cena materiálu rozlišuje nulu a zrušení ceny a odmítne chybný vstup', () => {
  const { project, user } = fixture();
  const price = (value: number | null, key = 'device:test') =>
    setMaterialPrice({ key, price: value });
  expect(execute(project, price(null), user).state).toEqual(project);
  const priced = execute(project, price(12.5), user).state;
  const zero = execute(priced, price(0), user).state;
  expect(zero.materialPricesCzk?.['device:test']).toBe(0);
  expect(execute(zero, price(null), user).state.materialPricesCzk).toEqual({});
  for (const c of [price(-1), price(Infinity), price(1, 'unknown')])
    expect(() => execute(project, c, user)).toThrow(CommandError);
});
it('skladba odmítne neplatné rozměry i chybějící podlaží', () => {
  const { project, user } = fixture();
  const state = execute(project, addFloor({ name: 'Patro' }), user).state;
  const layer = (depthMm: number, thicknessMm = 100) => ({ depthMm, thicknessMm });
  const cmd = setConduitLayers({ id: state.floorOrder[0]!, floor: layer(80), ceiling: layer(20) });
  expect(() => execute(project, cmd, user)).toThrow(CommandError);
  for (const floor of [layer(-1), layer(120), layer(NaN), layer(20, Infinity)])
    expect(() => execute(state, setConduitLayers({ ...cmd.payload, floor }), user)).toThrow(
      CommandError,
    );
  const result = execute(state, cmd, user);
  expect(applyPatches(result.state, result.inversePatches)).toEqual(state);
});

it('faktury kontrolují duplicitu, datum a přeplatek a podporují vrácení smazání', () => {
  const { project, user } = fixture();
  const bill = { supplier: 'Stavba', number: '1', date: '2026-12-01', amount: 15099, paid: 5000 };
  const added = execute(project, saveInvoice(bill), user).state;
  const id = added.invoices![0]!.id;
  for (const invalid of [
    { supplier: ' STAVBA ' },
    { number: '2', paid: 15100 },
    { number: '3', date: '2026-02-31' },
    { number: '4', allocations: [{ key: 'a', name: 'A', cents: 15100 }] },
    {
      number: '5',
      allocations: [
        { key: 'a', name: 'A', cents: 1 },
        { key: 'a', name: 'A', cents: 1 },
      ],
    },
  ]) {
    expect(() => execute(added, saveInvoice({ ...bill, ...invalid }), user)).toThrow(CommandError);
  }
  const paid = execute(added, saveInvoice({ ...bill, id, paid: 15099 }), user).state;
  expect(paid.invoices).toHaveLength(1);
  const result = execute(paid, deleteInvoice({ id }), user);
  expect(result.state.invoices).toEqual([]);
  expect(applyPatches(result.state, result.inversePatches)).toEqual(paid);
});

it('deník kontroluje práci, datum a odkazy, smazání faktury zachová zápis', () => {
  const { project, user } = fixture();
  const state = execute(
    project,
    saveInvoice({ supplier: 'Elektro', number: '1', amount: 100, paid: 0, date: '2026-02-01' }),
    user,
  ).state;
  const bill = state.invoices![0]!.id;
  const data = {
    date: '2026-02-02',
    crew: 'Jan',
    weather: '',
    work: ' Práce ',
    photos: [],
    invoiceIds: [bill],
  };
  for (const bad of [
    { work: ' ' },
    { date: '2026-02-30' },
    { photos: ['../image.jpg'] },
    { invoiceIds: [project.id] },
  ]) {
    expect(() => execute(state, saveDiaryEntry({ ...data, ...bad }), user)).toThrow(CommandError);
  }
  const added = execute(state, saveDiaryEntry(data), user).state;
  const entry = added.diary![0]!;
  expect(entry.work).toBe('Práce');
  const changed = execute(added, saveDiaryEntry({ ...entry, work: 'Hotovo' }), user).state;
  const detached = execute(changed, deleteInvoice({ id: bill }), user);
  expect(detached.state.diary![0]).toMatchObject({ work: 'Hotovo', invoiceIds: [] });
  const deleted = execute(detached.state, deleteDiaryEntry({ id: entry.id }), user);
  expect(deleted.state.diary).toEqual([]);
});
