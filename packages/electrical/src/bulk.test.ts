import {
  type Command,
  type Id,
  History,
  addFloor,
  createProject,
  createSeededIdGenerator,
} from '@ed/core';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  addWalls,
  createAssembly,
  placeDevice,
  resolveDevice,
  saveProtection,
  setDeviceFlags,
  updateDevice,
} from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import { type BulkValues, bulkSource, bulkSummary, planBulk } from './bulk';
import { addPanelDevice, connectDevice, createPanel } from './connection-commands';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;
let ids: ReturnType<typeof createSeededIdGenerator>;
let h: History;
let sockets: Id[];
const p = () => h.state;
const run = (c: Command) => h.execute(c, { ids, actor: 'user' });
const wall = () => Object.values(p().walls)[0]!.id;
function place(catalogCode: string, offsetMm: number, heightMm: number | null = 300): Id {
  const id = ids.next();
  run(
    placeDevice({
      id,
      floorId: p().floorOrder[0]!,
      catalogCode,
      placement: { kind: 'wall', wallId: wall(), offsetMm, side: 'right' },
      mounting: 'wall',
      heightMm,
    }),
  );
  return id;
}
const plan = (list: Id[], values: BulkValues) => planBulk(p(), itemOf, list, values);
const reasons = (list: Id[], values: BulkValues) =>
  plan(list, values).rows.flatMap((r) => (r.refusal ? [[r.id, r.refusal.reason]] : []));
const apply = (list: Id[], values: BulkValues) =>
  h.executeBatch(plan(list, values).commands, { ids, actor: 'user' }, 'dávka');
const height = (id: Id) => resolveDevice(p(), p().devices[id]!)!.heightMm;

beforeEach(() => {
  ids = createSeededIdGenerator(7);
  h = new History(createProject({ name: 'B' }, ids));
  run(addFloor({ name: '1.NP', clearHeightMm: 2700 }));
  run(
    addWalls({
      floorId: p().floorOrder[0]!,
      points: [
        { x: 0, y: 0 },
        { x: 20000, y: 0 },
      ],
      closed: false,
      thicknessMm: 200,
    }),
  );
  sockets = Array.from({ length: 15 }, (_, i) =>
    place('GEN-ZAS-1', 500 + i * 1000, i % 2 ? 1100 : 300),
  );
  run(createAssembly({ deviceIds: sockets.slice(0, 3), orientation: 'horizontal', pitchMm: 71 }));
});

describe('hromadná úprava vlastností', () => {
  it('15 zásuvek s rámečkem: různé hodnoty, zamčená pozice, opravená dávka, jediné Zpět', () => {
    const locked = sockets[9]!;
    run(setDeviceFlags({ id: locked, locked: true }));
    const summary = bulkSummary(p(), itemOf, sockets);
    expect(summary).toMatchObject({
      kinds: [{ code: 'GEN-ZAS-1', count: 15 }],
      frames: [{ selected: 3, members: sockets.slice(0, 3) }],
      locked: [locked],
    });
    expect(summary.fields.find((f) => f.field === 'heightMm')!.values.length).toBeGreaterThan(1);
    expect(summary.fields.find((f) => f.field === 'socketLoad')!.values).toEqual([null]);
    expect(summary.fields.some((f) => f.field === 'light')).toBe(false);

    const refused = plan(sockets, { heightMm: 450 });
    expect(refused.commands).toEqual([]);
    expect(refused.refused).toEqual([locked]);

    const rest = sockets.filter((id) => id !== locked);
    const before = p();
    const depth = h.undoDepth;
    expect(plan(rest, { heightMm: 450 }).changed).toHaveLength(14);
    apply(rest, { heightMm: 450 });
    for (const id of rest) expect(height(id)).toBe(450);
    expect(height(locked)).toBe(1100);
    expect(h.undoDepth).toBe(depth + 1);
    // stejné hodnoty podruhé nic nemění, ani u zamčeného prvku
    expect(plan(rest, { heightMm: 450 })).toMatchObject({ commands: [], changed: [], refused: [] });
    expect(reasons([locked], { heightMm: 1100 })).toEqual([]);
    h.undo();
    expect(p()).toEqual(before);
  });

  it('výška a přívod rámečku chtějí celou sestavu, typ zatížení jednotlivou pozici', () => {
    const [a, b, c] = sockets as [Id, Id, Id];
    expect(reasons([a, b], { heightMm: 500 })).toEqual([
      [a, 'framePart'],
      [b, 'framePart'],
    ]);
    expect(reasons([a], { cableEntry: 'ceilingConduit' })).toEqual([[a, 'framePart']]);
    expect(reasons([a], { socketLoad: 'pc' })).toEqual([]);
    expect(plan([a, b, c], { heightMm: 500, cableEntry: 'ceilingConduit' }).commands).toHaveLength(
      2,
    );
    run(setDeviceFlags({ id: c, locked: true }));
    expect(reasons([a, b, c], { heightMm: 500 })).toEqual([
      [a, 'frameLocked'],
      [b, 'frameLocked'],
      [c, 'locked'],
    ]);
  });

  it('nevhodná vlastnost, výška a ochranná zóna mají vlastní důvod', () => {
    const [x] = sockets.slice(5) as [Id];
    const button = place('GEN-SP-1', 18000, 1200);
    expect(reasons([x, button], { socketLoad: 'pc' })).toEqual([[button, 'field']]);
    for (const heightMm of [0, -5, 2701, NaN, null])
      expect(reasons([x], { heightMm })).toEqual([[x, 'height']]);
    run(
      saveProtection({
        floorId: p().floorOrder[0]!,
        name: 'Z',
        shape: 'rect',
        targets: ['socket'],
        x: 5300,
        y: -300,
        widthMm: 400,
        heightMm: 600,
        fromMm: 400,
        toMm: 600,
      }),
    );
    expect(reasons([x], { heightMm: 450 })).toEqual([[x, 'zone']]);
    expect(reasons([x], { heightMm: 700 })).toEqual([]);
  });

  it('přívod okenních kontaktů na stropní nechá zapojení a ostatní vazby', () => {
    const panelId = ids.next();
    const input = ids.next();
    run(createPanel({ id: panelId, deviceId: place('GEN-RZV', 19000), label: 'RP' }));
    run(
      addPanelDevice({
        id: input,
        panelId,
        kind: 'knxBinaryInput',
        label: 'BI1',
        channels: 8,
      }),
    );
    const code = DEFAULT_CATALOG_CZ.items.find((i) => i.category === 'windowContact')!.code;
    const contacts = [16000, 16500, 17000].map((x) => place(code, x, 2000));
    contacts.forEach((deviceId, i) =>
      run(
        connectDevice({
          deviceId,
          to: { kind: 'panelDevice', panelDeviceId: input, channel: i + 1 },
        }),
      ),
    );
    const before = p();
    apply(contacts, { cableEntry: 'ceilingConduit' });
    for (const id of contacts)
      expect(p().devices[id]).toEqual({ ...before.devices[id], cableEntry: 'ceilingConduit' });
    expect({ ...p(), devices: {} }).toEqual({ ...before, devices: {} });
  });

  it('kopíruje jen přenositelné vlastnosti, bez ID, označení, polohy a vazeb', () => {
    const [from, to] = sockets.slice(6) as [Id, Id];
    run(updateDevice({ id: from, label: 'Z1', socketLoad: 'pc', cableEntry: 'floorConduit' }));
    const values = bulkSource(p(), itemOf, from);
    expect(values).toEqual({
      heightMm: height(from),
      cableEntry: 'floorConduit',
      installMode: null,
      socketLoad: 'pc',
      catalogCode: 'GEN-ZAS-1',
    });
    const before = p().devices[to]!;
    apply([to], values);
    expect(p().devices[to]).toEqual({
      ...before,
      heightMm: height(from),
      cableEntry: 'floorConduit',
      socketLoad: 'pc',
    });
    expect(bulkSource(p(), itemOf, 'neni' as Id)).toEqual({});
  });

  it('výrobek mění jen u stejného použití', () => {
    const button = place('GEN-SP-1', 18000, 1200);
    const [x] = sockets.slice(5) as [Id];
    expect(reasons([x, button], { catalogCode: 'GEN-ZAS-2' })).toEqual([[button, 'category']]);
    apply([x], { catalogCode: 'GEN-ZAS-2' });
    expect(p().devices[x]!.catalogCode).toBe('GEN-ZAS-2');
  });
});
