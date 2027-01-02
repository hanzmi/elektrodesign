import {
  type Command,
  type Project,
  addBlockWalls,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBarType,
  saveBars,
  saveBlockType,
} from '../../packages/core/src';
import { type RoutedCable, hiddenBranch, hiddenLines } from '../../packages/electrical/src';
import { addRoutePath } from '../../packages/geometry/src';
import { expect, test } from 'vitest';
import { buildHouseKg } from '../pipework/house-kg';
import { buildHouseRadon } from '../radon/house-radon';

const ids = createSeededIdGenerator(6);
const apply = (p: Project, c: Command) => execute(p, c, { ids, actor: 'user' }).state;

test('KG a radon jsou dvě vrstvy a větev jde po spojích, ne po blízkosti', () => {
  const kg = hiddenLines(buildHouseKg(), []);
  expect(new Set(kg.parts.filter((x) => x.kind === 'pipe').map((x) => x.layer))).toContain(
    'sewage',
  );
  const p = buildHouseRadon();
  const before = JSON.stringify(p);
  const all = hiddenLines(p, []).parts;
  const radon = all.filter((x) => x.layer === 'radon' && x.kind === 'pipe');
  const main = radon.find((x) => x.label.startsWith('Hlavní větev'))!;
  const branch = hiddenBranch(all, main.key);
  const names = new Set(
    all.filter((x) => branch.has(x.key)).map((x) => x.label.split(' ').slice(0, 2).join(' ')),
  );
  expect(names).toEqual(new Set(['Hlavní větev']));
  expect(branch.size).toBe(radon.filter((x) => x.label.startsWith('Hlavní větev')).length);
  expect(JSON.stringify(p)).toBe(before);
});

test('stejné X a Y v jiné výšce nevytvoří spoj, odhad se liší od nakreslené trasy', () => {
  let p = apply(createProject({ name: 'D' }, ids), addFloor({ name: '1' }));
  const floorId = p.floorOrder[0]!;
  const pipe = (zMm: number, discipline: 'waste' | 'water') =>
    (p = apply(
      p,
      addRoutePath({
        ...{ floorId, laying: 'floorConduit', zMm },
        points: [
          { x: 0, y: 0, zMm },
          { x: 2000, y: 0, zMm },
          { x: 2000, y: 3000, zMm },
        ],
        pipe: { discipline, diameterMm: 110 },
      }),
    ));
  pipe(-500, 'waste');
  pipe(-900, 'waste');
  const { parts } = hiddenLines(p, []);
  expect(parts).toHaveLength(4);
  const deep = parts.filter((x) => x.a[2] === -900);
  expect(hiddenBranch(parts, deep[0]!.key)).toEqual(new Set(deep.map((x) => x.key)));
  expect(parts.reduce((s, x) => s + x.lengthMm, 0)).toBe(10_000);
  expect(new Set(parts.map((x) => x.state))).toEqual(new Set(['planned']));

  const cable = {
    ...{ deviceId: ids.next(), kind: 'power', port: 0, toDeviceId: ids.next(), toPanel: false },
    ...{ lineId: null, cableType: 'CYKY-J 3×2,5', status: 'free', edgeIds: [], pathMm: 0 },
    ...{ stubMm: 0, reserveMm: 0, lengthMm: 3000, findings: ['lintelConflict'] },
    points: [
      { floorId, x: 0, y: 0, zMm: 300 },
      { floorId, x: 0, y: 0, zMm: 2300 },
    ],
  } as unknown as RoutedCable;
  expect(hiddenLines(p, [cable]).parts.at(-1)).toMatchObject({
    ...{ layer: 'cable', sourceId: cable.deviceId, state: 'estimate', conflict: true },
    ...{ lengthMm: 2000, quantity: 'cable' },
  });
});

test('kolize prutů vede na správné skupiny, řada bez kolize zůstává čistá', () => {
  let p = apply(createProject({ name: 'D' }, ids), addFloor({ name: '1' }));
  const run = (c: Command) => (p = apply(p, c));
  run(saveBarType({ name: 'B500B', diameterMm: 10, kgPerM: 0.617, lengthsMm: [6000] }));
  const cavity = { lengthMm: 180, widthMm: 150 };
  run(
    saveBlockType({
      ...{ name: 'T25', heightMm: 250, widthMm: 250 },
      pieces: [
        {
          ...{ kind: 'normal', code: '', lengthMm: 500, groovesL: null, fill: null },
          cavities: [
            { atMm: 40, ...cavity },
            { atMm: 280, ...cavity },
          ],
          ...{ perPallet: null, stock: 0 },
        },
      ],
      laying: { cuts: 'any', cutAtMm: [], minCutMm: null, kerfMm: 0, bondMm: 250 },
    }),
  );
  const own = { kind: 'own', floorId: p.floorOrder[0]!, baseMm: -800 } as const;
  run(
    addBlockWalls({
      ...{ typeId: p.foundation!.blockTypes[0]!.id, rows: 2 },
      places: [{ ...own, a: { x: 0, y: 0 }, b: { x: 2000, y: 0 } }],
    }),
  );
  for (const [mark, at] of [
    ['A', 98],
    ['B', 102],
    ['C', 1112],
  ] as const)
    run(
      saveBars({
        ...{ mark, typeId: p.foundation!.barTypes[0]!.id, verticalStartMm: -700 },
        targets: [{ kind: 'blocks', wallId: p.foundation!.blockWalls[0]!.id }],
        placing: { kind: 'across', perPosition: 1, rule: { kind: 'manual', atMm: [at] } },
        shape: {
          ...{ kind: 'straight', developedMm: 500, legsMm: [], ref: 'sum', radiusMm: null },
          ...{ bends: 0, hooksMm: 0 },
        },
      }),
    );
  const group = (mark: string) => p.foundation!.bars.find((x) => x.mark === mark)!.id;
  const hit = hiddenLines(p, []).parts.filter((x) => x.layer === 'rebar' && x.conflict);
  expect(new Set(hit.map((x) => x.sourceId))).toEqual(new Set([group('A'), group('B')]));
});
