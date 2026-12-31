import {
  CommandError,
  type CommandContext,
  EARTH_FINISHES,
  type EarthFinish,
  type EarthLeadInput,
  earthLeadInputFields,
  emptyEarthwork,
  nextRouteLabel,
  putEarthLead,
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
import { resolveDevice } from './devices';
import { projectOnSegment } from './segment';
import { type Vec2, distance } from './vec2';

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

/** Vloží do úseku uzel ve vzdálenosti od začátku; tvar ani výška vedení se nezmění. */
function splitAt(d: D, ctx: CommandContext, e: D['routeEdges'][Id], atMm: number) {
  const [a, b] = [d.routeNodes[e.a]!, d.routeNodes[e.b]!];
  const len = Math.hypot(distance(a, b), b.zMm - a.zMm);
  if (e.laying === 'riser' || a.floorId !== b.floorId || distance(a, b) < 1 || atMm >= len)
    throw new CommandError('Místo musí ležet uvnitř vodorovného nebo šikmého úseku.');
  const t = atMm / len;
  const mid = ctx.ids.next();
  d.routeNodes[mid] = {
    id: mid,
    origin: 'auto',
    locked: false,
    floorId: a.floorId,
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    zMm: a.zMm + (b.zMm - a.zMm) * t,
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
  return { mid, rest };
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
    const work = (d.earthwork ??= emptyEarthwork());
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
            ...old,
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
      const { mid, rest } = splitAt(d, ctx, e, x.atMm);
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

const leadPart = z.strictObject({
  material: z.string().trim().min(1).max(120),
  finish: z.enum(EARTH_FINISHES).nullable(),
  /** Výška, ve které část končí a začíná další; u poslední části null. */
  toZMm: z.number().nullable(),
});
const addLeadInput = z.strictObject({
  /** Úsek zemniče a místo napojení v souřadnicích podlaží. */
  edgeId: id,
  x: z.number(),
  y: z.number(),
  /** Výška konce nad podlahou podlaží. */
  endZMm: z.number().min(-100_000).max(100_000),
  parts: z.array(leadPart).min(1).max(5),
  ...earthLeadInputFields,
});
export type AddEarthLead = EarthLeadInput & {
  edgeId: Id;
  x: number;
  y: number;
  endZMm: number;
  parts: z.infer<typeof leadPart>[];
};
/**
 * Nakreslí vývod ze zemniče: svisle do výšky konce a k cílovému prvku. Každá část s jiným vodičem je
 * vlastní trasa, takže na přechodu vznikne skutečný spoj.
 */
export const addEarthLead = defineCommand<AddEarthLead>(
  'earthing.addLead',
  (d, { edgeId, x, y, endZMm, parts, ...lead }, ctx) => {
    const e = d.routeEdges[edgeId];
    if (!e || d.routes[e.routeId]?.discipline !== 'earthing')
      throw new CommandError('Vyberte místo na zemniči.');
    if (e.locked) throw new CommandError('Úsek zemniče je zamčený.');
    const [a, b] = [d.routeNodes[e.a]!, d.routeNodes[e.b]!];
    const { floorId } = a;
    const len = Math.hypot(distance(a, b), b.zMm - a.zMm);
    const at = Math.min(1, Math.max(0, projectOnSegment({ x, y }, a, b).t)) * len;
    const start = at <= 1 ? a.id : at >= len - 1 ? b.id : splitAt(d, ctx, e, at).mid;
    const from = d.routeNodes[start]!;

    const { target } = lead;
    let goal: Vec2 | null = null;
    if (target) {
      const item = (target.kind === 'unit' ? d.units : d.devices)[target.id];
      if (!item) throw new CommandError('Cílový prvek vývodu neexistuje.');
      if (item.floorId !== floorId)
        throw new CommandError('Cílový prvek je na jiném podlaží než zemnič.');
      const { x: ux, y: uy } =
        target.kind === 'unit'
          ? d.units[target.id]!
          : (resolveDevice(d as Project, d.devices[target.id]!)?.pose ?? from);
      goal = { x: ux, y: uy };
    }
    const own = { origin: 'manual' as const, locked: false };
    const finish: Record<string, EarthFinish> = {};
    let node: Id = start;
    let z = from.zMm;
    const step = (routeId: Id, to: Vec2, zMm: number) => {
      const prev = d.routeNodes[node]!;
      if (Math.hypot(distance(prev, to), zMm - prev.zMm) < 1) return;
      const nodeId = ctx.ids.next();
      d.routeNodes[nodeId] = { id: nodeId, ...own, floorId, x: to.x, y: to.y, zMm };
      const edge = ctx.ids.next();
      d.routeEdges[edge] = {
        id: edge,
        ...own,
        routeId,
        a: node,
        b: nodeId,
        laying: 'floorConduit',
        wallId: wallAlong(d as Project, floorId, prev, to),
        maxCables: null,
      };
      node = nodeId;
    };
    const up = Math.sign(endZMm - z) || 1;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      const to = last ? endZMm : part.toZMm;
      if (to === null || (!last && ((to - z) * up <= 0 || (endZMm - to) * up <= 0)))
        throw new CommandError('Přechod vodičů musí ležet mezi zemničem a koncem vývodu.');
      const routeId = ctx.ids.next();
      d.routes[routeId] = {
        id: routeId,
        ...own,
        label: nextRouteLabel(d as Project, 'T'),
        discipline: 'earthing',
        lvSeparation: null,
        medium: lead.purpose === 'down' ? 'downConductor' : 'bonding',
        material: part.material,
      };
      if (part.finish) finish[routeId] = part.finish;
      step(routeId, from, to);
      if (last && goal) step(routeId, goal, to);
      z = to;
    });
    if (node === start) throw new CommandError('Konec vývodu je v místě napojení.');
    putEarthLead(d, () => ctx.ids.next(), { ...lead, finish, endNodeId: node });
  },
  addLeadInput,
);
