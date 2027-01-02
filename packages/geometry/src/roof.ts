import type { Id, Project, Roof, RoofEdge } from '@ed/core';
import { insideSpans, wallTopMm } from './building-model';
import { area, areaM2, pointInPolygon, signedArea } from './polygon';
import { roomFloors } from './resolve';
import { lineIntersection } from './segment';
import {
  type Vec2,
  add,
  cross,
  distance,
  dot,
  lerp,
  normalize,
  perpLeft,
  scale,
  sub,
} from './vec2';

/** Rovina střechy: výška v bodě `at` a stoupání na mm půdorysu ve směru x a y. */
export interface RoofPlane {
  at: Vec2;
  z: number;
  gx: number;
  gy: number;
}
/** Kus střešní roviny; výšky dává rovina, `thickMm` je svislá tloušťka skladby. */
export interface RoofFace {
  id: string;
  roofId: Id;
  floorId: Id;
  name: string;
  /** Strana půdorysu, od které rovina stoupá. */
  side: number;
  plane: RoofPlane;
  polygon: Vec2[];
  thickMm: number;
}
export interface RoofIssue {
  /**
   * noPitch = chybí sklon; notRect = tvar potřebuje obdélník (sedlová) nebo vypuklý půdorys;
   * outline = půdorys už neodpovídá stěnám podlaží; noFloor = podlaží neexistuje.
   */
  code: 'noPitch' | 'notRect' | 'outline' | 'noFloor';
  roofId: Id;
}
export interface RoofTakeoff {
  roof: Roof;
  /** Skutečná plocha střechy bez odečtu oken, m². */
  areaM2: number;
  /** Plocha skladby po odečtu oken, m². */
  netM2: number;
  /** Délky v m, u štítu plocha v m². */
  edges: Record<RoofEdge, number>;
  rafters: { count: number; lengthM: number } | null;
  baseMm: number;
  /** Nejvyšší bod včetně skladby. */
  topMm: number;
}
export interface RoofResult {
  faces: RoofFace[];
  roofs: RoofTakeoff[];
  issues: RoofIssue[];
}

export const planeZ = (p: RoofPlane, q: Vec2) =>
  p.z + p.gx * (q.x - p.at.x) + p.gy * (q.y - p.at.y);
/** Kolikrát je plocha větší než její půdorys. */
const slope = (p: RoofPlane) => Math.hypot(1, p.gx, p.gy);
const EPS = 0.01;

const INPUTS = ['roofs', 'floors', 'floorOrder', 'walls', 'wallNodes', 'rooms'] as const;
let last: { project: Project; result: RoofResult } | undefined;
export function roofTakeoff(p: Project): RoofResult {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.result;
  const result = compute(p);
  last = { project: p, result };
  return result;
}

/** Horní hrana nejvyšší stěny podlaží nad ±0. */
export function floorTopMm(p: Project, floorId: Id): number {
  const f = p.floors[floorId]!;
  const tops = Object.values(p.walls).flatMap((w) =>
    w.floorId === floorId ? [f.elevationMm + wallTopMm(p, w)] : [],
  );
  return tops.length ? Math.max(...tops) : f.elevationMm + f.clearHeightMm;
}

interface Part {
  roof: Roof;
  base: number;
  /** Půdorys po líci stěn, strany proti směru hodin v matematické orientaci. */
  outline: Vec2[];
  /** Půdorys s přesahy, případně protažený do sousední části. */
  wide: Vec2[];
  /** Strany s okapem a jejich roviny. */
  planes: { side: number; plane: RoofPlane }[];
  joined: Set<number>;
}

function compute(p: Project): RoofResult {
  const issues: RoofIssue[] = [];
  const parts: Part[] = [];
  const outlines = new Map<Id, Vec2[][]>();
  for (const roof of p.roofs ?? []) {
    if (!p.floors[roof.floorId]) {
      issues.push({ code: 'noFloor', roofId: roof.id });
      continue;
    }
    const known = outlines.get(roof.floorId) ?? roomFloors(p, roof.floorId).outlines;
    outlines.set(roof.floorId, known);
    if (!fits(roof.outline, known)) issues.push({ code: 'outline', roofId: roof.id });
    if (roof.kind !== 'flat' && roof.pitchDeg === null) {
      issues.push({ code: 'noPitch', roofId: roof.id });
      continue;
    }
    if (
      (roof.kind !== 'flat' && !isConvex(roof.outline)) ||
      (roof.kind === 'gable' && roof.outline.length !== 4)
    ) {
      issues.push({ code: 'notRect', roofId: roof.id });
      continue;
    }
    const base = roof.baseMm ?? floorTopMm(p, roof.floorId);
    const planes = eaveSides(roof).map((side) => ({ side, plane: eavePlane(roof, side, base) }));
    parts.push({
      roof,
      base,
      outline: roof.outline,
      wide: roof.outline,
      planes,
      joined: new Set(),
    });
  }
  for (const a of parts) widen(a, parts);

  const faces = parts.flatMap((a, i) => partFaces(a, i, parts));
  const edges = edgeLengths(faces, parts);
  return {
    faces,
    issues,
    roofs: parts.map((a): RoofTakeoff => {
      const own = faces.filter((f) => f.roofId === a.roof.id);
      const gross = own.reduce((s, f) => s + areaM2(f.polygon) * slope(f.plane), 0);
      const windows = a.roof.windows.reduce(
        (s, w) => s + (w.widthMm * w.heightMm * w.count) / 1e6,
        0,
      );
      return {
        roof: a.roof,
        areaM2: gross,
        netM2: Math.max(0, gross - windows),
        edges: { ...edges.get(a.roof.id)!, gable: gableM2(a, own) },
        rafters: rafters(a, own),
        baseMm: a.base,
        topMm: Math.max(
          a.base,
          ...own.flatMap((f) => f.polygon.map((q) => planeZ(f.plane, q) + f.thickMm)),
        ),
      };
    }),
  };
}

/** Půdorys odpovídá stěnám, když jeho plocha neleží mimo obrys a rohy sedí na jeho souřadnicích. */
function fits(outline: readonly Vec2[], known: readonly Vec2[][]) {
  return outline.every((q) =>
    known.some((o) =>
      o.some((a, i) => {
        // každý roh leží na přímce některé strany obrysu a uvnitř něj
        const b = o[(i + 1) % o.length]!;
        const len = distance(a, b);
        if (len < 1) return false;
        const u = normalize(sub(b, a));
        return Math.abs(cross(u, sub(q, a))) < 1 && nearInside(q, o);
      }),
    ),
  );
}
const nearInside = (q: Vec2, o: readonly Vec2[]) =>
  pointInPolygon(q, o) ||
  o.some((a, i) => {
    const b = o[(i + 1) % o.length]!;
    const len = distance(a, b);
    if (len < 1) return distance(a, q) < 1;
    const u = normalize(sub(b, a));
    const s = dot(sub(q, a), u);
    return s > -1 && s < len + 1 && Math.abs(cross(u, sub(q, a))) < 1;
  });

export function isConvex(polygon: readonly Vec2[]): boolean {
  const turn = Math.sign(signedArea(polygon));
  const n = polygon.length;
  return polygon.every((a, i) => {
    const [b, c] = [polygon[(i + 1) % n]!, polygon[(i + 2) % n]!];
    return turn * cross(normalize(sub(b, a)), normalize(sub(c, b))) > -1e-6;
  });
}

/** Strany půdorysu s okapem. */
const eaveSides = (r: Roof): number[] =>
  r.kind === 'hip'
    ? r.outline.map((_, i) => i)
    : r.kind === 'gable'
      ? [r.eaveSide % 4, (r.eaveSide + 2) % 4]
      : [r.eaveSide % r.outline.length];

const inward = (o: readonly Vec2[], side: number): Vec2 => {
  const n = perpLeft(normalize(sub(o[(side + 1) % o.length]!, o[side]!)));
  return signedArea(o) > 0 ? n : scale(n, -1);
};
function eavePlane(r: Roof, side: number, z: number): RoofPlane {
  const k = r.kind === 'flat' ? 0 : Math.tan((r.pitchDeg! * Math.PI) / 180);
  const n = inward(r.outline, side);
  return { at: r.outline[side]!, z, gx: n.x * k, gy: n.y * k };
}

/** Přesahy a protažení štítu do sousední části, jejíhož okapu se dotýká. */
function widen(a: Part, parts: readonly Part[]) {
  const o = a.outline;
  const eaves = new Set(a.planes.map((x) => x.side));
  const out = o.map((q, i) => {
    const r = o[(i + 1) % o.length]!;
    const flat = a.roof.kind === 'flat';
    const reach = flat ? 0 : Math.max(0, ...parts.map((b) => (b === a ? 0 : joinDepth(a, i, b))));
    if (!eaves.has(i) && reach > 0) {
      a.joined.add(i);
      return { a: q, b: r, d: reach };
    }
    // horní hrana pultu má přesah jako okap
    const high =
      a.roof.kind === 'shed' &&
      Math.abs(cross(inward(o, i), inward(o, a.roof.eaveSide % o.length))) < 1e-3;
    return { a: q, b: r, d: flat || eaves.has(i) || high ? a.roof.eaveMm : a.roof.vergeMm };
  });
  const sides = out.map((s, i) => ({
    at: add(s.a, scale(inward(o, i), -s.d)),
    u: normalize(sub(s.b, s.a)),
  }));
  a.wide = sides.map((s, i) => {
    const prev = sides[(i + sides.length - 1) % sides.length]!;
    return lineIntersection(prev.at, prev.u, s.at, s.u)?.point ?? s.at;
  });
}

/** Jak daleko se má strana `side` části `a` protáhnout pod střechu `b`; 0 = nedotýkají se. */
function joinDepth(a: Part, side: number, b: Part): number {
  if (b.roof.kind === 'flat' || b.roof.floorId !== a.roof.floorId) return 0;
  const [p, q] = [a.outline[side]!, a.outline[(side + 1) % a.outline.length]!];
  const mid = lerp(p, q, 0.5);
  const u = normalize(sub(q, p));
  for (const { side: k } of b.planes) {
    const [r, s] = [b.outline[k]!, b.outline[(k + 1) % b.outline.length]!];
    const v = normalize(sub(s, r));
    const t = dot(sub(mid, r), v);
    if (Math.abs(cross(u, v)) > 1e-3 || Math.abs(cross(v, sub(mid, r))) > 5) continue;
    if (t < 0 || t > distance(r, s)) continue;
    const n = inward(b.outline, k);
    const depth = Math.max(...b.outline.map((c) => dot(sub(c, r), n)));
    return b.roof.kind === 'shed' ? depth : depth / 2;
  }
  return 0;
}

/** Část mnohoúhelníku, kde lineární funkce není záporná. */
function keep(polygon: readonly Vec2[], f: (q: Vec2) => number): Vec2[] {
  const out: Vec2[] = [];
  polygon.forEach((q, i) => {
    const r = polygon[(i + 1) % polygon.length]!;
    const [d0, d1] = [f(q), f(r)];
    if (d0 >= 0) out.push(q);
    if (d0 * d1 < 0) out.push(lerp(q, r, d0 / (d0 - d1)));
  });
  return out;
}
const real = (o: readonly Vec2[]) => o.length > 2 && area(o) > 100;

export interface RoofBand {
  name: string;
  mm: number;
  /** Výška krokví, mezi kterými vrstva je. */
  rafters: boolean;
}
/**
 * Skladba střechy zdola nahoru, kolmo k rovině. Vrstvy mezi krokvemi leží ve výšce krokví; bez
 * zadaných krokví mají svou tloušťku.
 */
export function roofBands(roof: Pick<Roof, 'layers' | 'rafters'>): RoofBand[] {
  const up = [...roof.layers].reverse();
  const between = up.filter((l) => l.between);
  const mm = between.reduce((s, l) => s + l.thicknessMm, 0);
  const height = Math.max(roof.rafters?.heightMm ?? 0, mm);
  const band = (l: Roof['layers'][number]) => ({
    ...{ name: l.name, mm: l.thicknessMm, rafters: false },
  });
  const at = between.length ? up.indexOf(between[0]!) : 0;
  return [
    ...up.slice(0, at).map(band),
    ...between.map((l) => ({ name: l.name, mm: l.thicknessMm, rafters: true })),
    // mezera nad izolací, nebo krokve bez výplně
    ...(height > mm ? [{ name: '', mm: height - mm, rafters: true }] : []),
    ...up
      .slice(at)
      .filter((l) => !l.between)
      .map(band),
  ];
}

function partFaces(a: Part, index: number, parts: readonly Part[]): RoofFace[] {
  const thick = roofBands(a.roof).reduce((s, l) => s + l.mm, 0);
  return a.planes.flatMap(({ side, plane }) => {
    let own: Vec2[] = a.wide;
    for (const other of a.planes)
      if (other.side !== side) own = keep(own, (q) => planeZ(other.plane, q) - planeZ(plane, q));
    if (!real(own)) return [];
    let pieces = [own];
    parts.forEach((b, j) => {
      if (b === a || b.roof.floorId !== a.roof.floorId || !isConvex(b.wide)) return;
      // shodné roviny dvou částí patří první z nich
      const tie = j < index ? EPS : -EPS;
      const limits = [
        ...b.wide.map((q, k) => {
          const n = inward(b.wide, k);
          return (x: Vec2) => dot(sub(x, q), n);
        }),
        ...b.planes.map((o) => (x: Vec2) => planeZ(o.plane, x) - planeZ(plane, x) + tie),
      ];
      pieces = pieces.flatMap((piece) => subtract(piece, limits));
    });
    return pieces.map((polygon, k) => ({
      id: `${a.roof.id}:${side}:${k}`,
      roofId: a.roof.id,
      floorId: a.roof.floorId,
      name: a.roof.name,
      side,
      plane,
      polygon,
      thickMm: (thick || 1) * slope(plane),
    }));
  });
}

/** Odečte od mnohoúhelníku vypuklou oblast danou nerovnostmi. */
function subtract(piece: Vec2[], limits: readonly ((q: Vec2) => number)[]): Vec2[][] {
  let rest = piece;
  const out: Vec2[][] = [];
  for (const f of limits) {
    const outside = keep(rest, (q) => -f(q));
    if (real(outside)) out.push(outside);
    rest = keep(rest, f);
    if (!real(rest)) return whole(out, piece);
  }
  return out;
}
/** Nic se neodečetlo: nedělit plochu zbytečně na kusy. */
const whole = (parts: Vec2[][], piece: Vec2[]) =>
  Math.abs(parts.reduce((s, o) => s + area(o), 0) - area(piece)) < 1000 ? [piece] : parts;

/** Délky hran podle toho, jaká rovina leží za hranou. */
function edgeLengths(faces: readonly RoofFace[], parts: readonly Part[]) {
  const out = new Map(
    parts.map((a) => [a.roof.id, { eave: 0, verge: 0, ridge: 0, hip: 0, valley: 0, gable: 0 }]),
  );
  const order = new Map(parts.map((a, i) => [a.roof.id, i]));
  const vertices = faces.flatMap((f) => f.polygon);
  for (const f of faces) {
    const total = out.get(f.roofId)!;
    const turn = signedArea(f.polygon) > 0 ? -1 : 1;
    f.polygon.forEach((a, i) => {
      const b = f.polygon[(i + 1) % f.polygon.length]!;
      const len = distance(a, b);
      if (len < 1) return;
      const u = normalize(sub(b, a));
      const n = scale(perpLeft(u), turn);
      const cuts = [0, len];
      for (const v of vertices) {
        const s = dot(sub(v, a), u);
        if (s > 1 && s < len - 1 && Math.abs(cross(u, sub(v, a))) < 1) cuts.push(s);
      }
      cuts.sort((x, y) => x - y);
      cuts.slice(1).forEach((s1, k) => {
        const s0 = cuts[k]!;
        if (s1 - s0 < 1) return;
        const mid = add(a, scale(u, (s0 + s1) / 2));
        const q = add(mid, scale(n, 2));
        const rise = f.plane.gx * u.x + f.plane.gy * u.y;
        const lengthM = ((s1 - s0) * Math.hypot(1, rise)) / 1000;
        const level = Math.abs(rise) < 1e-3;
        const next = faces.find((g) => g.floorId === f.floorId && pointInPolygon(q, g.polygon));
        if (next) {
          const step = planeZ(next.plane, mid) - planeZ(f.plane, mid);
          const same = Math.hypot(next.plane.gx - f.plane.gx, next.plane.gy - f.plane.gy) < 1e-6;
          if (Math.abs(step) < 10) {
            if (same) return;
            // hrana mezi dvěma částmi patří celá té připojené, uvnitř části se počítá z obou stran
            const share =
              next.roofId === f.roofId
                ? 0.5
                : order.get(f.roofId)! > order.get(next.roofId)!
                  ? 1
                  : 0;
            const drops = planeZ(next.plane, q) < planeZ(f.plane, q);
            total[drops ? (level ? 'ridge' : 'hip') : 'valley'] += lengthM * share;
            return;
          }
          if (step > 0) return; // nižší střecha končí u vyšší
        }
        const outward = f.plane.gx * n.x + f.plane.gy * n.y;
        total[!level ? 'verge' : outward > 1e-6 ? 'ridge' : 'eave'] += lengthM;
      });
    });
  }
  return out;
}

/** Plocha stěny mezi výškou `base` a střechou nad stranami bez okapu. */
function gableM2(a: Part, own: readonly RoofFace[]): number {
  if (a.roof.kind === 'flat' || a.roof.kind === 'hip') return 0;
  const eaves = new Set(a.planes.map((x) => x.side));
  let sum = 0;
  a.outline.forEach((p, i) => {
    if (eaves.has(i) || a.joined.has(i)) return;
    const q = a.outline[(i + 1) % a.outline.length]!;
    const u = normalize(sub(q, p));
    // o kousek dovnitř, aby bez přesahu čára neležela na okraji plochy
    const shift = scale(inward(a.outline, i), 0.5);
    const [r, s] = [add(p, shift), add(q, shift)];
    for (const f of own)
      for (const [from, to] of insideSpans(r, s, f.polygon)) {
        const z = (at: number) => Math.max(0, planeZ(f.plane, add(r, scale(u, at))) - a.base);
        sum += (((z(from) + z(to)) / 2) * (to - from)) / 1e6;
      }
  });
  return sum;
}

function rafters(a: Part, own: readonly RoofFace[]): RoofTakeoff['rafters'] {
  const r = a.roof.rafters;
  if (!r) return null;
  let count = 0;
  let mm = 0;
  for (const { side, plane } of a.planes) {
    const [p, q] = [a.outline[side]!, a.outline[(side + 1) % a.outline.length]!];
    const u = normalize(sub(q, p));
    const n = inward(a.outline, side);
    const pieces = own.filter((f) => f.side === side);
    // krajní krokve leží v líci stěn; protažená část má krokve i nad sousední střechou
    const at = [...a.outline, ...pieces.flatMap((f) => (a.joined.size ? f.polygon : []))].map((v) =>
      dot(sub(v, p), u),
    );
    const [lo, hi] = [Math.min(...at) + r.widthMm / 2, Math.max(...at) - r.widthMm / 2];
    const gaps = Math.max(1, Math.ceil((hi - lo) / r.spacingMm - 1e-6));
    for (let i = 0; i <= gaps; i++) {
      const foot = add(p, scale(u, lo + ((hi - lo) * i) / gaps));
      const [from, to] = [add(foot, scale(n, -1e5)), add(foot, scale(n, 1e5))];
      const len = pieces.reduce(
        (s, f) => s + insideSpans(from, to, f.polygon).reduce((x, [c, d]) => x + d - c, 0),
        0,
      );
      if (len < 1) continue;
      count += 1;
      mm += len * slope(plane);
    }
  }
  return { count, lengthM: mm / 1000 };
}

export interface RoofSection {
  face: RoofFace;
  /** Rozsah podél řezu, mm od začátku, a spodek střechy na jeho koncích. */
  from: number;
  to: number;
  z0: number;
  z1: number;
}
/** Svislý řez střechou podél úsečky a→b. */
export const roofSection = (faces: readonly RoofFace[], a: Vec2, b: Vec2): RoofSection[] =>
  faces.flatMap((face) => {
    const u = normalize(sub(b, a));
    const z = (s: number) => planeZ(face.plane, add(a, scale(u, s)));
    return insideSpans(a, b, face.polygon).map(([from, to]) => ({
      face,
      from,
      to,
      z0: z(from),
      z1: z(to),
    }));
  });

export interface RoofSite {
  outline: Vec2[];
  /** Celý obrys podlaží, nebo jeho obdélník. */
  whole: boolean;
  widthMm: number;
  depthMm: number;
}
/**
 * Půdorysy, nad které jde střechu dát: celý obrys a největší obdélníky z ještě nezakryté části
 * pravoúhlého obrysu, od největšího.
 */
export function roofSites(p: Project, floorId: Id): RoofSite[] {
  const taken = (p.roofs ?? []).filter((r) => r.floorId === floorId).map((r) => r.outline);
  return roomFloors(p, floorId).outlines.flatMap((raw) => {
    const o = tidy(raw);
    if (o.length < 3) return [];
    const longest = o
      .map((a, i) => ({ a, b: o[(i + 1) % o.length]! }))
      .reduce((x, y) => (distance(y.a, y.b) > distance(x.a, x.b) ? y : x));
    const u = normalize(sub(longest.b, longest.a));
    const v = perpLeft(u);
    const local = o.map((q) => ({ x: dot(q, u), y: dot(q, v) }));
    const range = (k: 'x' | 'y') => {
      const c = local.map((q) => q[k]);
      return Math.max(...c) - Math.min(...c);
    };
    const free = !taken.some((t) => overlap(t, o));
    const all: RoofSite[] = free
      ? [{ outline: o, whole: true, widthMm: range('x'), depthMm: range('y') }]
      : [];
    const square = local.every((q, i) => {
      const r = local[(i + 1) % local.length]!;
      return Math.abs(q.x - r.x) < 1 || Math.abs(q.y - r.y) < 1;
    });
    if (!square || (free && o.length === 4)) return all;
    const axis = (k: 'x' | 'y') =>
      [...new Set(local.map((q) => Math.round(q[k])))].sort((a, b) => a - b);
    const [xs, ys] = [axis('x'), axis('y')];
    const back = (x: number, y: number) => add(scale(u, x), scale(v, y));
    const cell = (i: number, j: number) => {
      const c = back((xs[i]! + xs[i + 1]!) / 2, (ys[j]! + ys[j + 1]!) / 2);
      return pointInPolygon(c, o) && !taken.some((t) => pointInPolygon(c, t));
    };
    const open = xs.slice(1).map((_, i) => ys.slice(1).map((__, j) => cell(i, j)));
    const rects: [number, number, number, number][] = [];
    for (let i0 = 0; i0 < open.length; i0++)
      for (let j0 = 0; j0 < ys.length - 1; j0++) {
        let limit = ys.length - 1;
        for (let i1 = i0; i1 < open.length && open[i1]![j0]; i1++) {
          let j = j0;
          while (j < limit && open[i1]![j]) j++;
          limit = j;
          rects.push([i0, j0, i1 + 1, limit]);
        }
      }
    const largest = rects.filter(
      (a) =>
        !rects.some(
          (b) =>
            b !== a &&
            b[0] <= a[0] &&
            b[1] <= a[1] &&
            b[2] >= a[2] &&
            b[3] >= a[3] &&
            (b[0] !== a[0] || b[1] !== a[1] || b[2] !== a[2] || b[3] !== a[3]),
        ),
    );
    const boxes = largest
      .map(([i0, j0, i1, j1]) => {
        const [x0, x1, y0, y1] = [xs[i0]!, xs[i1]!, ys[j0]!, ys[j1]!];
        return {
          outline: [back(x0, y0), back(x1, y0), back(x1, y1), back(x0, y1)],
          whole: false,
          widthMm: x1 - x0,
          depthMm: y1 - y0,
        };
      })
      .sort((a, b) => b.widthMm * b.depthMm - a.widthMm * a.depthMm);
    return [...all, ...boxes];
  });
}

const overlap = (a: readonly Vec2[], b: readonly Vec2[]) => {
  const mid = (o: readonly Vec2[]) =>
    scale(
      o.reduce((s, q) => add(s, q), { x: 0, y: 0 }),
      1 / o.length,
    );
  return pointInPolygon(mid(a), b) || pointInPolygon(mid(b), a);
};

/** Vypustí body ležící na rovné straně. */
function tidy(o: readonly Vec2[]): Vec2[] {
  const far = o.filter((q, i) => distance(q, o[(i + 1) % o.length]!) > 1);
  return far.filter((q, i) => {
    const [a, b] = [far[(i + far.length - 1) % far.length]!, far[(i + 1) % far.length]!];
    return Math.abs(cross(normalize(sub(q, a)), normalize(sub(b, q)))) > 1e-4;
  });
}
