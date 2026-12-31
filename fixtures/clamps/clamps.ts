import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveEarthDetail,
  setEarthJoint,
  setFoundation,
} from '../../packages/core/src/index';
import { addEarthLead, addRoutePath } from '../../packages/geometry/src/index';
import { earthingNetwork } from '../../packages/services/src/index';

/** Zkušební vodiče a svorka; rozměry jsou jen pro ověření geometrie, bez normativní platnosti. */
export const STRIP = 'FeZn 30 × 4';
export const WIRE = 'FeZn ⌀10';

/** Rovný zemnič 6 m s jedním podélným spojem ve 2 m a jedním vývodem ve 4 m. */
export function* clampHouse(project: () => Project): Generator<Command> {
  yield addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 });
  const floorId = project().floorOrder[0]!;
  yield setFoundation({ groundMm: 0 });
  yield addRoutePath({
    floorId,
    points: [
      { x: 0, y: 0 },
      { x: 2000, y: 0 },
      { x: 6000, y: 0 },
    ],
    laying: 'floorConduit',
    zMm: -800,
    pipe: { discipline: 'earthing', medium: 'electrode', material: STRIP },
  });
  yield saveEarthDetail({
    name: 'Dvojitý spoj',
    kinds: ['splice', 'tee'],
    lapMm: 200,
    axesMm: [50, 150],
    clamp: {
      name: 'Zkušební svorka',
      code: 'ZK 1',
      count: 2,
      packSize: 10,
      lengthMm: 40,
      screws: 2,
    },
    protection: {
      kind: 'product',
      name: 'Páska',
      unit: 'm',
      perJoint: null,
      packSize: null,
      perM: 5,
      overMm: 50,
    },
    materials: [STRIP, WIRE],
    environments: ['soil'],
    source: 'Zkušební údaj',
    asDefault: true,
  });
  yield setEarthJoint({ nodeId: nodeAt(project(), 2000), split: true });
  const edge = earthingNetwork(project()).edges.find((e) => e.lengthM > 3)!;
  yield addEarthLead({
    ...{ edgeId: edge.id, x: 4000, y: 0, endZMm: 500, purpose: 'spare' as const },
    parts: [{ material: STRIP, finish: 'bare', toZMm: null }],
  });
}
export const nodeAt = (p: Project, x: number): Id =>
  Object.values(p.routeNodes).find((n) => n.x === x && n.y === 0 && n.zMm === -800)!.id;

export function buildClampHouse(): {
  p: Project;
  run: (c: Command) => Project;
  get: () => Project;
} {
  const ids = createSeededIdGenerator(304);
  let p = createProject({ name: 'Zkušební spoje' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  for (const c of clampHouse(() => p)) run(c);
  return { p, run, get: () => p };
}
