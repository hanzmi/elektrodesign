import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createSeededIdGenerator,
  execute,
  saveFoundationStrip,
  savePipeProduct,
  savePipeProfile,
  saveRadon,
  saveRadonField,
} from '../../packages/core/src/index';
import {
  addPipeParts,
  markPipeEnd,
  pipeAssemblies,
  radonRegions,
  savePipeRun,
} from '../../packages/geometry/src/index';
import { buildHouseA } from '../foundation/house-a';

/**
 * Odvětrání podloží pod domem A se středním pasem. Rozměry dílů i podklady jsou smyšlené, slouží
 * jen k ověření výpočtů a nejsou návrhem protiradonové ochrany.
 */
export const RADON_Z = -250;
export function* houseRadon(project: () => Project): Generator<Command> {
  const floorId = project().floorOrder[0]!;
  const work = () => project().pipework!;
  const product = (name: string) => work().products.find((x) => x.name === name)!.id;
  const source = 'Smyšlený údaj pro zkoušku';
  yield addFloor({ name: 'Podkroví', elevationMm: 3000, clearHeightMm: 2600 });
  yield saveFoundationStrip({
    ...{ name: 'Střední pas', widthMm: 400, heightMm: 1000, topMm: null, concrete: 'C20/25' },
    ...{ stage: 1, axes: [{ floorId, a: { x: 5000, y: 0 }, b: { x: 5000, y: 7750 } }] },
  });
  yield savePipeProfile({
    ...{ name: 'Zkušební R100', dn: '100', odMm: 100, wallMm: 3, socketOdMm: 120 },
    ...{ depthMm: 50, gapMm: 0, source },
  });
  const profileId = work().profiles.find((x) => x.name === 'Zkušební R100')!.id;
  const spigot = (cut = false) => ({ joint: 'spigot' as const, profileId, cut });
  const socket = { joint: 'socket' as const, profileId };
  const common = { uses: ['radon' as const], seal: 'included' as const, source };
  for (const [name, family, lengthMm] of [
    ['Děrovaná 4000', 'drain', 4000],
    ['Děrovaná 6000', 'drain', 6000],
    ['Plná 3000', 'pipe', 3000],
    ['Plná 7000', 'pipe', 7000],
  ] as const)
    yield savePipeProduct({
      ...{ ...common, name, family },
      dims: { lengthMm, lengthKind: 'total' },
      ends: [spigot(true), socket],
    });
  yield savePipeProduct({
    ...{ ...common, name: 'Odbočka 90°', family: 'branch' },
    dims: { angleDeg: 90, z0Mm: 100, z1Mm: 100, z2Mm: 100 },
    ends: [spigot(), socket, socket],
  });
  yield savePipeProduct({
    ...{ ...common, name: 'Koleno 90°', family: 'elbow' },
    dims: { angleDeg: 90, z0Mm: 100, z1Mm: 60 },
    ends: [spigot(), socket],
  });
  yield savePipeProduct({
    ...{ ...common, name: 'Ventilátor', family: 'fan' },
    dims: { lengthMm: 300 },
    ends: [spigot(), socket],
  });
  yield savePipeProduct({
    ...{ ...common, name: 'Vyústění', family: 'outlet' },
    dims: { lengthMm: 200 },
    ends: [spigot()],
  });
  yield savePipeRun({
    ...{ name: 'Hlavní větev', use: 'radon', from: 'inlet', floorId },
    start: { x: 500, y: 1000, zMm: RADON_Z, azimuthDeg: 0, risePct: 0, vertical: null },
    startEnd: { joint: 'socket', profileId },
  });
  const main = radonRun(project(), 'Hlavní větev');
  yield addPipeParts({
    runId: main,
    on: null,
    parts: [
      { productId: product('Děrovaná 4000') },
      { productId: product('Plná 3000') },
      { productId: product('Odbočka 90°'), side: 'right' },
      { productId: product('Koleno 90°'), side: 'up' },
      { productId: product('Plná 7000') },
      { productId: product('Vyústění') },
    ],
  });
  const tee = pipeAssemblies(project()).find((a) => a.run.id === main)!.parts[2]!;
  yield markPipeEnd({ partId: tee.part.id, end: 2, state: 'inlet' });
  const [x, y] = tee.ends[2]!.at;
  yield savePipeRun({
    ...{ name: 'Druhé pole', use: 'radon', from: 'outlet', floorId },
    start: { x, y, zMm: RADON_Z, azimuthDeg: 90, risePct: 0, vertical: null },
    startEnd: { joint: 'socket', profileId },
    startTarget: { kind: 'end', partId: tee.part.id, end: 2 },
  });
  const second = radonRun(project(), 'Druhé pole');
  yield addPipeParts({
    runId: second,
    on: null,
    parts: [{ productId: product('Děrovaná 6000') }],
  });
  yield markPipeEnd({
    partId: work().runs.find((r) => r.id === second)!.parts[0]!.id,
    end: 1,
    state: 'closed',
  });
  yield saveRadon({
    mode: 'passive',
    layer: 'Štěrk 16/32',
    survey: { date: '2026-05-04', author: 'Zkušební zpracovatel', source },
    design: 'Zkušební projekt',
  });
  for (const [i, r] of radonRegions(project()).regions.entries())
    yield saveRadonField({ name: `Pole ${i + 1}`, at: r.at });
}

export function buildHouseRadon(): Project {
  const ids = createSeededIdGenerator(302);
  let p = buildHouseA(false);
  for (const c of houseRadon(() => p)) p = execute(p, c, { ids, actor: 'user' }).state;
  return p;
}
export const radonRun = (p: Project, name: string): Id =>
  p.pipework!.runs.find((r) => r.name === name)!.id;
