import {
  CommandError,
  type Id,
  type Project,
  EARTH_CUT_GOALS,
  type EarthCutGoal,
  defineCommand,
  earthMaterialKey,
  isId,
} from '@ed/core';
import { type Draft } from 'immer';
import { z } from 'zod';
import { splitEarthwork, wallAlong } from './route-commands';
import { distance } from './vec2';

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
type D = Draft<Project>;

const materialOf = (d: D, edgeId: Id) => {
  const r = d.routes[d.routeEdges[edgeId]?.routeId ?? ('' as Id)];
  return r?.discipline === 'earthing' ? earthMaterialKey(r.material ?? '') : null;
};
const edgesAt = (d: D, nodeId: Id) =>
  Object.values(d.routeEdges).filter((e) => e.a === nodeId || e.b === nodeId);

/** Zruší spoje, které dřív umístil návrh; zamčené spoje a tvar vedení zůstanou. */
function dropAuto(d: D, material: string) {
  const joints = d.earthwork?.joints;
  if (!joints) return;
  for (const [nodeId, x] of Object.entries(joints) as [Id, (typeof joints)[string]][]) {
    if (!x.auto) continue;
    const at = edgesAt(d, nodeId);
    if (!at.some((e) => materialOf(d, e.id) === material)) continue;
    delete joints[nodeId];
    const [e, f] = at;
    // uzel vzniklý kvůli spoji zmizí, jen když na něj uživatel nic nenapojil
    if (x.auto !== 'node' || at.length !== 2 || e!.routeId !== f!.routeId) continue;
    if (e!.locked || f!.locked || d.routeNodes[nodeId]?.locked) continue;
    const [keep, gone] = e!.b === nodeId ? [e!, f!] : [f!, e!];
    const far = gone.a === nodeId ? gone.b : gone.a;
    if (keep.a === nodeId) keep.a = far;
    else keep.b = far;
    const [a, b] = [d.routeNodes[keep.a]!, d.routeNodes[keep.b]!];
    keep.wallId = wallAlong(d as Project, a.floorId, a, b);
    delete d.routeEdges[gone.id];
    delete d.routeNodes[nodeId];
    d.earthwork!.noJoint = d.earthwork!.noJoint.filter((k) => k !== gone.id);
    if (joints[far]?.over === gone.id) joints[far].over = keep.id;
  }
}

const place = z.union([
  /** Spoj ve stávajícím uzlu; over = úsek, jehož díl nese přesah. */
  z.strictObject({ nodeId: id, over: id.optional() }),
  /** Spoj na úseku ve vzdálenosti od jeho začátku a, měřeno po ose vodiče. */
  /** over = část úseku směrem k a nebo b, která nese přesah. */
  z.strictObject({
    edgeId: id,
    atMm: z.number().positive(),
    over: z.enum(['a', 'b']).optional(),
  }),
]);
const cutInput = z.strictObject({
  material: z.string().trim().min(1).max(120),
  joints: z.array(place).max(2000),
  goal: z.enum(EARTH_CUT_GOALS).optional(),
});
export type EarthCutPlace = z.infer<typeof place>;
export type ApplyEarthCut = {
  material: string;
  joints: EarthCutPlace[];
  goal?: EarthCutGoal | undefined;
};

/**
 * Umístí podélné spoje navržené dělením jedním krokem. Místa platí pro vedení po zrušení dřívějších
 * navržených spojů; spoje zamčené uživatelem se nemění. Prázdný seznam jen zruší minulý návrh.
 */
export const applyEarthCut = defineCommand<ApplyEarthCut>(
  'earthing.applyCut',
  (d, { material, joints, goal }, ctx) => {
    const key = earthMaterialKey(material);
    dropAuto(d, key);
    const work = (d.earthwork ??= {
      details: [],
      defaults: {},
      joints: {},
      stock: [],
      noJoint: [],
    });
    const stock = work.stock.find((x) => earthMaterialKey(x.material) === key);
    if (goal && stock) stock.goal = goal;
    // nejdřív uzly, pak úseky od konce, ať začátek drží původní ID
    const order = (x: EarthCutPlace) => ('atMm' in x ? x.atMm : Infinity);
    const list = [...joints].sort((x, y) => (order(x) === order(y) ? 0 : order(y) - order(x)));
    for (const x of list) {
      if ('nodeId' in x) {
        if (!edgesAt(d, x.nodeId).some((e) => materialOf(d, e.id) === key))
          throw new CommandError('Spoj neleží na vybraném vodiči.');
        const old = work.joints[x.nodeId];
        if (!old?.split)
          work.joints[x.nodeId] = {
            detailId: old?.detailId ?? null,
            split: true,
            auto: 'place',
            ...(x.over && { over: x.over }),
          };
        continue;
      }
      const e = d.routeEdges[x.edgeId];
      if (!e || materialOf(d, x.edgeId) !== key)
        throw new CommandError('Spoj neleží na vybraném vodiči.');
      if (e.locked || work.noJoint.includes(e.id))
        throw new CommandError('Na zamčeném nebo vyloučeném úseku spoj být nemůže.');
      const [a, b] = [d.routeNodes[e.a]!, d.routeNodes[e.b]!];
      const len = Math.hypot(distance(a, b), b.zMm - a.zMm);
      if (e.laying === 'riser' || a.floorId !== b.floorId || distance(a, b) < 1 || x.atMm >= len)
        throw new CommandError('Spoj musí ležet uvnitř vodorovného nebo šikmého úseku.');
      const t = x.atMm / len;
      const mid = ctx.ids.next();
      const auto = { origin: 'auto' as const, locked: false };
      d.routeNodes[mid] = {
        id: mid,
        floorId: a.floorId,
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        zMm: a.zMm + (b.zMm - a.zMm) * t,
        ...auto,
      };
      const rest = ctx.ids.next();
      d.routeEdges[rest] = {
        id: rest,
        origin: e.origin,
        locked: false,
        routeId: e.routeId,
        a: mid,
        b: e.b,
        laying: e.laying,
        wallId: e.wallId,
        maxCables: e.maxCables,
      };
      splitEarthwork(d, e.id, rest, e.b);
      e.b = mid;
      work.joints[mid] = {
        detailId: null,
        split: true,
        auto: 'node',
        over: x.over === 'a' ? e.id : rest,
      };
    }
  },
  cutInput,
);

/** Posune podélný spoj po rovném vodiči a zamkne ho; kladně směrem ke konci druhého úseku. */
export const moveEarthJoint = defineCommand<{ nodeId: Id; byMm: number }>(
  'earthing.moveJoint',
  (d, { nodeId, byMm }) => {
    const n = d.routeNodes[nodeId];
    const joint = d.earthwork?.joints[nodeId];
    const at = edgesAt(d, nodeId);
    if (!n || !joint?.split || at.length !== 2) throw new CommandError('Podélný spoj neexistuje.');
    if (n.locked || at.some((e) => e.locked)) throw new CommandError('Vedení je zamčené.');
    const [prev, next] = at[0]!.b === nodeId ? at : [at[1]!, at[0]!];
    const [a, b] = [prev!, next!].map((e) => d.routeNodes[e.a === nodeId ? e.b : e.a]!) as [
      typeof n,
      typeof n,
    ];
    const [u, v] = [a, b].map((o) => [o.x - n.x, o.y - n.y, o.zMm - n.zMm]) as [number[], number[]];
    const [lu, lv] = [Math.hypot(...u), Math.hypot(...v)];
    const cos = u.reduce((s, c, i) => s + c * v[i]!, 0) / (lu * lv);
    if (cos > -0.9999) throw new CommandError('Spoj v ohybu posunout nejde.');
    const [dir, len] = byMm > 0 ? [v, lv] : [u, lu];
    if (Math.abs(byMm) >= len - 1) throw new CommandError('Spoj by vyšel mimo rovný úsek.');
    const t = Math.abs(byMm) / len;
    n.x += dir[0]! * t;
    n.y += dir[1]! * t;
    n.zMm += dir[2]! * t;
    delete joint.auto;
  },
  z.strictObject({ nodeId: id, byMm: z.number() }),
);
