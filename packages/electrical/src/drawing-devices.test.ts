import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type Project, addFloor, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { addWalls, resolveDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { type DrawingSymbol, drawingDeviceCommands, planDrawingDevices } from './drawing-devices';

const items = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string): CatalogItem | null => items.get(code) ?? null;

/** Místnost 4 × 3 m v osách, stěny 200 mm. */
function room() {
  const ids = createSeededIdGenerator(7);
  const ctx = { ids, actor: 'user' as const };
  let p: Project = createProject({ name: 'D' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), ctx).state;
  const floorId = p.floorOrder[0]!;
  const c = [
    { x: 0, y: 0 },
    { x: 4000, y: 0 },
    { x: 4000, y: 3000 },
    { x: 0, y: 3000 },
  ];
  p = execute(p, addWalls({ floorId, points: c, closed: true, thicknessMm: 200 }), ctx).state;
  return { p, floorId, ctx };
}
const sym = (
  code: string,
  x: number,
  y: number,
  o: Partial<DrawingSymbol> = {},
): DrawingSymbol => ({
  code,
  at: { x, y },
  center: { x, y },
  rotationDeg: 0,
  heightMm: null,
  label: '',
  source: 'B',
  ...o,
});

function insert(symbols: DrawingSymbol[], from = room()) {
  const plan = planDrawingDevices(from.p, from.floorId, symbols, itemOf);
  const commands = drawingDeviceCommands(
    from.p,
    from.floorId,
    symbols,
    plan,
    itemOf,
    from.ctx,
    (s) => `blok ${s}`,
  );
  const p = commands.reduce((q, c) => execute(q, c, from.ctx).state, from.p);
  return { plan, p, states: plan.map((d) => d.state), devices: Object.values(p.devices), from };
}

describe('prvky podle značek z výkresu', () => {
  it('nástěnný prvek na líc stěny, kam míří kresba značky', () => {
    // osa horní stěny y = 0: vkládací bod na vnějším líci, značka uvnitř místnosti
    const { devices, p } = insert([
      sym('GEN-ZAS-1', 1000, -100, { center: { x: 1000, y: 200 } }),
      // v rohu rozhodne směr kresby: pravá stěna
      sym('GEN-ZAS-1', 3900, 150, { center: { x: 3700, y: 150 }, heightMm: 1200 }),
    ]);
    const pose = devices.map((d) => resolveDevice(p, d)!.pose);
    expect(pose.map((q) => [Math.round(q.x), Math.round(q.y)])).toEqual([
      [1000, 100],
      [3900, 150],
    ]);
    expect(devices[1]!.heightMm).toBe(1200);
    expect(devices[0]!.heightMm).toBe(
      itemOf('GEN-ZAS-1')!.defaultHeightMm ?? p.placementDefaults.heightsMm.socket,
    );
    expect(devices.every((d) => d.origin === 'auto' && d.review === 'pending')).toBe(true);
    expect(devices[0]!.reason).toBe('blok B');
  });

  it('strop do místnosti s příkonem; legenda, střed místnosti a neznámý kód se vynechají', () => {
    const light = { watts: 12, lumens: 1100, beamDeg: 120 };
    const { states, devices } = insert([
      sym('GEN-SV-LAMPA', 2000, 1500, { light }),
      sym('GEN-SV-LAMPA', 9000, 1500),
      sym('GEN-ZAS-1', 2000, 1500),
      sym('GEN-ZAS-1', 9000, 1500),
      sym('X', 100, 100),
    ]);
    expect(states).toEqual(['place', 'outside', 'noWall', 'outside', 'unsupported']);
    expect(devices[0]!.light).toEqual(light);
  });

  it('opakovaný import nic nezdvojí a existující prvky nezmění', () => {
    const symbols = [
      sym('GEN-ZAS-1', 1000, 100),
      sym('GEN-ZAS-1', 1000, 100),
      sym('GEN-ZAS-1', 1071, 100),
      sym('GEN-ZAS-1', 1000, 100, { heightMm: 1200 }),
      sym('GEN-SV-LAMPA', 2000, 1500),
    ];
    const one = insert(symbols);
    expect(one.states).toEqual(['place', 'repeated', 'place', 'place', 'place']);
    const two = insert(symbols, { ...one.from, p: one.p });
    expect(new Set(two.states)).toEqual(new Set(['exists']));
    expect(two.p).toBe(one.p);
  });

  it('rozvaděč dostane označení z výkresu, obsazené nahradí volným', () => {
    const { p } = insert([
      sym('GEN-RZV', 1000, 100, { label: 'RH1' }),
      sym('GEN-RZV', 2000, 100, { label: 'RH1' }),
      sym('GEN-RZV', 3000, 100),
    ]);
    expect(
      Object.values(p.panels)
        .map((x) => x.label)
        .sort(),
    ).toEqual(['R2', 'RH1', 'RP']);
  });
});
