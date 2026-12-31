import {
  type Command,
  type Id,
  type Point,
  type Project,
  addBlockWalls,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBarType,
  saveBars,
  saveBlockType,
  saveBlockWalls,
  saveEarthDetail,
  saveEarthStock,
  saveFoundationFeature,
  saveFoundationSegment,
  saveFoundationStrip,
  saveMeshLayer,
  saveMeshSheet,
  setFoundation,
} from '../../packages/core/src/index';
import { proposeEarthCut } from '../../packages/electrical/src/index';
import {
  addEarthLead,
  addRoutePath,
  applyEarthCut,
  proposeLayer,
} from '../../packages/geometry/src/index';
import { FEZN } from './house-a';

/**
 * Syntetický dům B k přejímce základů (#298): šikmý roh, vnitřní pas napojený do T, garáž s jiným
 * dnem, dvě etapy, otvor, dvě vrstvy sítě se zbytky, vývod přes desku a uzamčený spoj. Čísla slouží
 * jen k ověření výpočtů.
 */
const P = (x: number, y: number): Point => ({ x, y });
/** Osy: hlavní část po obvodu, šikmina mezi 12 000 × 6 000 a 9 000 × 9 000. */
export const MAIN = [P(0, 0), P(12_000, 0), P(12_000, 6000), P(9000, 9000), P(0, 9000)];
export const GARAGE = [P(12_000, 0), P(18_000, 0), P(18_000, 5000), P(12_000, 5000)];
export const SLAB = [
  P(-150, -150),
  P(18_150, -150),
  P(18_150, 5150),
  P(12_150, 5150),
  P(12_150, 6062),
  P(9062, 9150),
  P(-150, 9150),
];
const loop = (floorId: Id, list: readonly Point[], closed = true) =>
  list
    .map((a, i) => ({ floorId, a, b: list[(i + 1) % list.length]! }))
    .slice(0, closed ? undefined : -1);
const rect = (x: number, y: number, w: number, h: number): Point[] => [
  P(x, y),
  P(x + w, y),
  P(x + w, y + h),
  P(x, y + h),
];

export function* houseB(project: () => Project): Generator<Command> {
  const f = () => project().foundation!;
  yield addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2700 });
  const floorId = project().floorOrder[0]!;
  const strip = { concrete: 'C20/25', topMm: -400 };
  yield saveFoundationStrip({
    ...strip,
    ...{ name: 'Dům', widthMm: 600, heightMm: 800, stage: 1 },
    axes: loop(floorId, MAIN),
  });
  yield saveFoundationStrip({
    ...strip,
    ...{ name: 'Střední', widthMm: 400, heightMm: 800, stage: 1 },
    axes: [{ floorId, a: P(5000, 0), b: P(5000, 9000) }],
  });
  yield saveFoundationStrip({
    ...strip,
    ...{ name: 'Garáž', widthMm: 600, heightMm: 600, stage: 2 },
    axes: loop(floorId, GARAGE, false),
  });
  // schod: zadní stěna garáže je o 200 mm hlouběji
  const garage = f().strips[2]!;
  yield saveFoundationSegment({ stripId: garage.id, id: garage.segments[2]!.id, heightMm: 800 });
  yield saveBlockType({
    ...{ name: 'Tvárnice 30', heightMm: 250, widthMm: 300 },
    pieces: [
      {
        ...{ kind: 'normal', code: 'T30', lengthMm: 500, cavities: null, groovesL: null },
        ...{ fill: 20, perPallet: 50, stock: 10 },
      },
    ],
    fill: { method: 'lPerPiece', perM2: null, cuts: [], byLength: true, note: 'Zkušební údaj' },
    laying: { cuts: 'any', cutAtMm: [], minCutMm: 100, kerfMm: 5, bondMm: 100 },
  });
  const places = f().strips.flatMap((s) =>
    s.segments.map((x) => ({ kind: 'strip' as const, stripId: s.id, runId: x.id })),
  );
  yield addBlockWalls({
    ...{ typeId: f().blockTypes[0]!.id, rows: 1, concrete: 'C16/20', stage: 1 },
    places,
  });
  const inGarage = f()
    .blockWalls.filter((w) => w.place.kind === 'strip' && w.place.stripId === garage.id)
    .map((w) => w.id);
  yield saveBlockWalls({ ids: inGarage, stage: 2 });
  yield setFoundation({
    outline: { kind: 'own', polygons: [SLAB] },
    slab: { thicknessMm: 150, overhangMm: 0, concrete: 'C25/30', mesh: '', meshLayers: 2 },
    layers: [
      { name: 'Štěrk 16/32', thicknessMm: 150, overhangMm: -300 },
      { name: 'Podsyp 0/4', thicknessMm: 50, overhangMm: -300 },
    ],
  });
  yield saveFoundationFeature({
    ...{ kind: 'opening', name: 'Prostup', cutsLayers: true, cutsMesh: true },
    shape: { kind: 'rect', x: 3000, y: 4000, widthMm: 600, lengthMm: 400, rotationDeg: 0 },
  });
  yield saveBarType({
    ...{ name: 'B500B', diameterMm: 12, kgPerM: 0.888, lengthsMm: [6000], lapMm: 600 },
  });
  yield saveBars({
    ...{ mark: '1', name: 'Podélné', typeId: f().barTypes[0]!.id, stage: 1, coverMm: 50 },
    targets: [{ kind: 'strip', stripId: f().strips[0]!.id, runId: null }],
    placing: {
      kind: 'along',
      levels: [
        { fromBottomMm: 60, count: 3 },
        { fromBottomMm: 740, count: 3 },
      ],
      rows: [],
      ...{ startAddMm: 0, endAddMm: 0, lapZones: null, staggerMm: null },
    },
  });
  yield saveMeshSheet({
    ...{ name: 'KARI 150/150/8', lengthMm: 3000, widthMm: 2000, pitchLMm: 150, pitchWMm: 150 },
    ...{ kgPerPiece: 32.4, source: 'Zkušební údaj' },
    stock: [{ lengthMm: 1500, widthMm: 2000, count: 3 }],
  });
  const sheetId = f().sheets[0]!.id;
  const mesh = {
    ...{ sheetId, edgeCoverMm: 50 },
    overlap: { unit: 'mesh' as const, rule: 'edges' as const, l: 2, w: 2 },
  };
  yield saveMeshLayer({ ...mesh, name: 'Dolní', position: 'bottom' });
  yield saveMeshLayer({
    ...mesh,
    ...{ name: 'Garáž nahoře', position: 'top', angleDeg: 90 },
    extent: rect(12_200, 0, 5800, 5000),
  });
  for (const { id } of f().meshes)
    yield saveMeshLayer({ id, pieces: proposeLayer(project(), id).variants[0]!.pieces });
  yield addRoutePath({
    ...{ floorId, points: MAIN, laying: 'floorConduit', zMm: -1100, closed: true },
    pipe: { discipline: 'earthing', medium: 'electrode', material: FEZN },
  });
  const detail = {
    protection: { kind: 'none' as const },
    materials: [FEZN],
    environments: ['soil' as const, 'concrete' as const, 'air' as const],
    asDefault: true,
  };
  yield saveEarthDetail({
    ...detail,
    ...{ name: 'Podélný spoj', kinds: ['splice'], lapMm: 200 },
    clamp: { name: 'SR 02', code: '', count: 2, packSize: null },
  });
  yield saveEarthDetail({
    ...detail,
    ...{ name: 'Napojení vývodu', kinds: ['tee'] },
    clamp: { name: 'SR 03', code: '', count: 1, packSize: null },
  });
  yield saveEarthStock({
    material: FEZN,
    items: [{ name: 'Role 20 m', kind: 'pack', mm: 20_000, count: null, priceCzk: null, on: true }],
  });
  const edge = Object.values(project().routeEdges).find((e) => {
    const [a, b] = [project().routeNodes[e.a]!, project().routeNodes[e.b]!];
    return a.y === 0 && b.y === 0;
  })!.id;
  // vývod vede deskou ven nad podlahu
  yield addEarthLead({
    ...{ name: 'Hlavní přípojnice', edgeId: edge, x: 3000, y: 0, endZMm: 300, purpose: 'spare' },
    parts: [{ material: FEZN, finish: 'bare', toZMm: null }],
  });
  const v = proposeEarthCut(project(), FEZN).variants[0]!;
  yield applyEarthCut({ material: FEZN, joints: v.joints, goal: v.goals[0] });
}

export function buildHouseB(): Project {
  const ids = createSeededIdGenerator(2980);
  let p = createProject({ name: 'Dům B' }, ids);
  for (const c of houseB(() => p)) p = execute(p, c, { ids, actor: 'user' }).state;
  return p;
}
