import { type Id, type PipePassage, type Project, effectiveRouteNodes, isPipe } from '@ed/core';
import { foundationTakeoff } from './foundation';
import {
  type PipeAssembly,
  type PlacedPipe,
  type V3,
  betweenFloors,
  pipeAssemblies,
  pipeLocalEnds,
} from './pipes';
import { pointInPolygon } from './polygon';
import { segmentIntersection } from './segment';

export interface PipeClash {
  /**
   * strip a slab = průnik s pasem a deskou, pipe = jiný díl, route = potrubí nebo vodič nakreslený
   * osou.
   */
  kind: 'strip' | 'slab' | 'pipe' | 'route';
  runId: Id;
  partId: Id;
  mark: string;
  /** Souřadnice podlaží sestavy, výška nad ±0. */
  at: V3;
  stripId: Id | null;
  otherId: Id | null;
  /** Název nebo značka druhé strany. */
  other: string;
  /** Překrytí průměrů, mm; u konstrukcí null. */
  overlapMm: number | null;
  /** V konstrukci je v místě výztuž nebo síť. */
  steel: boolean;
  /** V desce už je otvor. */
  opening: boolean;
  passage: PipePassage | null;
}
export interface PipeBody {
  a: V3;
  b: V3;
  /** Vnější poloměr; null = průměr není zadaný a bere se nula. */
  r: number | null;
}
const at = (a: V3, b: V3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
/** Průsečík os dílu; u přímého dílu jeho střed. */
export function pipeCentre(x: PlacedPipe): V3 {
  const [e0, e1] = x.ends;
  if (x.ends.length === 2 && x.product.family !== 'elbow') return at(e0!.at, e1!.at, 0.5);
  // od prvního konce zpět o jeho vzdálenost
  const back = Math.hypot(...pipeLocalEnds(x.product, x.part).ends[0]!.at);
  return at(e0!.at, [e0!.at[0] - e0!.dir[0], e0!.at[1] - e0!.dir[1], e0!.at[2] - e0!.dir[2]], back);
}
/** Tělo dílu: osy od konců do středu, zvlášť širší hrdla. */
export function pipeBodies(x: PlacedPipe): PipeBody[] {
  const mid = pipeCentre(x);
  return x.ends.flatMap((e): PipeBody[] => {
    const out: PipeBody[] = [{ a: e.at, b: mid, r: e.odMm === null ? null : e.odMm / 2 }];
    const depth = e.spec.depthMm ?? e.profile?.depthMm;
    if (e.spec.joint === 'socket' && depth && e.profile?.socketOdMm)
      out.push({
        a: e.at,
        b: [e.at[0] - e.dir[0] * depth, e.at[1] - e.dir[1] * depth, e.at[2] - e.dir[2] * depth],
        r: e.profile.socketOdMm / 2,
      });
    return out;
  });
}

/** Nejkratší vzdálenost dvou úseček v prostoru a místo na první z nich. */
export function segmentGap(a: V3, b: V3, c: V3, d: V3): { mm: number; at: V3 } {
  const sub = (p: V3, q: V3): V3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const dot = (p: V3, q: V3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const [u, v, w] = [sub(b, a), sub(d, c), sub(a, c)];
  const [uu, vv, uv, uw, vw] = [dot(u, u), dot(v, v), dot(u, v), dot(u, w), dot(v, w)];
  let s = 0;
  let t = 0;
  if (uu < 1e-9) t = vv < 1e-9 ? 0 : clamp(vw / vv);
  else if (vv < 1e-9) s = clamp(-uw / uu);
  else {
    const den = uu * vv - uv * uv;
    s = den > 1e-9 * uu * vv ? clamp((uv * vw - vv * uw) / den) : 0;
    t = (uv * s + vw) / vv;
    if (t < 0) [t, s] = [0, clamp(-uw / uu)];
    else if (t > 1) [t, s] = [1, clamp((uv - uw) / uu)];
  }
  const p = at(a, b, s);
  return { mm: Math.hypot(...sub(p, at(c, d, t))), at: p };
}

/** Místo, kde osa prochází hranolem; null = neprochází. Poloměr rozšíří jen výškové pásmo. */
function hitsPrism(
  x: PipeBody,
  polygon: { x: number; y: number }[],
  z0: number,
  z1: number,
): V3 | null {
  const r = x.r ?? 0;
  const xy = (v: V3) => ({ x: v[0], y: v[1] });
  const flat = Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1]) > 1e-6;
  const cuts = flat
    ? polygon.flatMap((v, i) => {
        const hit = segmentIntersection(xy(x.a), xy(x.b), v, polygon[(i + 1) % polygon.length]!);
        return hit ? [hit.t] : [];
      })
    : [];
  const dz = x.b[2] - x.a[2];
  if (Math.abs(dz) > 1e-9) for (const z of [z0 - r, z1 + r]) cuts.push((z - x.a[2]) / dz);
  const ts = [0, ...cuts.filter((t) => t > 0 && t < 1), 1].sort((p, q) => p - q);
  for (let i = 1; i < ts.length; i++) {
    if (ts[i]! - ts[i - 1]! < 1e-9) continue;
    const m = at(x.a, x.b, (ts[i]! + ts[i - 1]!) / 2);
    if (m[2] > z0 - r + 1e-6 && m[2] < z1 + r - 1e-6 && pointInPolygon(xy(m), polygon)) return m;
  }
  return null;
}

const INPUTS = [
  'pipework',
  'foundation',
  'floors',
  'floorOrder',
  'walls',
  'wallNodes',
  'rooms',
  'routes',
  'routeEdges',
  'routeNodes',
  'units',
] as const;
let last: { project: Project; result: PipeClash[] } | undefined;
/**
 * Prostorové střety dílů se základy, mezi sebou a s nakreslenými trasami. Křížení v půdorysu
 * v jiné výšce střet není. Otvory ani prostupy nezakládá.
 */
export function pipeClashes(p: Project): PipeClash[] {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = compute(p, pipeAssemblies(p));
  last = { project: p, result };
  return result;
}

function compute(p: Project, all: PipeAssembly[]): PipeClash[] {
  if (!all.length) return [];
  const t = foundationTakeoff(p);
  const out: PipeClash[] = [];
  const nodes = effectiveRouteNodes(p);
  const items = all.flatMap((a) => a.parts.map((x) => ({ a, x, bodies: pipeBodies(x) })));
  // sousedé ve spojích, i mezi sestavami navázanými cílem nebo začátkem
  const next = new Map(items.map(({ x }) => [x.part.id, new Set<Id>()]));
  const join = (one: Id, two: Id | null | undefined) => {
    if (!two || !next.has(two)) return;
    next.get(one)!.add(two);
    next.get(two)!.add(one);
  };
  for (const { a, x } of items) {
    for (const e of x.ends) {
      join(x.part.id, e.mate?.partId);
      if (e.mark?.target?.kind === 'end') join(x.part.id, e.mark.target.partId);
    }
    if (!x.part.on && a.run.startTarget?.kind === 'end') join(x.part.id, a.run.startTarget.partId);
  }
  const passages = p.pipework!.passages;
  const steel = (stripId: Id) =>
    !!p.foundation?.strips.find((s) => s.id === stripId)?.rebarKgPerM ||
    !!p.foundation?.bars.some((g) =>
      g.targets.some((v) => v.kind === 'strip' && v.stripId === stripId),
    );
  for (const [i, { a, x, bodies }] of items.entries()) {
    const { floorId } = a.run;
    const base = { runId: a.run.id, partId: x.part.id, mark: x.mark };
    const strips = new Set<Id>();
    const moved = (from: Id, polygon: { x: number; y: number }[]) =>
      polygon.map((v) => betweenFloors(p, from, floorId, v));
    for (const piece of t.pieces) {
      if (strips.has(piece.stripId)) continue;
      const polygon = moved(piece.floorId, piece.polygon);
      const hit = bodies.map((b) => hitsPrism(b, polygon, piece.z0, piece.z1)).find(Boolean);
      if (!hit) continue;
      strips.add(piece.stripId);
      out.push({
        ...base,
        kind: 'strip',
        at: hit,
        stripId: piece.stripId,
        otherId: piece.stripId,
        other: p.foundation!.strips.find((s) => s.id === piece.stripId)?.name ?? '',
        overlapMm: null,
        steel: steel(piece.stripId),
        opening: false,
        passage:
          passages.find((v) => v.partId === x.part.id && v.stripId === piece.stripId) ?? null,
      });
    }
    if (t.slab && t.floorId) {
      const { z0, z1 } = t.slab;
      const hit = t.polygons
        .map((polygon) => moved(t.floorId!, polygon))
        .flatMap((polygon) => bodies.map((b) => hitsPrism(b, polygon, z0, z1)))
        .find(Boolean);
      if (hit) {
        const opening = t.features.some(
          (v) =>
            p.foundation!.features.find((f) => f.id === v.id)?.kind === 'opening' &&
            pointInPolygon({ x: hit[0], y: hit[1] }, moved(t.floorId!, v.polygon)),
        );
        out.push({
          ...base,
          kind: 'slab',
          at: hit,
          stripId: null,
          otherId: null,
          other: '',
          overlapMm: null,
          steel: !!p.foundation?.meshes.length || !!p.foundation?.slab?.mesh,
          opening,
          passage: passages.find((v) => v.partId === x.part.id && v.kind === 'slab') ?? null,
        });
      }
    }
    for (const other of items.slice(i + 1)) {
      const joined = next.get(x.part.id)!;
      // díly na stejném spojovacím kusu se u hrdel dotýkají
      if (joined.has(other.x.part.id) || [...next.get(other.x.part.id)!].some((v) => joined.has(v)))
        continue;
      let worst: { overlap: number; at: V3 } | null = null;
      for (const b of bodies)
        for (const c of other.bodies) {
          const shift = (v: V3): V3 => {
            const w = betweenFloors(p, other.a.run.floorId, floorId, { x: v[0], y: v[1] });
            return [w.x, w.y, v[2]];
          };
          const gap = segmentGap(b.a, b.b, shift(c.a), shift(c.b));
          const overlap = (b.r ?? 0) + (c.r ?? 0) - gap.mm;
          if (overlap > 0.5 && (!worst || overlap > worst.overlap)) worst = { overlap, at: gap.at };
        }
      if (worst)
        out.push({
          ...base,
          kind: 'pipe',
          at: worst.at,
          stripId: null,
          otherId: other.x.part.id,
          other: other.x.mark,
          overlapMm: worst.overlap,
          steel: false,
          opening: false,
          passage: null,
        });
    }
    const replaced = new Set(all.flatMap((v) => v.run.replaces));
    for (const e of Object.values(p.routeEdges)) {
      const route = p.routes[e.routeId];
      const [n, m] = [nodes[e.a], nodes[e.b]];
      if (!route || !isPipe(route.discipline) || !n || !m || replaced.has(e.id)) continue;
      const pt = (v: typeof n): V3 => {
        const w = betweenFloors(p, v.floorId, floorId, v);
        return [w.x, w.y, (p.floors[v.floorId]?.elevationMm ?? 0) + v.zMm];
      };
      const ends = [pt(n), pt(m)];
      // navazující stará trasa se u napojení dotýká záměrně
      const touches = ends.some((v) =>
        x.ends.some((q) => Math.hypot(q.at[0] - v[0], q.at[1] - v[1], q.at[2] - v[2]) < 1),
      );
      if (touches) continue;
      let worst: { overlap: number; at: V3 } | null = null;
      for (const b of bodies) {
        const gap = segmentGap(b.a, b.b, ends[0]!, ends[1]!);
        const overlap = (b.r ?? 0) + (route.diameterMm ?? 0) / 2 - gap.mm;
        if (overlap > 0.5 && (!worst || overlap > worst.overlap)) worst = { overlap, at: gap.at };
      }
      if (worst)
        out.push({
          ...base,
          kind: 'route',
          at: worst.at,
          stripId: null,
          otherId: e.id,
          other: route.label,
          overlapMm: worst.overlap,
          steel: false,
          opening: false,
          passage: null,
        });
    }
  }
  return out;
}
