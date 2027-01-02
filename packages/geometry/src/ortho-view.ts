import type { Id } from '@ed/core';
import type { VisualPatch, VisualType, Xyz } from './visual-scene';
import type { Vec2 } from './vec2';

/**
 * Rovnoběžný pohled na scénu s odstraněním neviditelných hran. Fasáda, střecha shora i část za
 * rovinou řezu jsou stejný výpočet nad stejnými plochami jako ve 3D. Souřadnice výsledku jsou mm:
 * s doprava, h nahoru.
 */
export interface OrthoFrame {
  /** Osy pohledu ve scéně: doprava, nahoru a směr pohledu od oka. */
  right: Xyz;
  up: Xyz;
  into: Xyz;
  /** Co je blíž než tahle hloubka, se odřízne (rovina řezu). */
  fromMm?: number;
  /** Co je dál, se nekreslí. */
  toMm?: number;
}
export interface OrthoLine {
  a: [number, number];
  b: [number, number];
  type: VisualType;
  sourceId: Id;
}

/** Svislý pohled směrem `look` v osách výkresu (x doprava, y dolů). */
export function sideFrame(look: Vec2): OrthoFrame {
  const n = Math.hypot(look.x, look.y);
  const [x, y] = [look.x / n, look.y / n];
  return { right: [-y, 0, x], up: [0, 1, 0], into: [x, 0, y] };
}
/** Pohled shora, nahoře na papíře je horní okraj výkresu. */
export const TOP_FRAME: OrthoFrame = { right: [1, 0, 0], up: [0, 0, -1], into: [0, -1, 0] };

type P3 = [number, number, number];
interface Tri {
  q: [P3, P3, P3];
  type: VisualType;
  sourceId: Id;
  box: [number, number, number, number];
  /** Rovina hloubky w = a·s + b·h + c. */
  a: number;
  b: number;
  c: number;
}
const dot = (a: Xyz, x: number, y: number, z: number) => a[0] * x + a[1] * y + a[2] * z;
/** Posun zkušebních bodů do stran a rezerva hloubky, mm. */
const SIDE = 0.5;
const DEEP = 3;
/** Kratší čáry na výkrese nejsou vidět. */
const SHORT = 1;
// posun mřížky, aby zaokrouhlení nepadlo na celé milimetry
const grid = (v: number, step: number) => Math.round(v / step + 0.137);

/** Ořízne mnohoúhelník na hloubku ≥ from (sign 1) nebo ≤ to (sign −1). */
function clip(q: P3[], limit: number, sign: number): P3[] {
  const d = (x: P3) => (x[2] - limit) * sign;
  return q.flatMap((x, i) => {
    const y = q[(i + 1) % q.length]!;
    const [u, v] = [d(x), d(y)];
    const out: P3[] = u >= 0 ? [x] : [];
    if (u >= 0 !== v >= 0) {
      const t = u / (u - v);
      out.push([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, limit]);
    }
    return out;
  });
}

export function orthoLines(
  patches: readonly Pick<VisualPatch, 'positions' | 'type' | 'sourceId'>[],
  f: OrthoFrame,
): OrthoLine[] {
  const tris: Tri[] = [];
  for (const { positions: v, type, sourceId } of patches)
    for (let i = 0; i < v.length; i += 9) {
      let poly = [0, 3, 6].map((k): P3 => {
        const [x, y, z] = [v[i + k]!, v[i + k + 1]!, v[i + k + 2]!];
        return [dot(f.right, x, y, z), dot(f.up, x, y, z), dot(f.into, x, y, z)];
      });
      if (f.fromMm !== undefined) poly = clip(poly, f.fromMm, 1);
      if (f.toMm !== undefined) poly = clip(poly, f.toMm, -1);
      for (let k = 2; k < poly.length; k++) {
        const t = triangle(poly[0]!, poly[k - 1]!, poly[k]!);
        if (t) tris.push({ ...t, type, sourceId });
      }
    }
  return tidy(visible(outlines(tris), tris));
}

function triangle(p: P3, q: P3, r: P3): Omit<Tri, 'type' | 'sourceId'> | null {
  const [ux, uy, uz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const [vx, vy, vz] = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
  const area = ux * vy - uy * vx;
  // plocha viděná z boku nic nezakrývá a její obrys patří sousedním plochám
  const size = Math.max(Math.abs(ux) + Math.abs(uy), Math.abs(vx) + Math.abs(vy));
  if (Math.abs(area) <= size * 0.05) return null;
  const a = (uz * vy - uy * vz) / area;
  const b = (ux * vz - uz * vx) / area;
  const c = p[2] - a * p[0] - b * p[1];
  const list = [p, q, r];
  const range = (k: 0 | 1) => list.map((x) => x[k]);
  return {
    q: area > 0 ? [p, q, r] : [p, r, q],
    box: [
      Math.min(...range(0)),
      Math.min(...range(1)),
      Math.max(...range(0)),
      Math.max(...range(1)),
    ],
    ...{ a, b, c },
  };
}

interface Edge {
  a: P3;
  b: P3;
  type: VisualType;
  sourceId: Id;
}
/**
 * Hrany skutečných ploch: v jedné rovině a jednom druhu plochy se protisměrné hrany sousedních
 * trojúhelníků vyruší, i když se dotýkají jen částí délky.
 */
function outlines(tris: readonly Tri[]): Edge[] {
  const lines = new Map<string, { u: P3; at: P3; t: Tri; events: [number, number][] }>();
  for (const t of tris) {
    // omítka, obklad a fasáda jedné stěny nejsou na výkrese hranou
    const kind = ['facade', 'wall', 'tile'].includes(t.type) ? 'wall' : t.type;
    const plane = [kind, grid(t.a, 0.002), grid(t.b, 0.002), grid(t.c, 2)].join();
    t.q.forEach((p, i) => {
      const q = t.q[(i + 1) % 3]!;
      const length = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      if (length < 0.01) return;
      let u = [0, 1, 2].map((k) => (q[k]! - p[k]!) / length) as P3;
      const first = u.find((x) => Math.abs(x) > 1e-4)!;
      if (first < 0) u = u.map((x) => -x) as P3;
      const at = (x: P3) => x[0] * u[0] + x[1] * u[1] + x[2] * u[2];
      const foot = p.map((x, k) => x - u[k]! * at(p)) as P3;
      const key = `${plane}|${u.map((x) => grid(x, 0.001)).join()}|${foot.map((x) => grid(x, 2)).join()}`;
      const row = lines.get(key) ?? { u, at: foot, t, events: [] };
      lines.set(key, row);
      row.events.push([at(p), 1], [at(q), -1]);
    });
  }
  const out: Edge[] = [];
  for (const { u, at, t, events } of lines.values()) {
    events.sort((x, y) => x[0] - y[0]);
    let net = 0;
    for (let i = 0; i < events.length - 1; i++) {
      // směr po úsečce přičítá, proti ní odečítá
      net += events[i]![1];
      const [from, to] = [events[i]![0], events[i + 1]![0]];
      if (!net || to - from < 0.5) continue;
      const point = (k: number) => at.map((x, j) => x + u[j]! * k) as P3;
      out.push({ a: point(from), b: point(to), type: t.type, sourceId: t.sourceId });
    }
  }
  return out;
}

function visible(edges: readonly Edge[], tris: readonly Tri[]): OrthoLine[] {
  const out: OrthoLine[] = [];
  const order = [...tris].sort((x, y) => x.box[0] - y.box[0]);
  for (const e of edges) {
    const d: P3 = [e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]];
    const length = Math.hypot(d[0], d[1]);
    if (length < SHORT) continue;
    const side = [(-d[1] / length) * SIDE, (d[0] / length) * SIDE] as const;
    const box = [
      Math.min(e.a[0], e.b[0]) - SIDE,
      Math.min(e.a[1], e.b[1]) - SIDE,
      Math.max(e.a[0], e.b[0]) + SIDE,
      Math.max(e.a[1], e.b[1]) + SIDE,
    ] as const;
    const hidden: [number, number][][] = [[], []];
    for (const t of order) {
      if (t.box[0] > box[2]) break;
      if (t.box[2] < box[0] || t.box[1] > box[3] || t.box[3] < box[1]) continue;
      // zakryté je jen to, co je zakryté z obou stran čáry, jinak jde o obrys
      for (const k of [0, 1] as const) {
        const span = covered(e.a, d, t, side[0] * (k ? -1 : 1), side[1] * (k ? -1 : 1));
        if (span) hidden[k]!.push(span);
      }
    }
    const [h0, h1] = hidden.map(union) as [[number, number][], [number, number][]];
    const both = union(
      h0.flatMap(([a, b]) =>
        h1.flatMap(([c, x]) =>
          Math.min(b, x) > Math.max(a, c)
            ? [[Math.max(a, c), Math.min(b, x)] as [number, number]]
            : [],
        ),
      ),
    );
    let from = 0;
    for (const [a, b] of [...both, [1, 1] as const]) {
      if ((a - from) * length >= SHORT) {
        const at = (k: number): [number, number] => [e.a[0] + d[0] * k, e.a[1] + d[1] * k];
        out.push({ a: at(from), b: at(a), type: e.type, sourceId: e.sourceId });
      }
      from = Math.max(from, b);
    }
  }
  return out;
}
/** Část úsečky a + d·k za trojúhelníkem, jako rozsah k. */
function covered(a: P3, d: P3, t: Tri, ds: number, dh: number): [number, number] | null {
  let [lo, hi] = [0, 1];
  const need = (at0: number, slope: number) => {
    // at0 + slope·k > 0
    if (Math.abs(slope) < 1e-12) {
      if (at0 <= 0) hi = -1;
    } else if (slope > 0) lo = Math.max(lo, -at0 / slope);
    else hi = Math.min(hi, -at0 / slope);
  };
  const [s, h] = [a[0] + ds, a[1] + dh];
  for (let i = 0; i < 3 && hi > lo; i++) {
    const p = t.q[i]!;
    const q = t.q[(i + 1) % 3]!;
    const [ex, ey] = [q[0] - p[0], q[1] - p[1]];
    need(ex * (h - p[1]) - ey * (s - p[0]), ex * d[1] - ey * d[0]);
  }
  if (hi > lo) need(a[2] - DEEP - (t.a * s + t.b * h + t.c), d[2] - t.a * d[0] - t.b * d[1]);
  return hi - lo > 1e-9 ? [lo, hi] : null;
}
function union(list: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1] + 1e-6) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Spojí navazující a překrývající se čáry, aby tiskárna ani CAD nekreslily stejnou hranu víckrát. */
function tidy(lines: readonly OrthoLine[]): OrthoLine[] {
  const rows = new Map<
    string,
    { u: [number, number]; at: [number, number]; l: OrthoLine; spans: [number, number][] }
  >();
  for (const l of lines) {
    const length = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
    let u: [number, number] = [(l.b[0] - l.a[0]) / length, (l.b[1] - l.a[1]) / length];
    if (u[0] < -1e-4 || (Math.abs(u[0]) <= 1e-4 && u[1] < 0)) u = [-u[0], -u[1]];
    const t = (q: [number, number]) => q[0] * u[0] + q[1] * u[1];
    const off = l.a[1] * u[0] - l.a[0] * u[1];
    const key = [grid(u[0], 0.002), grid(u[1], 0.002), grid(off, 2)].join();
    const at: [number, number] = [-u[1] * off, u[0] * off];
    const row = rows.get(key) ?? { u, at, l, spans: [] };
    rows.set(key, row);
    row.spans.push([Math.min(t(l.a), t(l.b)) - 0.3, Math.max(t(l.a), t(l.b)) + 0.3]);
  }
  return [...rows.values()].flatMap(({ u, at, l, spans }) =>
    union(spans).map(([from, to]) => {
      const point = (k: number): [number, number] => [at[0] + u[0] * k, at[1] + u[1] * k];
      return { ...l, a: point(from + 0.3), b: point(to - 0.3) };
    }),
  );
}
