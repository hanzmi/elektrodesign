import { type Vec2, pointInPolygon, signedArea } from '@ed/geometry';
import { visible } from './lighting-model';

/**
 * Osvětlení místnosti s odrazy: přímé světlo zdrojů (křivka svítivosti nebo úhel), odrazy mezi
 * plochami radiozitou, zakrytí nábytkem, denní světlo oblohou CIE a oslnění UGR.
 * Plochy odrážejí rozptýleně, lesk ani barvy model nemá. Délky jsou v mm, výstup v luxech.
 */

export interface LightCurve {
  /** Roviny C podle EULUMDAT: C90 leží v podélné ose svítidla. */
  cAngles: number[];
  gammaAngles: number[];
  /** cd na 1000 lm toku svítidla: [rovina C][gama]. */
  candelas: number[][];
}

export interface LightSource {
  a: Vec2;
  /** Konec pásku; u svítidla stejný bod. */
  b: Vec2;
  z: number;
  flux: number;
  beam: number;
  /** Míří ke stropu (nepřímé světlo). */
  up?: boolean | undefined;
  curve?: LightCurve | null | undefined;
  /** Směr podélné osy svítidla, °. */
  rotationDeg?: number | undefined;
}

/** Kvádr na podlaze (nábytek). */
export interface LightBox {
  x: number;
  y: number;
  w: number;
  d: number;
  /** Horní hrana nad podlahou. */
  h: number;
  /** Spodní hrana zavěšeného kusu; chybí = stojí na podlaze. */
  base?: number;
}
export interface LightWindow {
  a: Vec2;
  b: Vec2;
  sillMm: number;
  headMm: number;
}
export interface LightRoom {
  poly: Vec2[];
  heightMm: number;
  /** Činitel odrazu 0–1. */
  reflectance: { ceiling: number; walls: number; floor: number; furniture: number };
  boxes: LightBox[];
  /** Zasklené otvory; dovnitř nic neodrážejí. */
  windows: LightWindow[];
}

type V3 = readonly [number, number, number];
interface Patch {
  p: V3;
  n: V3;
  /** m² */
  area: number;
  rho: number;
}
export interface LightPoint {
  x: number;
  y: number;
  z: number;
  n: V3;
}

const RAD = Math.PI / 180;
/** Víc ploch výpočet zpomalí se čtvercem, přesnost už znatelně nezlepší. */
const MAX_PATCHES = 700;
const BOUNCES = 60;

/** Svítivost v cd na 1 lm ve směru (C, gama) ve stupních. */
export function curveIntensity(c: LightCurve, cDeg: number, gammaDeg: number): number {
  const g = c.gammaAngles;
  if (gammaDeg < g[0]! || gammaDeg > g.at(-1)!) return 0;
  let k = 1;
  while (k < g.length - 1 && g[k]! < gammaDeg) k++;
  const tg = (gammaDeg - g[k - 1]!) / (g[k]! - g[k - 1]!);
  const row = (i: number) => c.candelas[i]![k - 1]! * (1 - tg) + c.candelas[i]![k]! * tg;
  const n = c.cAngles.length;
  if (n === 1) return row(0) / 1000;
  const a = ((cDeg % 360) + 360) % 360;
  let i = c.cAngles.findIndex((v) => v > a);
  if (i < 0) i = n;
  const lo = (i - 1 + n) % n;
  const hi = i % n;
  const from = c.cAngles[lo]! - (i === 0 ? 360 : 0);
  const to = c.cAngles[hi]! + (i === n ? 360 : 0);
  const tc = (a - from) / (to - from);
  return (row(lo) * (1 - tc) + row(hi) * tc) / 1000;
}

/** Svítivost zdroje na 1 lm ve směru jednotkového vektoru. */
export function sourceIntensity(s: LightSource): (d: V3) => number {
  const flip = s.up ? 1 : -1;
  if (!s.curve) {
    const n = s.beam === 180 ? 0 : Math.log(0.5) / Math.log(Math.cos((s.beam * Math.PI) / 360));
    const top = (n + 1) / (2 * Math.PI);
    return ([, , z]) => (z * flip <= 0 ? 0 : top * (z * flip) ** n);
  }
  const curve = s.curve;
  const axis = (s.rotationDeg ?? 0) * RAD;
  const u: Vec2 = { x: Math.cos(axis), y: Math.sin(axis) };
  return ([x, y, z]) => {
    const along = x * u.x + y * u.y;
    const across = x * u.y - y * u.x;
    const c = Math.atan2(along, across) / RAD;
    return curveIntensity(curve, c, Math.acos(Math.min(1, Math.max(-1, z * flip))) / RAD);
  };
}

/** Střed dílku úsečky zdroje; počet podle délky. */
function samples(s: LightSource): V3[] {
  const length = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  const n = Math.max(1, Math.min(160, Math.ceil(length / 100)));
  return Array.from({ length: n }, (_, i) => {
    const t = (i + 0.5) / n;
    return [s.a.x + (s.b.x - s.a.x) * t, s.a.y + (s.b.y - s.a.y) * t, s.z] as const;
  });
}

/** Protíná úsečka vnitřek kvádru? Dotyk stěny nevadí. */
function hitsBox(a: V3, b: V3, q: LightBox): boolean {
  let from = 0;
  let to = 1;
  const lo = [q.x, q.y, q.base ?? -1];
  const hi = [q.x + q.w, q.y + q.d, q.h];
  for (let i = 0; i < 3; i++) {
    const d = b[i]! - a[i]!;
    if (Math.abs(d) < 1e-9) {
      if (a[i]! <= lo[i]! || a[i]! >= hi[i]!) return false;
      continue;
    }
    const t1 = (lo[i]! - a[i]!) / d;
    const t2 = (hi[i]! - a[i]!) / d;
    from = Math.max(from, Math.min(t1, t2));
    to = Math.min(to, Math.max(t1, t2));
    if (to - from < 1e-6) return false;
  }
  return true;
}

export interface LightModel {
  /** Přímá osvětlenost v bodech, lx. */
  direct(s: LightSource, points: readonly LightPoint[]): Float64Array;
  /** Osvětlenost z odrazů v bodech, lx. */
  indirect(s: LightSource, points: readonly LightPoint[]): Float64Array;
  /** Činitel denní osvětlenosti v bodech, % (rovnoměrně zatažená obloha CIE). */
  daylight(points: readonly LightPoint[], opts: DaylightOptions): Float64Array;
  /** Přímé i odražené světlo více zdrojů najednou; výměna mezi plochami se počítá jednou. */
  total(list: readonly LightSource[], points: readonly LightPoint[]): Float64Array[];
  /** Tok pohlcený všemi plochami; v uzavřené místnosti se rovná toku zdroje. */
  absorbed(s: LightSource): number;
  /** Je mezi body volno (stěny i nábytek)? */
  free(a: V3, b: V3): boolean;
  patches: number;
}
export interface DaylightOptions {
  /** Propustnost okna 0–1 včetně rámu a znečištění. */
  transmission: number;
  /** Činitel odrazu terénu před oknem 0–1. */
  ground: number;
}

export function lightModel(room: LightRoom): LightModel {
  const { poly, heightMm: H, boxes } = room;
  const sign = Math.sign(signedArea(poly));
  const convex = poly.every((v, i) => {
    const a = poly[(i + 1) % poly.length]!;
    const b = poly[(i + 2) % poly.length]!;
    return ((a.x - v.x) * (b.y - a.y) - (a.y - v.y) * (b.x - a.x)) * sign >= 0;
  });
  const free = (a: V3, b: V3): boolean =>
    (convex || visible({ x: a[0], y: a[1] }, { x: b[0], y: b[1] }, poly)) &&
    !boxes.some((q) => hitsBox(a, b, q));

  // ------------------------------------------------------------- plochy
  const floorArea = Math.abs(signedArea(poly)) / 1e6;
  const perimeter = poly.reduce((sum, v, i) => {
    const w = poly[(i + 1) % poly.length]!;
    return sum + Math.hypot(w.x - v.x, w.y - v.y);
  }, 0);
  const boxArea = boxes.reduce(
    (s, q) => s + (q.w * q.d + 2 * (q.w + q.d) * (q.h - (q.base ?? 0))) / 1e6,
    0,
  );
  const total = 2 * floorArea + (perimeter * H) / 1e6 + boxArea;
  const cell = Math.max(250, Math.sqrt(total / MAX_PATCHES) * 1000);
  const patches: Patch[] = [];
  const standing = boxes.filter((q) => !q.base);
  const plane = (z: number, up: 1 | -1, rho: number) => {
    const xs = poly.map((v) => v.x);
    const ys = poly.map((v) => v.y);
    const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const nx = Math.max(1, Math.round((x1 - x0) / cell));
    const ny = Math.max(1, Math.round((y1 - y0) / cell));
    const own: V3[] = [];
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const x = x0 + ((i + 0.5) * (x1 - x0)) / nx;
        const y = y0 + ((j + 0.5) * (y1 - y0)) / ny;
        if (!pointInPolygon({ x, y }, poly)) continue;
        // podlahu pod nábytkem nahrazuje jeho horní plocha
        if (up === 1 && standing.some((q) => x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.d))
          continue;
        own.push([x, y, z]);
      }
    const covered = up === 1 ? standing.reduce((s, q) => s + (q.w * q.d) / 1e6, 0) : 0;
    const area = Math.max(0, floorArea - covered) / (own.length || 1);
    for (const p of own) patches.push({ p, n: [0, 0, up], area, rho });
  };
  plane(0, 1, room.reflectance.floor);
  plane(H, -1, room.reflectance.ceiling);
  const face = (
    a: Vec2,
    b: Vec2,
    z0: number,
    z1: number,
    n: V3,
    rho: (x: number, z: number) => number,
  ) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1 || z1 - z0 < 1) return;
    const nx = Math.max(1, Math.round(length / cell));
    const nz = Math.max(1, Math.round((z1 - z0) / cell));
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        const t = (i + 0.5) / nx;
        const z = z0 + ((j + 0.5) * (z1 - z0)) / nz;
        patches.push({
          p: [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, z],
          n,
          area: (length * (z1 - z0)) / nx / nz / 1e6,
          rho: rho(t * length, z),
        });
      }
  };
  const inward = (a: Vec2, b: Vec2): V3 => {
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return [(-(b.y - a.y) / l) * sign, ((b.x - a.x) / l) * sign, 0];
  };
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    const spans = room.windows.flatMap((w) => {
      const off = (p: Vec2) => Math.abs((p.x - a.x) * u.y - (p.y - a.y) * u.x);
      const at = (p: Vec2) => (p.x - a.x) * u.x + (p.y - a.y) * u.y;
      if (off(w.a) > 5 || off(w.b) > 5) return [];
      const [s, e] = [Math.min(at(w.a), at(w.b)), Math.max(at(w.a), at(w.b))];
      return e > 0 && s < l ? [{ s, e, w }] : [];
    });
    face(a, b, 0, H, inward(a, b), (x, z) =>
      spans.some(({ s, e, w }) => x > s && x < e && z > w.sillMm && z < w.headMm)
        ? 0
        : room.reflectance.walls,
    );
  });
  for (const q of boxes) {
    const rho = () => room.reflectance.furniture;
    const c = [
      { x: q.x, y: q.y },
      { x: q.x + q.w, y: q.y },
      { x: q.x + q.w, y: q.y + q.d },
      { x: q.x, y: q.y + q.d },
    ] as const;
    face(c[0], c[1], q.base ?? 0, q.h, [0, -1, 0], rho);
    face(c[1], c[2], q.base ?? 0, q.h, [1, 0, 0], rho);
    face(c[2], c[3], q.base ?? 0, q.h, [0, 1, 0], rho);
    face(c[3], c[0], q.base ?? 0, q.h, [-1, 0, 0], rho);
    const nx = Math.max(1, Math.round(q.w / cell));
    const ny = Math.max(1, Math.round(q.d / cell));
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++)
        patches.push({
          p: [q.x + ((i + 0.5) * q.w) / nx, q.y + ((j + 0.5) * q.d) / ny, q.h],
          n: [0, 0, 1],
          area: (q.w * q.d) / nx / ny / 1e6,
          rho: rho(),
        });
  }
  const N = patches.length;
  /** Bod těsně před plochou, aby si nestínila sama. */
  const lift = (p: V3, n: V3): V3 => [p[0] + n[0], p[1] + n[1], p[2] + n[2]];
  const front = patches.map((k) => lift(k.p, k.n));

  /** cosi·cosj / (π r²) v 1/m²; 0 = plochy na sebe nevidí. */
  const kernel = (p: V3, n: V3, j: number, area: number): number => {
    const q = patches[j]!;
    const dx = (q.p[0] - p[0]) / 1000;
    const dy = (q.p[1] - p[1]) / 1000;
    const dz = (q.p[2] - p[2]) / 1000;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 < 1e-9) return 0;
    const ci = dx * n[0] + dy * n[1] + dz * n[2];
    const cj = -(dx * q.n[0] + dy * q.n[1] + dz * q.n[2]);
    if (ci <= 1e-9 || cj <= 1e-9 || !free(lift(p, n), front[j]!)) return 0;
    return (ci * cj) / r2 / (Math.PI * r2 + area);
  };

  // ------------------------------------------------------------- odrazy
  let exchange: Float64Array | null = null;
  /** Souměrná matice výměny A·F, vyvážená tak, aby se žádný tok neztratil. */
  const matrix = (): Float64Array => {
    if (exchange) return exchange;
    const m = new Float64Array(N * N);
    for (let i = 0; i < N; i++)
      for (let j = i + 1; j < N; j++) {
        const a = patches[i]!;
        const b = patches[j]!;
        const v = kernel(a.p, a.n, j, Math.sqrt(a.area * b.area)) * a.area * b.area;
        m[i * N + j] = v;
        m[j * N + i] = v;
      }
    const x = new Float64Array(N).fill(1);
    for (let k = 0; k < 30; k++)
      for (let i = 0; i < N; i++) {
        let sum = 0;
        for (let j = 0; j < N; j++) sum += m[i * N + j]! * x[j]!;
        if (sum > 0) x[i] = Math.sqrt((x[i]! * patches[i]!.area) / sum);
      }
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) m[i * N + j]! *= x[i]! * x[j]!;
    return (exchange = m);
  };
  /** Osvětlenost ploch včetně odrazů z přímé osvětlenosti. */
  const bounce = (first: Float64Array): Float64Array => {
    const m = matrix();
    let e = first.slice();
    for (let k = 0; k < BOUNCES; k++) {
      const next = first.slice();
      let change = 0;
      for (let i = 0; i < N; i++) {
        let sum = 0;
        for (let j = 0; j < N; j++) sum += m[i * N + j]! * patches[j]!.rho * e[j]!;
        next[i]! += sum / patches[i]!.area;
        change = Math.max(change, Math.abs(next[i]! - e[i]!));
      }
      e = next;
      if (change < 1e-3) break;
    }
    return e;
  };

  const direct = (s: LightSource, points: readonly LightPoint[]): Float64Array => {
    const at = samples(s);
    const intensity = sourceIntensity(s);
    const out = new Float64Array(points.length);
    points.forEach((q, i) => {
      const p = lift([q.x, q.y, q.z], q.n);
      for (const o of at) {
        const dx = (o[0] - q.x) / 1000;
        const dy = (o[1] - q.y) / 1000;
        const dz = (o[2] - q.z) / 1000;
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 < 1e-6) continue;
        const r = Math.sqrt(r2);
        const cos = (dx * q.n[0] + dy * q.n[1] + dz * q.n[2]) / r;
        if (cos <= 0) continue;
        const cd = intensity([-dx / r, -dy / r, -dz / r]);
        if (cd > 0 && free(o, p)) out[i]! += ((s.flux / at.length) * cd * cos) / r2;
      }
    });
    return out;
  };
  const facing = patches.map((k): LightPoint => ({ x: k.p[0], y: k.p[1], z: k.p[2], n: k.n }));
  /** Součet přes plochy srovná na tok zdroje: střed plochy u blízké lampy průměr nevystihne. */
  const onPatches = (s: LightSource): Float64Array => {
    const e = direct(s, facing);
    const sum = e.reduce((v, x, i) => v + x * patches[i]!.area, 0);
    return sum > 0 ? e.map((x) => (x * s.flux) / sum) : e;
  };
  const cache = new WeakMap<LightSource, Float64Array>();
  const solved = (s: LightSource): Float64Array => {
    const known = cache.get(s);
    if (known) return known;
    const e = bounce(onPatches(s));
    cache.set(s, e);
    return e;
  };
  /** Světlo odražené plochami do bodů. */
  const gatherAll = (list: readonly Float64Array[], points: readonly LightPoint[]) => {
    const out = list.map(() => new Float64Array(points.length));
    points.forEach((q, i) => {
      let weight = 0;
      for (let j = 0; j < N; j++) {
        const k = kernel([q.x, q.y, q.z], q.n, j, patches[j]!.area) * patches[j]!.area;
        if (!k) continue;
        weight += k;
        list.forEach((e, n) => (out[n]![i]! += k * patches[j]!.rho * e[j]!));
      }
      // plochy uzavírají celý poloprostor, součet úhlových podílů je proto 1
      for (const o of out) o[i] = weight > 0 ? o[i]! / weight : 0;
    });
    return out;
  };
  const gather = (e: Float64Array, points: readonly LightPoint[]) => gatherAll([e], points)[0]!;

  /** Přímé světlo oblohy a terénu okny, podíl venkovní vodorovné osvětlenosti. */
  const sky = (points: readonly LightPoint[], opts: DaylightOptions): Float64Array => {
    const cells = room.windows.flatMap((w) => {
      const length = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      const high = Math.min(H, w.headMm) - w.sillMm;
      if (length < 1 || high < 1) return [];
      const nx = Math.min(120, Math.max(4, Math.ceil(length / 100)));
      const nz = Math.min(60, Math.max(4, Math.ceil(high / 100)));
      return Array.from({ length: nx * nz }, (_, i) => {
        const t = ((i % nx) + 0.5) / nx;
        return {
          p: [
            w.a.x + (w.b.x - w.a.x) * t,
            w.a.y + (w.b.y - w.a.y) * t,
            w.sillMm + ((Math.floor(i / nx) + 0.5) * high) / nz,
          ] as const,
          n: [(w.b.y - w.a.y) / length, -(w.b.x - w.a.x) / length] as const,
          area: (length * high) / nx / nz / 1e6,
        };
      });
    });
    return Float64Array.from(points, (q) => {
      let sum = 0;
      const p = lift([q.x, q.y, q.z], q.n);
      for (const c of cells) {
        const dx = (c.p[0] - q.x) / 1000;
        const dy = (c.p[1] - q.y) / 1000;
        const dz = (c.p[2] - q.z) / 1000;
        const r2 = dx * dx + dy * dy + dz * dz;
        const r = Math.sqrt(r2);
        const cos = (dx * q.n[0] + dy * q.n[1] + dz * q.n[2]) / r;
        const out = Math.abs(dx * c.n[0] + dy * c.n[1]) / r;
        if (r < 1e-3 || cos <= 0 || out <= 1e-9) continue;
        // bod okna kousek dovnitř, ať ho nezakryje vlastní stěna
        const inside: V3 = [
          c.p[0] - Math.sign(dx * c.n[0] + dy * c.n[1]) * c.n[0],
          c.p[1] - Math.sign(dx * c.n[0] + dy * c.n[1]) * c.n[1],
          c.p[2],
        ];
        if (!free(p, inside)) continue;
        // L(γ) = Lz (1 + 2 sin γ) / 3 a vodorovná osvětlenost venku E = 7π Lz / 9
        const up = dz / r;
        const luminance = up >= 0 ? (3 * (1 + 2 * up)) / (7 * Math.PI) : opts.ground / Math.PI;
        sum += (luminance * cos * out * c.area) / r2;
      }
      return sum * opts.transmission;
    });
  };

  return {
    patches: N,
    free,
    direct,
    indirect: (s, points) => gather(solved(s), points),
    total(list, points) {
      const rest = gatherAll(list.map(solved), points);
      return list.map((s, n) => direct(s, points).map((v, i) => v + rest[n]![i]!));
    },
    absorbed: (s) =>
      solved(s).reduce((v, e, i) => v + e * patches[i]!.area * (1 - patches[i]!.rho), 0),
    daylight(points, opts) {
      const near = sky(points, opts);
      const rest = gather(bounce(sky(facing, opts)), points);
      return near.map((v, i) => (v + rest[i]!) * 100);
    },
  };
}

/** Rovnoměrnost U₀ = nejmenší / průměrná osvětlenost; bez světla null. */
export function uniformity(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  return avg > 0 ? Math.min(...values) / avg : null;
}

export interface GlareSource {
  x: number;
  y: number;
  z: number;
  /** Svítivost směrem k oku, cd. */
  candela: number;
  /** Průmět svítící plochy do směru k oku, m². */
  area: number;
}
/**
 * UGR podle CIE 117: 8·log10(0,25/Lb · Σ L²ω/p²) s činitelem polohy podle Gutha.
 * `background` je nepřímá osvětlenost oka, lx. Bez zdroje v zorném poli vrací null.
 */
export function ugr(
  eye: { x: number; y: number; z: number; directionDeg: number },
  sources: readonly GlareSource[],
  background: number,
): number | null {
  if (!(background > 0)) return null;
  const view = [Math.cos(eye.directionDeg * RAD), Math.sin(eye.directionDeg * RAD)] as const;
  let sum = 0;
  for (const s of sources) {
    const dx = (s.x - eye.x) / 1000;
    const dy = (s.y - eye.y) / 1000;
    const dz = (s.z - eye.z) / 1000;
    const ahead = dx * view[0] + dy * view[1];
    if (ahead <= 0 || s.candela <= 0 || s.area <= 0) continue;
    const side = dx * view[1] - dy * view[0];
    const r2 = dx * dx + dy * dy + dz * dz;
    // α = odklon od svislice v rovině kolmé na pohled, β = úhel od směru pohledu
    const alpha = Math.atan2(Math.abs(side), Math.abs(dz)) / RAD;
    const beta = Math.acos(Math.min(1, ahead / Math.sqrt(r2))) / RAD;
    const p = Math.exp(
      (35.2 - 0.31889 * alpha - 1.22 * Math.exp((-2 * alpha) / 9)) * 1e-3 * beta +
        (21 + 0.26667 * alpha - 0.002963 * alpha * alpha) * 1e-5 * beta * beta,
    );
    sum += (s.candela / s.area) ** 2 * (s.area / r2) * p ** -2;
  }
  return sum > 0 ? 8 * Math.log10(((0.25 * Math.PI) / background) * sum) : null;
}

/** Vzdálenost bodu od nejbližší stěny, mm. */
export function wallDistance(p: Vec2, poly: readonly Vec2[]): number {
  return Math.min(
    ...poly.map((a, i) => {
      const b = poly[(i + 1) % poly.length]!;
      const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = l2 ? ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2 : 0;
      const k = Math.min(1, Math.max(0, t));
      return Math.hypot(p.x - a.x - k * (b.x - a.x), p.y - a.y - k * (b.y - a.y));
    }),
  );
}

export interface GlareLight {
  source: LightSource;
  /** Podíl plného výkonu 0–1. */
  ratio: number;
  /** Svítící plocha ze souboru svítidla; bez ní UGR spočítat nejde. */
  luminous: { lengthMm: number; widthMm: number } | null;
}
export interface GlareResult {
  /** Nejvyšší UGR ze všech míst a směrů pohledu; null = nikde žádný zdroj nesvítí do očí. */
  max: number | null;
  at: { x: number; y: number; directionDeg: number } | null;
  /** Svítidla bez svítící plochy. Je-li jich víc než 0, UGR se nepočítá. */
  missing: number;
}
/** Nejhorší UGR v síti míst ve výšce očí a ve čtyřech směrech podél místnosti. */
export function roomGlare(
  model: LightModel,
  poly: readonly Vec2[],
  lights: readonly GlareLight[],
  eyeMm: number,
): GlareResult {
  const on = lights.filter((l) => l.ratio > 0);
  const missing = on.filter((l) => !l.luminous).length;
  if (missing || on.length === 0) return { max: null, at: null, missing };
  const xs = poly.map((v) => v.x);
  const ys = poly.map((v) => v.y);
  const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const axis = Math.atan2(poly[1]!.y - poly[0]!.y, poly[1]!.x - poly[0]!.x) / RAD;
  const eyes: LightPoint[] = [];
  const directions: number[] = [];
  const N = 6;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const p = { x: x0 + ((i + 0.5) * (x1 - x0)) / N, y: y0 + ((j + 0.5) * (y1 - y0)) / N };
      if (!pointInPolygon(p, poly as Vec2[])) continue;
      for (const turn of [0, 90, 180, 270]) {
        const a = (axis + turn) * RAD;
        eyes.push({ ...p, z: eyeMm, n: [Math.cos(a), Math.sin(a), 0] });
        directions.push(axis + turn);
      }
    }
  const background = new Float64Array(eyes.length);
  const parts = on.map((l) => {
    model.indirect(l.source, eyes).forEach((v, i) => (background[i]! += v * l.ratio));
    return { l, intensity: sourceIntensity(l.source) };
  });
  let best: GlareResult = { max: null, at: null, missing: 0 };
  eyes.forEach((e, i) => {
    const sources = parts.flatMap(({ l, intensity }): GlareSource[] => {
      const x = (l.source.a.x + l.source.b.x) / 2;
      const y = (l.source.a.y + l.source.b.y) / 2;
      const d = [e.x - x, e.y - y, e.z - l.source.z] as const;
      const r = Math.hypot(...d);
      if (r < 1 || !model.free([x, y, l.source.z], [e.x, e.y, e.z])) return [];
      const candela = intensity([d[0] / r, d[1] / r, d[2] / r]) * l.source.flux * l.ratio;
      const flat = (l.luminous!.lengthMm * l.luminous!.widthMm) / 1e6;
      return [{ x, y, z: l.source.z, candela, area: (flat * Math.abs(d[2])) / r }];
    });
    const v = ugr({ ...e, directionDeg: directions[i]! }, sources, background[i]!);
    if (v !== null && (best.max === null || v > best.max))
      best = { max: v, at: { x: e.x, y: e.y, directionDeg: directions[i]! }, missing: 0 };
  });
  return best;
}
