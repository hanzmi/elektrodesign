import { lineIntersection } from './segment';
import { type Vec2, add, cross, distance, dot, length, perpLeft, scale, sub } from './vec2';

/**
 * Stěny z obrysů zdiva (SPEC Modul 1, krok 4; docs/plan/M1b.md §4.4).
 *
 * Vstupem jsou úsečky líců stěn v mm (z PDF po přepočtu měřítkem). Postup:
 * 1. párování rovnoběžných protilehlých líců (nejbližší líc na každé straně, vzájemně),
 * 2. z každé dvojice úsek osy s tloušťkou = vzdálenost líců,
 * 3. spojení souosých úseků stejné tloušťky; mezery mezi nimi jsou otvory nebo T-styky,
 * 4. vyřazení úseků ležících uvnitř jiné stěny (pilíře, ostění),
 * 5. protažení konců os do rohů a T-styků, rozdělení stěn v uzlech a křížení.
 *
 * Tolerance jsou geometrické, ne normové; ladí se proti golden testu dum-01.
 */

export interface OutlineSegment {
  a: Vec2;
  b: Vec2;
}

export interface WallsFromOutlinesOptions {
  /** Skladby stěn z importního profilu, na které se přichytí změřená tloušťka. */
  thicknessesMm: readonly number[];
  minThicknessMm?: number;
  maxThicknessMm?: number;
  /** Nejmenší společná délka dvou líců, aby šlo o stěnu. */
  minOverlapMm?: number;
  /** Nejširší mezera (otvor), přes kterou se souosé úseky spojí do jedné stěny. */
  maxGapMm?: number;
  /** Tolerance přichycení tloušťky na skladbu profilu. */
  snapToleranceMm?: number;
  /**
   * Přísný režim: stěna vznikne jen z dvojice líců, jejíž tloušťka sedí na skladbu profilu.
   * Ostatní dvojice (typicky šrafy) se vrátí v `rejected`. Bez skladeb v profilu se neuplatní.
   */
  strictThickness?: boolean;
}

export interface WallProposal {
  /** Indexy do `nodes`. */
  start: number;
  end: number;
  thicknessMm: number;
  measuredThicknessMm: number;
  /** Tloušťka přichycena na skladbu profilu. */
  snapped: boolean;
  confidence: number;
}

/** Mezera v líci stěny (kandidát na otvor), vzdálenosti od počátečního uzlu stěny po ose. */
export interface WallGap {
  wall: number;
  fromMm: number;
  toMm: number;
}

export interface WallsFromOutlines {
  nodes: Vec2[];
  walls: WallProposal[];
  gaps: WallGap[];
  /** Dvojice líců vyřazené přísným režimem (tloušťka mimo skladby profilu). */
  rejected: { thicknessMm: number; lengthMm: number }[];
}

const PARALLEL_SIN = Math.sin((1 * Math.PI) / 180);
const PERPENDICULAR_SIN = Math.sin((10 * Math.PI) / 180);
/** Souosost úseků a shoda tlouštěk (mm). */
const COLLINEAR_TOL = 5;
/** Sloučení uzlů a dosah konců os (mm). */
const NODE_TOL = 10;
const JOIN_TOL = 20;

interface Line {
  a: Vec2;
  u: Vec2;
  len: number;
}

const lineOf = (a: Vec2, b: Vec2): Line | null => {
  const len = distance(a, b);
  return len < 1e-6 ? null : { a, u: scale(sub(b, a), 1 / len), len };
};

/** Úsek osy (stěna) s tloušťkou; `t` = změřená tloušťka. */
interface Axis {
  a: Vec2;
  b: Vec2;
  t: number;
  /** Mezery v líci jako body na ose (před protažením konců). */
  gaps: [Vec2, Vec2][];
}

export function wallsFromOutlines(
  segments: readonly OutlineSegment[],
  options: WallsFromOutlinesOptions,
): WallsFromOutlines {
  const minT = options.minThicknessMm ?? 50;
  const maxT = options.maxThicknessMm ?? 600;
  const minOverlap = options.minOverlapMm ?? 100;
  const maxGap = options.maxGapMm ?? 6000;
  const snapTol = options.snapToleranceMm ?? 15;

  const lines = segments.map((s) => lineOf(s.a, s.b)).filter((l): l is Line => l !== null);

  // 1. kandidáti: rovnoběžné líce ve vzdálenosti tloušťky stěny s dostatečným překryvem
  interface Candidate {
    j: number;
    d: number;
    t0: number;
    t1: number;
  }
  const candidates: Candidate[][] = lines.map((s, i) => {
    const n = perpLeft(s.u);
    const out: Candidate[] = [];
    lines.forEach((o, j) => {
      if (j === i || Math.abs(cross(s.u, o.u)) > PARALLEL_SIN) return;
      const ob = add(o.a, scale(o.u, o.len));
      const d = dot(sub(o.a, s.a), n);
      if (Math.abs(d) < minT || Math.abs(d) > maxT) return;
      const p0 = dot(sub(o.a, s.a), s.u);
      const p1 = dot(sub(ob, s.a), s.u);
      const t0 = Math.max(0, Math.min(p0, p1));
      const t1 = Math.min(s.len, Math.max(p0, p1));
      if (t1 - t0 >= minOverlap) out.push({ j, d, t0, t1 });
    });
    return out;
  });
  const nearest = candidates.map((cs) => ({
    pos: Math.min(Infinity, ...cs.filter((c) => c.d > 0).map((c) => c.d)),
    neg: Math.min(Infinity, ...cs.filter((c) => c.d < 0).map((c) => -c.d)),
  }));
  const isNearest = (i: number, d: number) =>
    d > 0 ? d <= nearest[i]!.pos + 1 : -d <= nearest[i]!.neg + 1;

  // 2. vzájemně nejbližší dvojice → úseky os
  const pieces: Axis[] = [];
  candidates.forEach((cs, i) => {
    const s = lines[i]!;
    const n = perpLeft(s.u);
    for (const c of cs) {
      if (c.j < i || !isNearest(i, c.d)) continue;
      const back = candidates[c.j]!.find((b) => b.j === i);
      if (!back || !isNearest(c.j, back.d)) continue;
      const mid = scale(n, c.d / 2);
      pieces.push({
        a: add(add(s.a, scale(s.u, c.t0)), mid),
        b: add(add(s.a, scale(s.u, c.t1)), mid),
        t: Math.abs(c.d),
        gaps: [],
      });
    }
  });

  // 3. souosé úseky stejné tloušťky → jedna stěna, mezery zapamatovat
  let walls = mergeCollinear(pieces, maxGap);

  // 4. úseky uvnitř delší stěny (pilíř, ostění) nejsou stěny
  walls = walls.filter(
    (w) =>
      !walls.some(
        (o) =>
          o !== w &&
          distance(o.a, o.b) > distance(w.a, w.b) &&
          insideBand(w.a, o) &&
          insideBand(w.b, o),
      ),
  );

  // přísný režim: jen tloušťky ze skladeb profilu
  const rejected: WallsFromOutlines['rejected'] = [];
  if (options.strictThickness && options.thicknessesMm.length > 0) {
    walls = walls.filter((w) => {
      if (snapThickness(w.t, options.thicknessesMm, snapTol).snapped) return true;
      rejected.push({ thicknessMm: round1(w.t), lengthMm: round1(distance(w.a, w.b)) });
      return false;
    });
  }

  // mezera, do které ústí jiná stěna, je T-styk, ne otvor
  for (const w of walls) {
    w.gaps = w.gaps.filter(
      ([g0, g1]) => !walls.some((o) => o !== w && [o.a, o.b].some((p) => inGap(p, w, g0, g1))),
    );
  }

  // 5. protažení konců do rohů a T-styků
  const moved = walls.map((w) => ({ ...w }));
  walls.forEach((w, wi) => {
    for (const end of ['a', 'b'] as const) {
      const p = w[end];
      const out = end === 'a' ? unit(sub(w.a, w.b)) : unit(sub(w.b, w.a));
      let best: { s: number; x: Vec2 } | null = null;
      walls.forEach((o, oi) => {
        if (oi === wi) return;
        const ou = unit(sub(o.b, o.a));
        if (Math.abs(cross(out, ou)) < PERPENDICULAR_SIN) return;
        const hit = lineIntersection(p, out, o.a, ou);
        if (!hit) return;
        const reach = o.t / 2 + JOIN_TOL;
        if (hit.s < -JOIN_TOL || hit.s > reach) return;
        const along = dot(sub(hit.point, o.a), ou);
        const slack = w.t / 2 + JOIN_TOL;
        if (along < -slack || along > distance(o.a, o.b) + slack) return;
        if (!best || Math.abs(hit.s) < Math.abs(best.s)) best = { s: hit.s, x: hit.point };
      });
      if (best) moved[wi]![end] = (best as { x: Vec2 }).x;
    }
  });
  walls = moved;

  // rozdělení stěn v T-stycích a kříženích
  const cuts: Vec2[][] = walls.map(() => []);
  walls.forEach((w, wi) => {
    const wu = unit(sub(w.b, w.a));
    const wl = distance(w.a, w.b);
    walls.forEach((o, oi) => {
      if (oi === wi) return;
      const ou = unit(sub(o.b, o.a));
      if (Math.abs(cross(wu, ou)) < PERPENDICULAR_SIN) return;
      const hit = lineIntersection(w.a, wu, o.a, ou);
      if (!hit) return;
      const ol = distance(o.a, o.b);
      const onO = hit.u >= -NODE_TOL && hit.u <= ol + NODE_TOL;
      if (onO && hit.s > NODE_TOL && hit.s < wl - NODE_TOL) cuts[wi]!.push(hit.point);
    });
  });

  const nodes: Vec2[] = [];
  const nodeOf = (p: Vec2) => {
    const i = nodes.findIndex((n) => distance(n, p) <= NODE_TOL);
    if (i >= 0) return i;
    nodes.push(p);
    return nodes.length - 1;
  };

  const result: WallsFromOutlines = { nodes, walls: [], gaps: [], rejected };
  walls.forEach((w, wi) => {
    const wu = unit(sub(w.b, w.a));
    const at = (p: Vec2) => dot(sub(p, w.a), wu);
    const points = [w.a, ...cuts[wi]!.sort((p, q) => at(p) - at(q)), w.b];
    const snap = snapThickness(w.t, options.thicknessesMm, snapTol);
    for (let k = 0; k + 1 < points.length; k++) {
      const p = points[k]!;
      const q = points[k + 1]!;
      if (distance(p, q) <= NODE_TOL) continue;
      const start = nodeOf(p);
      const end = nodeOf(q);
      if (start === end) continue;
      const index = result.walls.length;
      result.walls.push({
        start,
        end,
        thicknessMm: snap.value,
        measuredThicknessMm: round1(w.t),
        snapped: snap.snapped,
        confidence: snap.snapped ? 0.9 : 0.6,
      });
      const s = nodes[start]!;
      const len = distance(nodes[start]!, nodes[end]!);
      const du = unit(sub(nodes[end]!, s));
      for (const [g0, g1] of w.gaps) {
        const m = dot(sub(scale(add(g0, g1), 0.5), s), du);
        if (m <= 0 || m >= len) continue;
        const f = dot(sub(g0, s), du);
        const t = dot(sub(g1, s), du);
        result.gaps.push({
          wall: index,
          fromMm: round1(Math.min(f, t)),
          toMm: round1(Math.max(f, t)),
        });
      }
    }
  });
  return result;
}

const unit = (v: Vec2): Vec2 => scale(v, 1 / (length(v) || 1));
const round1 = (n: number) => Math.round(n * 10) / 10 + 0;

function snapThickness(t: number, list: readonly number[], tol: number) {
  let best: number | null = null;
  for (const c of list)
    if (Math.abs(c - t) <= tol && (best === null || Math.abs(c - t) < Math.abs(best - t))) best = c;
  return best === null ? { value: round1(t), snapped: false } : { value: best, snapped: true };
}

/** Bod leží v pásu stěny (mezi líci, v délce stěny). */
function insideBand(p: Vec2, w: Axis): boolean {
  const u = unit(sub(w.b, w.a));
  const along = dot(sub(p, w.a), u);
  const off = Math.abs(cross(u, sub(p, w.a)));
  return along >= -JOIN_TOL && along <= distance(w.a, w.b) + JOIN_TOL && off <= w.t / 2 + JOIN_TOL;
}

/** Konec jiné stěny ústí do mezery g0–g1 stěny w. */
function inGap(p: Vec2, w: Axis, g0: Vec2, g1: Vec2): boolean {
  const u = unit(sub(w.b, w.a));
  const lo = Math.min(dot(sub(g0, w.a), u), dot(sub(g1, w.a), u));
  const hi = Math.max(dot(sub(g0, w.a), u), dot(sub(g1, w.a), u));
  const along = dot(sub(p, w.a), u);
  const off = Math.abs(cross(u, sub(p, w.a)));
  return along >= lo - JOIN_TOL && along <= hi + JOIN_TOL && off <= w.t / 2 + JOIN_TOL;
}

/** Spojí souosé úseky stejné tloušťky; mezery do `maxGap` zapamatuje jako body na ose. */
function mergeCollinear(pieces: readonly Axis[], maxGap: number): Axis[] {
  const used = new Set<number>();
  const out: Axis[] = [];
  pieces.forEach((p, i) => {
    if (used.has(i)) return;
    const u = unit(sub(p.b, p.a));
    const group = pieces
      .map((q, j) => ({ q, j }))
      .filter(
        ({ q, j }) =>
          !used.has(j) &&
          Math.abs(q.t - p.t) <= COLLINEAR_TOL &&
          Math.abs(cross(u, unit(sub(q.b, q.a)))) <= PARALLEL_SIN &&
          Math.abs(cross(u, sub(q.a, p.a))) <= COLLINEAR_TOL &&
          Math.abs(cross(u, sub(q.b, p.a))) <= COLLINEAR_TOL,
      );
    const intervals = group
      .map(({ q }) => {
        const s0 = dot(sub(q.a, p.a), u);
        const s1 = dot(sub(q.b, p.a), u);
        return { lo: Math.min(s0, s1), hi: Math.max(s0, s1), q };
      })
      .sort((m, n) => m.lo - n.lo);
    // úseky se spojují postupně; mezera nad maxGap začne novou stěnu
    let cur: { lo: number; hi: number; members: Axis[]; gaps: [number, number][] } | null = null;
    const flush = () => {
      if (!cur) return;
      const total = cur.members.reduce((s, m) => s + distance(m.a, m.b), 0);
      const t = cur.members.reduce((s, m) => s + m.t * distance(m.a, m.b), 0) / total;
      // osa = vážený průměr odsazení úseků od přímky prvního úseku
      const off =
        cur.members.reduce(
          (s, m) => s + cross(u, sub(scale(add(m.a, m.b), 0.5), p.a)) * distance(m.a, m.b),
          0,
        ) / total;
      const n = perpLeft(u);
      const base = add(p.a, scale(n, off));
      const at = (s: number) => add(base, scale(u, s));
      out.push({
        a: at(cur.lo),
        b: at(cur.hi),
        t,
        gaps: cur.gaps.map(([g0, g1]) => [at(g0), at(g1)]),
      });
    };
    for (const iv of intervals) {
      if (cur && iv.lo <= cur.hi + 1) {
        cur.hi = Math.max(cur.hi, iv.hi);
        cur.members.push(iv.q);
      } else if (cur && iv.lo - cur.hi <= maxGap) {
        cur.gaps.push([cur.hi, iv.lo]);
        cur.hi = iv.hi;
        cur.members.push(iv.q);
      } else {
        flush();
        cur = { lo: iv.lo, hi: iv.hi, members: [iv.q], gaps: [] };
      }
    }
    flush();
    for (const { j } of group) used.add(j);
  });
  return out;
}
