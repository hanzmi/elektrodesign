import {
  type Command,
  type Id,
  type Project,
  createSeededIdGenerator,
  execute,
  savePipeProduct,
  savePipeProfile,
  savePipeRules,
  setMaterialPrice,
} from '../../packages/core/src/index';
import { pipePartKey } from '../../packages/electrical/src/index';
import {
  addPipeParts,
  addRoutePath,
  insertPipePart,
  markPipeEnd,
  pipeAssemblies,
  proposePipeFill,
  savePipePassage,
  savePipeRun,
} from '../../packages/geometry/src/index';
import { buildHouseA } from '../foundation/house-a';

/**
 * Ležatá kanalizace pod domem A. Rozměry dílů jsou smyšlené, slouží jen k ověření výpočtů a
 * neodpovídají žádnému výrobku.
 */
const END = { x: 3000, y: 6000, zMm: -740 };
export function* houseKg(project: () => Project): Generator<Command> {
  const floorId = project().floorOrder[0]!;
  const work = () => project().pipework!;
  const profile = (name: string) => work().profiles.find((x) => x.name === name)!.id;
  const product = (name: string) => work().products.find((x) => x.name === name)!.id;
  const source = 'Smyšlený údaj pro zkoušku';
  yield savePipeProfile({
    ...{ name: 'Zkušební 160', dn: '160', odMm: 160, wallMm: 4, socketOdMm: 185 },
    ...{ depthMm: 90, gapMm: 10, source },
  });
  yield savePipeProfile({
    ...{ name: 'Zkušební 110', dn: '110', odMm: 110, wallMm: 3, socketOdMm: 130 },
    ...{ depthMm: 70, gapMm: 10, source },
  });
  const [big, small] = [profile('Zkušební 160'), profile('Zkušební 110')];
  const spigot = (profileId: Id, cut = false) => ({ joint: 'spigot' as const, profileId, cut });
  const socket = (profileId: Id) => ({ joint: 'socket' as const, profileId });
  for (const [dn, id] of [
    ['160', big],
    ['110', small],
  ] as const)
    for (const lengthMm of [3000, 1000, 500])
      yield savePipeProduct({
        ...{ name: `Trubka ${dn} × ${lengthMm}`, family: 'pipe', material: 'zkušební', source },
        ...{ seal: dn === '160' ? 'separate' : 'included' },
        dims: { lengthMm, lengthKind: 'total' },
        ends: [spigot(id, true), socket(id)],
      });
  yield savePipeProduct({
    ...{ name: 'Odbočka 160/110 45°', family: 'branch', seal: 'included', source },
    dims: { angleDeg: 45, z0Mm: 130, z1Mm: 220, z2Mm: 230 },
    ends: [spigot(big), socket(big), socket(small)],
  });
  yield savePipeProduct({
    ...{ name: 'Přechod 160/110', family: 'reducer', seal: 'included', source },
    dims: { lengthMm: 180, offsetMm: 0 },
    ends: [spigot(big), socket(small)],
  });
  for (const angleDeg of [45, 90])
    yield savePipeProduct({
      ...{ name: `Koleno 110 ${angleDeg}°`, family: 'elbow', seal: 'included', source },
      ...{ packSize: angleDeg === 45 ? 4 : null },
      dims: { angleDeg, z0Mm: 90, z1Mm: 40 },
      ends: [spigot(small), socket(small)],
    });
  yield savePipeRules({ kerfMm: 5, minPieceMm: 100, minRestMm: 300 });
  // hrubý návrh osou, který sestava nahradí
  yield addRoutePath({
    ...{ floorId, laying: 'floorConduit', zMm: -900 },
    points: [
      { x: 3000, y: -2000 },
      { x: 3000, y: 6000 },
    ],
    pipe: { discipline: 'waste', medium: null, diameterMm: 160 },
  });
  const route = Object.values(project().routes).find((r) => r.discipline === 'waste')!;
  yield savePipeRun({
    name: 'Hlavní svod',
    floorId,
    start: { x: 3000, y: -2000, zMm: -900, azimuthDeg: 90, risePct: 2, vertical: null },
    from: 'outlet',
    startTarget: { kind: 'place', floorId, x: 3000, y: -2000, zMm: -900 },
    startEnd: { joint: 'socket', profileId: big },
    minSlopePct: 1.5,
    replaces: Object.values(project().routeEdges)
      .filter((e) => e.routeId === route.id)
      .map((e) => e.id),
  });
  const runId = work().runs[0]!.id;
  const last = () =>
    pipeAssemblies(project())
      .find((a) => a.run.id === runId)!
      .ends.at(-1)!;
  yield addPipeParts({
    runId,
    on: null,
    parts: [
      { productId: product('Trubka 160 × 3000') },
      { productId: product('Trubka 160 × 3000') },
      { productId: product('Přechod 160/110') },
    ],
  });
  const target = { kind: 'place' as const, floorId, ...END };
  const fill = proposePipeFill(project(), { runId, on: last(), target });
  yield addPipeParts({ runId, on: last(), parts: fill.plans[0]!.parts });
  yield addPipeParts({
    runId,
    on: last(),
    parts: [{ productId: product('Koleno 110 90°'), side: 'up' }],
  });
  yield markPipeEnd({ ...last(), state: 'inlet' });
  // boční větev uprostřed druhé trubky
  const second = work().runs[0]!.parts[1]!.id;
  yield insertPipePart({
    ...{ partId: second, productId: product('Odbočka 160/110 45°'), atMm: 1500 },
    ...{ side: 'left', risePct: 2, rest: 'new' },
  });
  const branch = work().runs[0]!.parts.find(
    (x) => x.productId === product('Odbočka 160/110 45°'),
  )!.id;
  yield addPipeParts({
    runId,
    on: { partId: branch, end: 2 },
    parts: [{ productId: product('Trubka 110 × 1000') }],
  });
  const side = work().runs[0]!.parts.at(-1)!.id;
  yield markPipeEnd({ partId: side, end: 1, state: 'reserve' });
  yield savePipePassage({
    partId: work().runs[0]!.parts[0]!.id,
    kind: 'strip',
    stripId: project().foundation!.strips[0]!.id,
    solution: 'Zkušební pouzdro podle detailu D1',
  });
  yield setMaterialPrice({ key: pipePartKey(product('Trubka 160 × 3000')), price: 900 });
}

export function buildHouseKg(): Project {
  const ids = createSeededIdGenerator(299);
  let p = buildHouseA(false);
  for (const c of houseKg(() => p)) p = execute(p, c, { ids, actor: 'user' }).state;
  return p;
}
