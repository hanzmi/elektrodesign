import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveFoundationStrip,
  setFoundation,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { addWalls, setFloorPlacement } from './commands';
import { foundationTakeoff } from './foundation';
import { foundationLevels, foundationPlan, levelShapes, unalignedFloors } from './foundation-plan';
import { addRoutePath } from './route-commands';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const floor = (name: string, elevationMm: number): Id => {
  run(addFloor({ name, elevationMm, clearHeightMm: 2600 }));
  return p.floorOrder.find((id) => p.floors[id]!.name === name)!;
};
const house = (floorId: Id, x = 0) =>
  run(
    addWalls({
      floorId,
      points: [
        { x, y: 0 },
        { x: x + 10_000, y: 0 },
        { x: x + 10_000, y: 8000 },
        { x, y: 8000 },
      ],
      closed: true,
      type: 'exterior',
      thicknessMm: 300,
      heightMm: 2600,
    } as Parameters<typeof addWalls>[0]),
  );
beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
});

describe('úrovně řezu domem (#294)', () => {
  it('bez podlaží a bez základů nic nepřidá', () => {
    expect(foundationLevels(p)).toEqual([]);
    floor('1. NP', 0);
    const before = p;
    expect(
      foundationLevels(p)
        .map((l) => l.id)
        .slice(1),
    ).toEqual(['slab', 'layers', 'services', 'strips']);
    expect(
      foundationLevels(p)
        .slice(1)
        .every((l) => l.elevationMm === null),
    ).toBe(true);
    expect(p).toBe(before);
  });
  it('12 podlaží a suterén se řadí podle výšky, základy patří suterénu', () => {
    for (let i = 0; i < 11; i++) floor(`${i + 1}. NP`, i * 3000);
    const cellar = floor('Suterén', -2800);
    house(cellar);
    const levels = foundationLevels(p);
    expect(levels.filter((l) => l.kind === 'floor')).toHaveLength(12);
    expect(levels[0]!.name).toBe('11. NP');
    expect(levels[11]!.name).toBe('Suterén');
    expect(new Set(levels.slice(12).map((l) => l.floorId))).toEqual(new Set([cellar]));
  });
  it('přístavba založená jinak než suterén má pasy ve vlastní výšce', () => {
    const cellar = floor('Suterén', -2800);
    const ground = floor('1. NP', 0);
    const strip = (floorId: Id, x: number, topMm: number) =>
      saveFoundationStrip({
        ...{ name: 'Pas ' + topMm, widthMm: 600, heightMm: 800, topMm },
        axes: [{ floorId, a: { x, y: 0 }, b: { x, y: 5000 } }],
      });
    run(strip(cellar, 0, -3000));
    run(strip(ground, 15_000, -200));
    const t = foundationTakeoff(p);
    expect(t.pieces.map((x) => [x.floorId, x.z1])).toEqual([
      [cellar, -3000],
      [ground, -200],
    ]);
    expect(foundationLevels(p).at(-1)).toMatchObject({ kind: 'strips', elevationMm: -200 });
    expect(levelShapes(foundationPlan(p), 'strips').filter((x) => x.kind === 'strip')).toHaveLength(
      2,
    );
  });
});

describe('zarovnání podlaží a vrstvy pro obrázek (#295)', () => {
  it('podlaží nakreslená vedle sebe nejsou zarovnaná, dokud je uživatel neumístí', () => {
    const ground = floor('1. NP', 0);
    const upper = floor('2. NP', 3000);
    house(ground);
    house(upper, 30_000);
    expect(unalignedFloors(p, foundationPlan(p))).toEqual([upper]);
    run(setFloorPlacement({ floorId: upper, offsetMm: { x: -30_000, y: 0 }, rotationDeg: 0 }));
    expect(unalignedFloors(p, foundationPlan(p))).toEqual([]);
  });
  it('podlaží nad sebou jsou v pořádku i bez umístění', () => {
    const [ground, upper] = [floor('1. NP', 0), floor('2. NP', 3000)];
    house(ground);
    house(upper);
    expect(unalignedFloors(p, foundationPlan(p))).toEqual([]);
  });
  it('úroveň ukáže jen své prvky', () => {
    const ground = floor('1. NP', 0);
    house(ground);
    run(
      setFoundation({
        slab: { thicknessMm: 150, overhangMm: 0, concrete: 'C', mesh: '', meshLayers: 1 },
      }),
    );
    const wire = (discipline: 'waste' | 'earthing') =>
      run(
        addRoutePath({
          ...{ floorId: ground, laying: 'floorConduit', zMm: -500 },
          points: [
            { x: 1000, y: 1000 },
            { x: 5000, y: 1000 },
          ],
          pipe:
            discipline === 'waste'
              ? { discipline, diameterMm: 110 }
              : { discipline, medium: 'electrode', material: 'FeZn 30 × 4' },
        }),
      );
    wire('waste');
    wire('earthing');
    const plan = foundationPlan(p);
    const kinds = (id: string) => [...new Set(levelShapes(plan, id).map((x) => x.kind))];
    expect(kinds(ground)).toEqual(['wall']);
    expect(kinds('slab')).toEqual(['slab']);
    expect(kinds('services')).toEqual(['route']);
    expect(kinds('strips')).toEqual(['earthing']);
    expect(kinds('nic')).toEqual([]);
  });
});
