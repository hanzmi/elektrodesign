import {
  type BarShape,
  type Command,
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
  saveEarthDetail,
  saveEarthStock,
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

/**
 * Syntetický dům A k přejímce základů (#298). Čísla slouží jen k ověření výpočtů, nejsou to statická
 * ani montážní doporučení.
 */
export const FEZN = 'FeZn 30 × 4';
export const CYA = 'CYA 25';
const rect = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
/** Obdélník os pasů 9,75 × 7,75 m; pas 500 mm, tvárnice 250 mm. */
export const AXIS = rect(0, 0, 9750, 7750);
const straight: BarShape = {
  kind: 'straight',
  developedMm: null,
  legsMm: [900],
  ref: 'sum',
  radiusMm: null,
  bends: 0,
  hooksMm: 0,
};

/** Kroky jako příkazy; stejné jdou poslat i přes MCP. `project` vrací stav po předchozím kroku. */
export function* houseA(project: () => Project): Generator<Command> {
  const f = () => project().foundation!;
  yield addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 });
  const floorId = project().floorOrder[0]!;
  yield saveFoundationStrip({
    name: 'Obvodový pas',
    widthMm: 500,
    heightMm: 500,
    topMm: -650,
    concrete: 'C20/25',
    stage: 1,
    axes: AXIS.map((a, i) => ({ floorId, a, b: AXIS[(i + 1) % 4]! })),
  });
  yield saveBlockType({
    name: 'Tvárnice 25',
    heightMm: 250,
    widthMm: 250,
    pieces: [
      {
        ...{ kind: 'normal', code: '', lengthMm: 500, cavities: null, groovesL: null },
        ...{ fill: 15, perPallet: 60, stock: 0 },
      },
    ],
    fill: { method: 'lPerPiece', perM2: null, cuts: [], byLength: false, note: 'Zkušební údaj' },
    laying: { cuts: 'marked', cutAtMm: [250], minCutMm: null, kerfMm: 0, bondMm: 250 },
  });
  const strip = f().strips[0]!;
  yield addBlockWalls({
    typeId: f().blockTypes[0]!.id,
    rows: 2,
    concrete: 'C16/20',
    stage: 2,
    places: strip.segments.map((s) => ({ kind: 'strip', stripId: strip.id, runId: s.id })),
  });
  yield setFoundation({
    outline: { kind: 'own', polygons: [rect(-125, -125, 10_000, 8000)] },
    slab: { thicknessMm: 150, overhangMm: 0, concrete: 'C25/30', mesh: '', meshLayers: 1 },
    layers: [{ name: 'Štěrk 16/32', thicknessMm: 200, overhangMm: -250 }],
  });
  yield saveBarType({
    name: 'B500B',
    diameterMm: 12,
    kgPerM: 0.888,
    lengthsMm: [6000],
    lapMm: 600,
  });
  const steel = f().barTypes[0]!.id;
  const targets = [{ kind: 'strip' as const, stripId: strip.id, runId: null }];
  yield saveBars({
    mark: '1',
    name: 'Podélné',
    typeId: steel,
    targets,
    stage: 1,
    coverMm: 50,
    placing: {
      kind: 'along',
      levels: [
        { fromBottomMm: 60, count: 2 },
        { fromBottomMm: 440, count: 2 },
      ],
      rows: [],
      ...{ startAddMm: 0, endAddMm: 0, lapZones: null, staggerMm: null },
    },
  });
  yield saveBars({
    mark: '2',
    name: 'Startovací',
    typeId: steel,
    targets,
    stage: 1,
    shape: straight,
    placing: {
      kind: 'across',
      perPosition: 1,
      rule: { kind: 'spacing', firstMm: 125, lastMm: 125, spacingMm: 500 },
    },
  });
  yield saveMeshSheet({
    ...{ name: 'KARI 150/150/6', lengthMm: 3000, widthMm: 2000, pitchLMm: 150, pitchWMm: 150 },
    ...{ kgPerPiece: 18.2, source: 'Zkušební údaj' },
  });
  yield saveMeshLayer({
    name: 'Zkušební pole',
    sheetId: f().sheets[0]!.id,
    position: 'bottom',
    edgeCoverMm: 0,
    extent: rect(0, 0, 5700, 3700),
    overlap: { unit: 'mesh', rule: 'edges', l: 2, w: 2 },
  });
  const layer = f().meshes[0]!.id;
  yield saveMeshLayer({ id: layer, pieces: proposeLayer(project(), layer).variants[0]!.pieces });
  yield addRoutePath({
    floorId,
    points: AXIS,
    laying: 'floorConduit',
    zMm: -1000,
    closed: true,
    pipe: { discipline: 'earthing', medium: 'electrode', material: FEZN },
  });
  yield saveEarthDetail({
    name: 'Podélný spoj',
    kinds: ['splice'],
    lapMm: 200,
    clamp: { name: 'SR 02', code: '', count: 2, packSize: null },
    protection: { kind: 'none' },
    materials: [FEZN, CYA],
    environments: ['soil', 'concrete', 'air'],
    asDefault: true,
  });
  yield saveEarthDetail({
    name: 'Napojení vývodu',
    kinds: ['tee', 'transition'],
    clamp: { name: 'SR 03', code: '', count: 1, packSize: null },
    protection: { kind: 'none' },
    materials: [FEZN, CYA],
    environments: ['soil', 'concrete', 'air'],
    asDefault: true,
  });
  yield saveEarthStock({
    material: FEZN,
    items: [{ name: 'Role 15 m', kind: 'pack', mm: 15_000, count: null, priceCzk: null, on: true }],
  });
  yield saveEarthStock({
    material: CYA,
    items: [{ name: 'Na míru', kind: 'metre', mm: 50_000, count: null, priceCzk: null, on: true }],
  });
}
/** Dělení zemniče a dva vývody; zvlášť, protože vývody přidají odbočky. */
export function* houseAEarth(project: () => Project): Generator<Command> {
  const v = proposeEarthCut(project(), FEZN).variants[0]!;
  yield applyEarthCut({ material: FEZN, joints: v.joints, goal: v.goals[0] });
}
export function* houseALeads(project: () => Project): Generator<Command> {
  const edgeAt = (y: number) =>
    Object.values(project().routeEdges).find((e) => {
      const [a, b] = [project().routeNodes[e.a]!, project().routeNodes[e.b]!];
      return a.y === y && b.y === y && Math.min(a.x, b.x) < 5000 && Math.max(a.x, b.x) > 5000;
    })!.id;
  const lead = { x: 5000, endZMm: 500, purpose: 'spare' as const };
  yield addEarthLead({
    ...lead,
    ...{ name: 'Holý', edgeId: edgeAt(0), y: 0 },
    parts: [{ material: FEZN, finish: 'bare', toZMm: null }],
  });
  yield addEarthLead({
    ...lead,
    ...{ name: 'Izolovaný', edgeId: edgeAt(7750), y: 7750 },
    parts: [{ material: CYA, finish: 'insulated', toZMm: null }],
  });
}

export function buildHouseA(leads = true): Project {
  const ids = createSeededIdGenerator(298);
  let p = createProject({ name: 'Dům A' }, ids);
  for (const steps of [houseA, houseAEarth, ...(leads ? [houseALeads] : [])])
    for (const c of steps(() => p)) p = execute(p, c, { ids, actor: 'user' }).state;
  return p;
}
