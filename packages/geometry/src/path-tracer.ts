/**
 * Sledování cest pro kvalitní obrázek. Čistý výpočet bez prohlížeče: stejná scéna, kamera a počet
 * vzorků dají stejný obraz bez ohledu na to, na kolik dlaždic a vláken se práce rozdělí.
 *
 * Jednotky jsou metry, cd/m², cd a lx. Výsledek je obraz, ne výpočet osvětlení: lesk, sklo i
 * obloha jsou zjednodušené, proto se z něj luxy nečtou.
 */
export interface TraceTexture {
  width: number;
  height: number;
  /** RGBA po 8 bitech. */
  data: Uint8Array | Uint8ClampedArray;
}
export interface TraceMaterial {
  /** Lineárně, 0 až 1. */
  color: readonly [number, number, number];
  opacity: number;
  roughness: number;
  metalness: number;
  texture: number | null;
  normal: number | null;
  /** Tenké sklo: odráží podle úhlu, jinak propouští rovně. */
  glass: boolean;
  /** Vlastní jas, cd/m². Je jen vidět; osvětluje světlo v `lights`. */
  emission?: readonly [number, number, number];
}
export interface TraceLight {
  position: readonly [number, number, number];
  /** Směr osy kužele, jednotkový. */
  direction: readonly [number, number, number];
  /** Kosiny polovičních úhlů; −1 = svítí všemi směry. */
  cosInner: number;
  cosOuter: number;
  /** cd po složkách. */
  candela: readonly [number, number, number];
  /** Poloměr svítící plochy v m, dělá měkký stín. */
  radius: number;
}
export interface TraceScene {
  /** 9 čísel na trojúhelník. */
  positions: Float32Array;
  normals: Float32Array;
  /** 6 čísel na trojúhelník. */
  uvs: Float32Array;
  /** Materiál trojúhelníku. */
  material: Uint16Array;
  materials: TraceMaterial[];
  textures: TraceTexture[];
  lights: TraceLight[];
  /** Směr ke Slunci a osvětlenost kolmé plochy. */
  sun: { direction: readonly [number, number, number]; lux: number } | null;
  /** Osvětlenost vodorovné plochy oblohou, lx. */
  skyLux: number;
}
export interface TraceCamera {
  position: readonly [number, number, number];
  target: readonly [number, number, number];
  /** Svislý zorný úhel. */
  fovDeg: number;
}
export interface TraceTile {
  x: number;
  y: number;
  width: number;
  height: number;
  /** První vzorek a počet vzorků, které dlaždice přidá. */
  from: number;
  samples: number;
}
/**
 * Kanály filmu: barva, odrazivost, normála a vzdálenost prvního pevného povrchu a druhá mocnina
 * osvětlení, ze které odšumění pozná, jak moc bodu věřit.
 */
export const FILM_CHANNELS = 11;

const LEAF = 4;
/** Poloviční úhel slunečního kotouče, 0,267°. */
const SUN_RADIUS = 0.00465;
const EPS = 1e-4;

const SRGB = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

/** Strom obálek: uzel má 6 mezí, list ukazuje na souvislý úsek pořadí trojúhelníků. */
function buildBvh(pos: Float32Array) {
  const n = pos.length / 9;
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  const box = new Float32Array(n * 6);
  const mid = new Float32Array(n * 3);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [pos[i * 9 + k]!, pos[i * 9 + 3 + k]!, pos[i * 9 + 6 + k]!];
      box[i * 6 + k] = Math.min(a, b, c);
      box[i * 6 + 3 + k] = Math.max(a, b, c);
      mid[i * 3 + k] = (box[i * 6 + k]! + box[i * 6 + 3 + k]!) / 2;
    }
  const bounds = new Float32Array(Math.max(1, 2 * n) * 6);
  // list: počet > 0 a první trojúhelník; vnitřní uzel: počet 0 a pravý potomek (levý je hned za ním)
  const info = new Uint32Array(Math.max(1, 2 * n) * 2);
  let used = 0;
  const BINS = 12;
  const counts = new Uint32Array(BINS);
  const binBox = new Float32Array(BINS * 6);
  const areaOf = (b: Float32Array, o: number) => {
    const [x, y, z] = [b[o + 3]! - b[o]!, b[o + 4]! - b[o + 1]!, b[o + 5]! - b[o + 2]!];
    return x < 0 ? 0 : x * y + y * z + z * x;
  };
  const clear = (b: Float32Array, o: number) => {
    b.fill(Infinity, o, o + 3);
    b.fill(-Infinity, o + 3, o + 6);
  };
  const grow = (b: Float32Array, o: number, s: Float32Array, q: number) => {
    for (let k = 0; k < 3; k++) {
      if (s[q + k]! < b[o + k]!) b[o + k] = s[q + k]!;
      if (s[q + 3 + k]! > b[o + 3 + k]!) b[o + 3 + k] = s[q + 3 + k]!;
    }
  };
  const acc = new Float32Array(6);
  const right = new Float32Array(BINS);
  const build = (from: number, to: number): number => {
    const node = used++;
    clear(bounds, node * 6);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) {
      const t = order[i]!;
      grow(bounds, node * 6, box, t * 6);
      for (let k = 0; k < 3; k++) {
        const m = mid[t * 3 + k]!;
        if (m < lo[k]!) lo[k] = m;
        if (m > hi[k]!) hi[k] = m;
      }
    }
    const count = to - from;
    let best = count <= LEAF ? 0 : Infinity;
    let axis = -1;
    let cut = 0;
    if (count > LEAF)
      for (let k = 0; k < 3; k++) {
        const size = hi[k]! - lo[k]!;
        if (size < 1e-6) continue;
        counts.fill(0);
        for (let b = 0; b < BINS; b++) clear(binBox, b * 6);
        for (let i = from; i < to; i++) {
          const t = order[i]!;
          const b = Math.min(BINS - 1, Math.floor(((mid[t * 3 + k]! - lo[k]!) / size) * BINS));
          counts[b]!++;
          grow(binBox, b * 6, box, t * 6);
        }
        clear(acc, 0);
        let m = 0;
        for (let b = BINS - 1; b > 0; b--) {
          m += counts[b]!;
          grow(acc, 0, binBox, b * 6);
          right[b] = m ? areaOf(acc, 0) * m : 0;
        }
        clear(acc, 0);
        m = 0;
        for (let b = 1; b < BINS; b++) {
          m += counts[b - 1]!;
          grow(acc, 0, binBox, (b - 1) * 6);
          if (!m || m === count) continue;
          const cost = areaOf(acc, 0) * m + right[b]!;
          if (cost < best) [best, axis, cut] = [cost, k, b];
        }
      }
    if (axis < 0) {
      // malý nebo nerozdělitelný uzel; stejná těžiště se půlí jen podle pořadí
      if (count <= LEAF * 4) {
        info[node * 2] = count;
        info[node * 2 + 1] = from;
        return node;
      }
    }
    let m = from;
    if (axis >= 0) {
      const size = hi[axis]! - lo[axis]!;
      for (let i = from; i < to; i++) {
        const t = order[i]!;
        const b = Math.min(BINS - 1, Math.floor(((mid[t * 3 + axis]! - lo[axis]!) / size) * BINS));
        if (b >= cut) continue;
        order[i] = order[m]!;
        order[m++] = t;
      }
    } else m = (from + to) >> 1;
    build(from, m);
    info[node * 2 + 1] = build(m, to);
    return node;
  };
  if (n) build(0, n);
  return { order, bounds, info, empty: n === 0 };
}

/**
 * Obloha: jas podle výšky se stejným součtem, jaký má zadaná osvětlenost. Pod obzorem je zem
 * s odrazivostí 0,2 osvětlená oblohou i Sluncem (`ground` lx).
 */
function sky(lux: number, ground: number, y: number, out: Float64Array) {
  const base = lux / Math.PI;
  if (y < 0) {
    out[0] = (ground / Math.PI) * 0.205;
    out[1] = (ground / Math.PI) * 0.2;
    out[2] = (ground / Math.PI) * 0.17;
    return;
  }
  const l = base * (0.7 + 0.9 * (1 - y));
  const k = Math.sqrt(y);
  // barvy s jasem 1 (0,2126 R + 0,7152 G + 0,0722 B): bílý obzor, modrý nadhlavník
  out[0] = l * (1 - 0.48 * k);
  out[1] = l * (1 - 0.03 * k);
  out[2] = l * (1 + 1.71 * k);
}

export interface Tracer {
  /** Přičte vzorky do `out` (výška × šířka × kanály). `stop` se ptá po každém řádku. */
  tile(
    camera: TraceCamera,
    size: { width: number; height: number },
    tile: TraceTile,
    bounces: number,
    out: Float32Array,
  ): void;
  /** Vzdálenost prvního zásahu a prvek; pro kontroly scény. */
  cast(
    from: readonly [number, number, number],
    direction: readonly [number, number, number],
  ): { distance: number; triangle: number } | null;
}

export function createTracer(scene: TraceScene): Tracer {
  const { order, bounds, info, empty } = buildBvh(scene.positions);
  const count = order.length;
  // vrchol a dvě hrany v pořadí stromu, aby průchod četl paměť popořadě
  const tri = new Float32Array(count * 9);
  const sees = new Uint8Array(scene.materials.length);
  scene.materials.forEach((m, i) => {
    sees[i] = m.emission ? 2 : m.glass || m.opacity < 1 || m.texture !== null ? 1 : 0;
  });
  for (let i = 0; i < count; i++) {
    const o = order[i]! * 9;
    for (let k = 0; k < 3; k++) {
      const a = scene.positions[o + k]!;
      tri[i * 9 + k] = a;
      tri[i * 9 + 3 + k] = scene.positions[o + 3 + k]! - a;
      tri[i * 9 + 6 + k] = scene.positions[o + 6 + k]! - a;
    }
  }
  const stack = new Uint32Array(128);
  let hitT = 0;
  let hitI = -1;
  let hitU = 0;
  let hitV = 0;

  /** Nejbližší zásah do vzdálenosti `max`; s `any` stačí první neprůhledný. */
  const trace = (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    max: number,
    any: boolean,
  ): boolean => {
    // místní proměnné: zápis desetinného čísla do sdílené by při každém zásahu alokoval
    let near = max;
    let index = -1;
    let bu = 0;
    let bv = 0;
    hitI = -1;
    if (empty) return false;
    const ix = 1 / (dx || 1e-12);
    const iy = 1 / (dy || 1e-12);
    const iz = 1 / (dz || 1e-12);
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const node = stack[--top]!;
      const b = node * 6;
      // ručně rozepsané meze: Math.min a Math.max hlídají NaN a jsou tu znát
      let enter = ((ix < 0 ? bounds[b + 3]! : bounds[b]!) - ox) * ix;
      let leave = ((ix < 0 ? bounds[b]! : bounds[b + 3]!) - ox) * ix;
      const y0 = ((iy < 0 ? bounds[b + 4]! : bounds[b + 1]!) - oy) * iy;
      const y1 = ((iy < 0 ? bounds[b + 1]! : bounds[b + 4]!) - oy) * iy;
      if (y0 > enter) enter = y0;
      if (y1 < leave) leave = y1;
      const z0 = ((iz < 0 ? bounds[b + 5]! : bounds[b + 2]!) - oz) * iz;
      const z1 = ((iz < 0 ? bounds[b + 2]! : bounds[b + 5]!) - oz) * iz;
      if (z0 > enter) enter = z0;
      if (z1 < leave) leave = z1;
      if (near < leave) leave = near;
      // rezerva na zaokrouhlení, jinak paprsek proklouzne hranou rovné stěny
      if (leave < 0 || enter > leave * 1.000001 + 1e-7) continue;
      const n = info[node * 2]!;
      const at = info[node * 2 + 1]!;
      if (!n) {
        // bližší potomek přijde na řadu dřív; levý leží hned za uzlem
        const l = (node + 1) * 6;
        const r = at * 6;
        const dl =
          (bounds[l]! + bounds[l + 3]! - 2 * ox) * dx +
          (bounds[l + 1]! + bounds[l + 4]! - 2 * oy) * dy +
          (bounds[l + 2]! + bounds[l + 5]! - 2 * oz) * dz;
        const dr =
          (bounds[r]! + bounds[r + 3]! - 2 * ox) * dx +
          (bounds[r + 1]! + bounds[r + 4]! - 2 * oy) * dy +
          (bounds[r + 2]! + bounds[r + 5]! - 2 * oz) * dz;
        if (dl < dr) {
          stack[top++] = at;
          stack[top++] = node + 1;
        } else {
          stack[top++] = node + 1;
          stack[top++] = at;
        }
        continue;
      }
      for (let i = at; i < at + n; i++) {
        const o = i * 9;
        const ax = tri[o + 3]!;
        const ay = tri[o + 4]!;
        const az = tri[o + 5]!;
        const bx = tri[o + 6]!;
        const by = tri[o + 7]!;
        const bz = tri[o + 8]!;
        const px = dy * bz - dz * by;
        const py = dz * bx - dx * bz;
        const pz = dx * by - dy * bx;
        const det = ax * px + ay * py + az * pz;
        if (det > -1e-12 && det < 1e-12) continue;
        const inv = 1 / det;
        const sx = ox - tri[o]!;
        const sy = oy - tri[o + 1]!;
        const sz = oz - tri[o + 2]!;
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < -1e-6 || u > 1.000001) continue;
        const qx = sy * az - sz * ay;
        const qy = sz * ax - sx * az;
        const qz = sx * ay - sy * ax;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < -1e-6 || u + v > 1.000001) continue;
        const t = (bx * qx + by * qy + bz * qz) * inv;
        if (t <= 0 || t >= near) continue;
        if (any && !sees[scene.material[order[i]!]!]) {
          // cokoli pevného v cestě stačí, na pořadí průhledných pak nezáleží
          hitI = -1;
          return true;
        }
        near = t;
        index = i;
        bu = u;
        bv = v;
      }
    }
    hitT = near;
    hitI = index;
    hitU = bu;
    hitV = bv;
    return index >= 0;
  };

  // ---- náhoda: xorshift osetý bodem a vzorkem, takže nezávisí na dlaždici
  let seed = 1;
  const next = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const plant = (x: number, y: number, s: number) => {
    let h =
      Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77) ^ Math.imul(s + 1, 0xc2b2ae3d);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    seed = (h ^ (h >>> 15)) | 0 || 1;
  };

  // Prvních pár náhod cesty se s každým vzorkem posouvá o iracionální krok, takže vzorky bodu
  // pokrývají směry rovnoměrně a šum klesá rychleji než u nezávislých náhod.
  const shift = new Float64Array(STEPS.length);
  let used = 0;
  let turn = 0;
  const random = () => {
    if (used >= shift.length) return next();
    const v = shift[used]! + turn * STEPS[used++]!;
    return v - Math.floor(v);
  };
  const begin = (x: number, y: number, s: number) => {
    plant(x, y, s);
    used = 0;
    turn = s;
  };

  // ---- povrch v místě zásahu
  const texel = new Float64Array(4);
  const sample = (index: number, u: number, v: number, linear: boolean) => {
    const t = scene.textures[index]!;
    const x = (u - Math.floor(u)) * t.width - 0.5;
    const y = (v - Math.floor(v)) * t.height - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    texel.fill(0);
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 2; i++) {
        const w = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
        const o = (((y0 + j + t.height) % t.height) * t.width + ((x0 + i + t.width) % t.width)) * 4;
        for (let k = 0; k < 3; k++) {
          const q = t.data[o + k]!;
          texel[k]! += w * (linear ? q / 255 : SRGB[q]!);
        }
        texel[3]! += (w * t.data[o + 3]!) / 255;
      }
  };
  const at = { nx: 0, ny: 0, nz: 0, gx: 0, gy: 0, gz: 0, r: 0, g: 0, b: 0, a: 0 };
  /** Normála proti paprsku, barva a krytí. */
  const surface = (i: number, u: number, v: number, dx: number, dy: number, dz: number) => {
    const t = order[i]!;
    const m = scene.materials[scene.material[t]!]!;
    const w = 1 - u - v;
    const N = scene.normals;
    const o = t * 9;
    const e = i * 9;
    let gx = tri[e + 4]! * tri[e + 8]! - tri[e + 5]! * tri[e + 7]!;
    let gy = tri[e + 5]! * tri[e + 6]! - tri[e + 3]! * tri[e + 8]!;
    let gz = tri[e + 3]! * tri[e + 7]! - tri[e + 4]! * tri[e + 6]!;
    const gl = (gx * dx + gy * dy + gz * dz > 0 ? -1 : 1) / (len(gx, gy, gz) || 1);
    gx *= gl;
    gy *= gl;
    gz *= gl;
    let nx = N[o]! * w + N[o + 3]! * u + N[o + 6]! * v;
    let ny = N[o + 1]! * w + N[o + 4]! * u + N[o + 7]! * v;
    let nz = N[o + 2]! * w + N[o + 5]! * u + N[o + 8]! * v;
    const nl = len(nx, ny, nz);
    if (nl < 1e-6) {
      nx = gx;
      ny = gy;
      nz = gz;
    } else {
      const s = (nx * gx + ny * gy + nz * gz < 0 ? -1 : 1) / nl;
      nx *= s;
      ny *= s;
      nz *= s;
    }
    let r = m.color[0];
    let g = m.color[1];
    let b = m.color[2];
    let a = m.opacity;
    if (m.texture !== null || m.normal !== null) {
      const U = scene.uvs;
      const q = t * 6;
      const tu = U[q]! * w + U[q + 2]! * u + U[q + 4]! * v;
      const tv = U[q + 1]! * w + U[q + 3]! * u + U[q + 5]! * v;
      if (m.texture !== null) {
        sample(m.texture, tu, tv, false);
        r *= texel[0]!;
        g *= texel[1]!;
        b *= texel[2]!;
        a *= texel[3]!;
      }
      if (m.normal !== null) {
        const [u1, v1] = [U[q + 2]! - U[q]!, U[q + 3]! - U[q + 1]!];
        const [u2, v2] = [U[q + 4]! - U[q]!, U[q + 5]! - U[q + 1]!];
        const det = u1 * v2 - u2 * v1;
        if (Math.abs(det) > 1e-12) {
          sample(m.normal, tu, tv, true);
          const [x, y, z] = [texel[0]! * 2 - 1, texel[1]! * 2 - 1, texel[2]! * 2 - 1];
          const dir = [0, 1, 2].map((k) => {
            const [p, s] = [tri[e + 3 + k]!, tri[e + 6 + k]!];
            return [(p * v2 - s * v1) / det, (s * u1 - p * u2) / det] as const;
          });
          const lt = len(dir[0]![0], dir[1]![0], dir[2]![0]) || 1;
          const lb = len(dir[0]![1], dir[1]![1], dir[2]![1]) || 1;
          // osa y textury v glTF míří dolů, zelená složka nahoru
          const px = (dir[0]![0] / lt) * x - (dir[0]![1] / lb) * y + nx * z;
          const py = (dir[1]![0] / lt) * x - (dir[1]![1] / lb) * y + ny * z;
          const pz = (dir[2]![0] / lt) * x - (dir[2]![1] / lb) * y + nz * z;
          const l = len(px, py, pz);
          if (l > 1e-6 && px * gx + py * gy + pz * gz > 0) [nx, ny, nz] = [px / l, py / l, pz / l];
        }
      }
    }
    at.nx = nx;
    at.ny = ny;
    at.nz = nz;
    at.gx = gx;
    at.gy = gy;
    at.gz = gz;
    at.r = r;
    at.g = g;
    at.b = b;
    at.a = a;
    return m;
  };

  /** Kolik světla projde úsekem; sklo ho zeslabí, zbytek zastaví. Výsledek je v `through`. */
  const through = new Float64Array(3);
  const clear = (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    max: number,
  ): boolean => {
    through.fill(1);
    let left = max;
    for (let k = 0; k < 16; k++) {
      if (trace(ox, oy, oz, dx, dy, dz, left, true)) {
        if (hitI < 0) return false;
      } else return true;
      const i = hitI;
      const t = hitT;
      const m = scene.materials[scene.material[order[i]!]!]!;
      if (!m.emission) {
        surface(i, hitU, hitV, dx, dy, dz);
        if (m.glass) {
          const c = -(dx * at.gx + dy * at.gy + dz * at.gz);
          const pass = 1 - fresnel(0.04, c);
          through[0]! *= pass * tint(at.r, at.a);
          through[1]! *= pass * tint(at.g, at.a);
          through[2]! *= pass * tint(at.b, at.a);
        } else {
          for (let q = 0; q < 3; q++) through[q]! *= 1 - at.a;
          if (at.a > 0.999) return false;
        }
      }
      const step = t + EPS;
      ox += dx * step;
      oy += dy * step;
      oz += dz * step;
      left -= step;
      if (left <= EPS) return true;
    }
    return false;
  };

  const rgb = new Float64Array(3);
  /** Odrazivost povrchu × kosinus pro daný směr světla. */
  const shade = (
    m: TraceMaterial,
    f: typeof at,
    vx: number,
    vy: number,
    vz: number,
    lx: number,
    ly: number,
    lz: number,
  ): boolean => {
    const nl = f.nx * lx + f.ny * ly + f.nz * lz;
    if (nl <= 0 || f.gx * lx + f.gy * ly + f.gz * lz <= 0) return false;
    const nv = Math.max(1e-3, f.nx * vx + f.ny * vy + f.nz * vz);
    let hx = lx + vx;
    let hy = ly + vy;
    let hz = lz + vz;
    const hl = len(hx, hy, hz) || 1;
    hx /= hl;
    hy /= hl;
    hz /= hl;
    const nh = Math.max(0, f.nx * hx + f.ny * hy + f.nz * hz);
    const vh = Math.max(0, vx * hx + vy * hy + vz * hz);
    const a = Math.max(0.05, m.roughness) ** 2;
    const d = nh * nh * (a * a - 1) + 1;
    const D = (a * a) / (Math.PI * d * d);
    const V =
      0.5 /
      (nl * Math.sqrt(nv * nv * (1 - a * a) + a * a) +
        nv * Math.sqrt(nl * nl * (1 - a * a) + a * a));
    const s5 = fifth(1 - vh);
    const spec = (c: number) => {
      const f0 = 0.04 + (c - 0.04) * m.metalness;
      const F = f0 + (1 - f0) * s5;
      return nl * (D * V * F + ((1 - F) * (1 - m.metalness) * c) / Math.PI);
    };
    rgb[0] = spec(f.r);
    rgb[1] = spec(f.g);
    rgb[2] = spec(f.b);
    return true;
  };

  const f = { ...at };
  const sunAxes = scene.sun && Float64Array.from(basis(...scene.sun.direction));
  const groundLux =
    scene.skyLux + (scene.sun ? scene.sun.lux * Math.max(0, scene.sun.direction[1]) : 0);
  const lightCount = scene.lights.length;
  const weights = new Float64Array(lightCount);
  const skyRgb = new Float64Array(3);
  const result = new Float64Array(FILM_CHANNELS);
  const kept = new Float64Array(FILM_CHANNELS);

  const path = (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    bounces: number,
    pane: 'through' | 'mirror',
  ): boolean => {
    result.fill(0);
    /** Tabule skla přímo před kamerou: obě větve se počítají samostatně, jinak by zrnila. */
    let split = false;
    let tr = 1;
    let tg = 1;
    let tb = 1;
    /** První pevný povrch ještě nepřišel: zapisuje se vodítko pro odšumění. */
    let first = true;
    /** Zdroj světla je vidět jen přímo, v zrcadle a přes sklo; jinak ho počítá `lights`. */
    let direct = true;
    let travelled = 0;
    let depth = 0;
    /** Strop příspěvku po odrazu, aby jediná vzácná cesta nenechala v obraze tečku. */
    let limit = Infinity;
    const add = (r: number, g: number, b: number) => {
      const top = Math.max(r, g, b);
      const k = top > limit ? limit / top : 1;
      result[0]! += r * k;
      result[1]! += g * k;
      result[2]! += b * k;
    };
    for (let step = 0; step < 48; step++) {
      if (!trace(ox, oy, oz, dx, dy, dz, Infinity, false)) {
        sky(scene.skyLux, groundLux, dy, skyRgb);
        add(tr * skyRgb[0]!, tg * skyRgb[1]!, tb * skyRgb[2]!);
        if (first) {
          // obloha: odrazivost 1 a normála 0 ji při odšumění oddělí od domu
          result[3] = result[4] = result[5] = 1;
          result[9] = 1e4;
        }
        return split;
      }
      const t = hitT;
      const m = surface(hitI, hitU, hitV, dx, dy, dz);
      const hx = ox + dx * t;
      const hy = oy + dy * t;
      const hz = oz + dz * t;
      travelled += t;
      if (m.emission) {
        if (direct) add(tr * m.emission[0], tg * m.emission[1], tb * m.emission[2]);
        if (first) {
          result[3] = result[4] = result[5] = 1;
          result[9] = travelled;
        }
        return split;
      }
      // ---- sklo a průhledné listy: paprsek jde rovně dál, nebo se odrazí
      if (m.glass) {
        const c = -(dx * at.gx + dy * at.gy + dz * at.gz);
        const F = fresnel(0.04, c);
        let mirror: boolean;
        if (first && !split) {
          split = true;
          mirror = pane === 'mirror';
          const share = mirror ? F : 1 - F;
          tr *= share;
          tg *= share;
          tb *= share;
        } else mirror = random() < F;
        if (mirror) {
          // odraz ve skle nesmí oslnit víc než to, co odráží
          dx += 2 * c * at.gx;
          dy += 2 * c * at.gy;
          dz += 2 * c * at.gz;
          ox = hx + at.gx * EPS;
          oy = hy + at.gy * EPS;
          oz = hz + at.gz * EPS;
          if (++depth > bounces + 2) return split;
        } else {
          tr *= tint(at.r, at.a);
          tg *= tint(at.g, at.a);
          tb *= tint(at.b, at.a);
          ox = hx - at.gx * EPS;
          oy = hy - at.gy * EPS;
          oz = hz - at.gz * EPS;
        }
        continue;
      }
      if (at.a < 0.999 && random() >= at.a) {
        ox = hx - at.gx * EPS;
        oy = hy - at.gy * EPS;
        oz = hz - at.gz * EPS;
        continue;
      }
      const nx = at.nx;
      const ny = at.ny;
      const nz = at.nz;
      const gx = at.gx;
      const gy = at.gy;
      const gz = at.gz;
      const cr = at.r;
      const cg = at.g;
      const cb = at.b;
      if (first) {
        first = false;
        result[3] = cr;
        result[4] = cg;
        result[5] = cb;
        result[6] = nx;
        result[7] = ny;
        result[8] = nz;
        result[9] = travelled;
      }
      // posun roste se vzdáleností od počátku, na kterou má Float32 menší přesnost
      const off = EPS * (1 + 0.02 * Math.max(Math.abs(hx), Math.abs(hy), Math.abs(hz)));
      const px = hx + gx * off;
      const py = hy + gy * off;
      const pz = hz + gz * off;
      // stíny a sklo na cestě `at` přepíšou, proto kopie
      f.nx = nx;
      f.ny = ny;
      f.nz = nz;
      f.gx = gx;
      f.gy = gy;
      f.gz = gz;
      f.r = cr;
      f.g = cg;
      f.b = cb;
      // ---- Slunce
      if (scene.sun && sunAxes) {
        const a = random() * 2 * Math.PI;
        const r = SUN_RADIUS * Math.sqrt(random());
        const u = Math.cos(a) * r;
        const v = Math.sin(a) * r;
        const s = scene.sun.direction;
        let lx = s[0] + sunAxes[0]! * u + sunAxes[3]! * v;
        let ly = s[1] + sunAxes[1]! * u + sunAxes[4]! * v;
        let lz = s[2] + sunAxes[2]! * u + sunAxes[5]! * v;
        const l = len(lx, ly, lz);
        lx /= l;
        ly /= l;
        lz /= l;
        if (shade(m, f, -dx, -dy, -dz, lx, ly, lz)) {
          const r0 = rgb[0]!;
          const g0 = rgb[1]!;
          const b0 = rgb[2]!;
          if (clear(px, py, pz, lx, ly, lz, Infinity)) {
            const e = scene.sun.lux;
            add(tr * r0 * e * through[0]!, tg * g0 * e * through[1]!, tb * b0 * e * through[2]!);
          }
        }
      }
      // ---- jedno svítidlo vybrané podle toho, kolik sem může přinést
      if (lightCount) {
        let sum = 0;
        for (let i = 0; i < lightCount; i++) {
          const L = scene.lights[i]!;
          const x = L.position[0] - px;
          const y = L.position[1] - py;
          const z = L.position[2] - pz;
          const d2 = x * x + y * y + z * z;
          const front = x * gx + y * gy + z * gz;
          const c = -(x * L.direction[0] + y * L.direction[1] + z * L.direction[2]);
          const lit = front > 0 && (L.cosOuter <= -1 || c > L.cosOuter * Math.sqrt(d2));
          weights[i] = lit ? (L.candela[0] + L.candela[1] + L.candela[2]) / (d2 + 0.01) : 0;
          sum += weights[i]!;
        }
        if (sum > 0) {
          let pick = random() * sum;
          let i = 0;
          while (i < lightCount - 1 && (pick -= weights[i]!) > 0) i++;
          const L = scene.lights[i]!;
          const chance = weights[i]! / sum;
          if (chance > 0) {
            // bod na kulové ploše svítidla
            const c1 = 2 * random() - 1;
            const a = random() * 2 * Math.PI;
            const s1 = Math.sqrt(1 - c1 * c1);
            let lx = L.position[0] + L.radius * s1 * Math.cos(a) - px;
            let ly = L.position[1] + L.radius * c1 - py;
            let lz = L.position[2] + L.radius * s1 * Math.sin(a) - pz;
            const dist = len(lx, ly, lz);
            lx /= dist;
            ly /= dist;
            lz /= dist;
            const c = -(lx * L.direction[0] + ly * L.direction[1] + lz * L.direction[2]);
            const cone =
              L.cosOuter <= -1
                ? 1
                : smooth((c - L.cosOuter) / Math.max(1e-4, L.cosInner - L.cosOuter));
            if (cone > 0 && shade(m, f, -dx, -dy, -dz, lx, ly, lz)) {
              const r0 = rgb[0]!;
              const g0 = rgb[1]!;
              const b0 = rgb[2]!;
              if (clear(px, py, pz, lx, ly, lz, dist - EPS)) {
                // blízko svítidla by 1/d² utekla do nekonečna
                const e = cone / (Math.max(dist * dist, 0.0025) * chance);
                add(
                  tr * r0 * e * L.candela[0] * through[0]!,
                  tg * g0 * e * L.candela[1] * through[1]!,
                  tb * b0 * e * L.candela[2] * through[2]!,
                );
              }
            }
          }
        }
      }
      if (++depth > bounces) return split;
      if (limit === Infinity) limit = CLAMP * scene0;
      // ---- další směr: lesk, nebo rozptyl
      const cosV = Math.max(0, -(dx * nx + dy * ny + dz * nz));
      const met = m.metalness;
      const Fr = fresnel(0.04 + (cr - 0.04) * met, cosV);
      const Fg = fresnel(0.04 + (cg - 0.04) * met, cosV);
      const Fb = fresnel(0.04 + (cb - 0.04) * met, cosV);
      const shine = Math.max(Fr, Fg, Fb);
      const matte = (1 - met) * Math.max(cr, cg, cb);
      const p = Math.min(0.95, Math.max(0.05, shine / (shine + matte + 1e-6)));
      if (random() < p) {
        // mikroploška podle GGX kolem normály
        const a = Math.max(0.03, m.roughness) ** 2;
        const e = random();
        const ct = Math.sqrt((1 - e) / (1 + (a * a - 1) * e));
        const st = Math.sqrt(Math.max(0, 1 - ct * ct));
        const ph = random() * 2 * Math.PI;
        const q = basis(nx, ny, nz);
        const u = st * Math.cos(ph);
        const v = st * Math.sin(ph);
        const mx = q[0]! * u + q[3]! * v + nx * ct;
        const my = q[1]! * u + q[4]! * v + ny * ct;
        const mz = q[2]! * u + q[5]! * v + nz * ct;
        const vh = -(dx * mx + dy * my + dz * mz);
        if (vh <= 0) return split;
        const wx = dx + 2 * vh * mx;
        const wy = dy + 2 * vh * my;
        const wz = dz + 2 * vh * mz;
        const nl = wx * nx + wy * ny + wz * nz;
        if (nl <= 0 || wx * gx + wy * gy + wz * gz <= 0) return split;
        const k = a / 2;
        const nv = Math.max(1e-3, cosV);
        const G = (nl / (nl * (1 - k) + k)) * (nv / (nv * (1 - k) + k));
        const w = Math.min(4, (G * vh) / (nv * Math.max(1e-3, ct))) / p;
        const s5 = fifth(1 - vh);
        const F = (c: number) => {
          const f0 = 0.04 + (c - 0.04) * met;
          return f0 + (1 - f0) * s5;
        };
        tr *= w * F(cr);
        tg *= w * F(cg);
        tb *= w * F(cb);
        dx = wx;
        dy = wy;
        dz = wz;
        direct = m.roughness < 0.2;
      } else {
        const e = random();
        const ph = random() * 2 * Math.PI;
        const r = Math.sqrt(e);
        const q = basis(nx, ny, nz);
        const u = r * Math.cos(ph);
        const v = r * Math.sin(ph);
        const w = Math.sqrt(1 - e);
        dx = q[0]! * u + q[3]! * v + nx * w;
        dy = q[1]! * u + q[4]! * v + ny * w;
        dz = q[2]! * u + q[5]! * v + nz * w;
        if (dx * gx + dy * gy + dz * gz <= 0) return split;
        const k = (1 - met) / (1 - p);
        tr *= k * (1 - Fr) * cr;
        tg *= k * (1 - Fg) * cg;
        tb *= k * (1 - Fb) * cb;
        direct = false;
      }
      // ruská ruleta: slabé cesty končí, zbylé nesou jejich podíl
      if (depth > 2) {
        const q = Math.min(0.95, Math.max(tr, tg, tb));
        if (random() >= q) return split;
        tr /= q;
        tg /= q;
        tb /= q;
      }
      ox = px;
      oy = py;
      oz = pz;
    }
    return split;
  };
  /** Běžný jas scény: strop pro odražené cesty se od něj odvíjí, takže platí ve dne i v noci. */
  const scene0 = Math.max(
    1,
    (scene.skyLux + (scene.sun?.lux ?? 0)) / Math.PI,
    ...scene.lights.map((l) => Math.max(...l.candela) / Math.PI),
  );

  return {
    tile(camera, { width, height }, tile, bounces, out) {
      const [cx, cy, cz] = camera.position;
      let fx = camera.target[0] - cx;
      let fy = camera.target[1] - cy;
      let fz = camera.target[2] - cz;
      const fl = len(fx, fy, fz) || 1;
      fx /= fl;
      fy /= fl;
      fz /= fl;
      // vpravo = vpřed × nahoru; při pohledu kolmo dolů drží sever nahoře
      let rx = -fz;
      let rz = fx;
      const rl = len(rx, rz);
      if (rl < 1e-6) [rx, rz] = [1, 0];
      else {
        rx /= rl;
        rz /= rl;
      }
      const ux = -rz * fy;
      const uy = rz * fx - rx * fz;
      const uz = rx * fy;
      const tan = Math.tan((camera.fovDeg * Math.PI) / 360);
      const aspect = width / height;
      for (let j = 0; j < tile.height; j++)
        for (let i = 0; i < tile.width; i++) {
          const o = (j * tile.width + i) * FILM_CHANNELS;
          const [px, py] = [tile.x + i, tile.y + j];
          plant(px, py, -1);
          for (let k = 0; k < shift.length; k++) shift[k] = next();
          for (let s = tile.from; s < tile.from + tile.samples; s++) {
            begin(px, py, s);
            const a = (((px + random()) / width) * 2 - 1) * tan * aspect;
            const b = (1 - ((py + random()) / height) * 2) * tan;
            const dx = fx + rx * a + ux * b;
            const dy = fy + uy * b;
            const dz = fz + rz * a + uz * b;
            const l = len(dx, dy, dz);
            const split = path(cx, cy, cz, dx / l, dy / l, dz / l, bounces, 'through');
            for (let k = 0; k < 10; k++) kept[k] = result[k]!;
            if (split) {
              path(cx, cy, cz, dx / l, dy / l, dz / l, bounces, 'mirror');
              for (let k = 0; k < 3; k++) kept[k]! += result[k]!;
            }
            let lit = 0;
            for (let k = 0; k < 3; k++) lit += kept[k]! / Math.max(0.02, kept[3 + k]!);
            kept[10] = (lit / 3) ** 2;
            for (let k = 0; k < FILM_CHANNELS; k++) out[o + k]! += kept[k]!;
          }
        }
    },
    cast(from, direction) {
      const l = Math.hypot(...direction) || 1;
      const [dx, dy, dz] = direction;
      return trace(...from, dx / l, dy / l, dz / l, Infinity, false)
        ? { distance: hitT, triangle: order[hitI]! }
        : null;
    },
  };
}
/** Zlomkové části odmocnin prvočísel. */
const STEPS = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43].map((q) => Math.sqrt(q) % 1);
/** Násobek běžného jasu scény, nad který se odražená cesta ořízne. */
const CLAMP = 4;

const fifth = (v: number) => v * v * v * v * v;
const fresnel = (f0: number, cos: number) =>
  f0 + (1 - f0) * fifth(1 - (cos < 0 ? 0 : cos > 1 ? 1 : cos));
/** Sklo o krytí a obarví světlo jen tak, jak je husté. */
const tint = (c: number, a: number) => 1 - a * (1 - c);
const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
/** `Math.hypot` hlídá přetečení a je v horké smyčce několikanásobně pomalejší. */
const len = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);
const axes = new Float64Array(6);
/** Dva kolmé směry k normále (Duff a kol. 2017); pole se přepisuje. */
function basis(x: number, y: number, z: number): Float64Array {
  const s = z >= 0 ? 1 : -1;
  const a = -1 / (s + z);
  const b = x * y * a;
  axes[0] = 1 + s * x * x * a;
  axes[1] = s * b;
  axes[2] = -s * x;
  axes[3] = b;
  axes[4] = s + y * y * a;
  axes[5] = -y;
  return axes;
}
