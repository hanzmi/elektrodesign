import { expect, test } from 'vitest';
import { addTile, createFilm, denoise, developFilm, evOf, filmKey, tilesOf } from './film';
import {
  FILM_CHANNELS,
  type TraceCamera,
  type TraceMaterial,
  type TraceScene,
  createTracer,
} from './path-tracer';

type P = readonly [number, number, number];
const MATTE: TraceMaterial = {
  ...{ color: [0.5, 0.5, 0.5], opacity: 1, roughness: 1, metalness: 0 },
  ...{ texture: null, normal: null, glass: false },
};
const GLASS: TraceMaterial = {
  ...MATTE,
  color: [1, 1, 1],
  opacity: 0.2,
  roughness: 0,
  glass: true,
};
/** Čtyřúhelníky s materiálem; normály stačí nulové, vezme se skutečná. */
function scene(quads: [P, P, P, P, number?][], more: Partial<TraceScene> = {}): TraceScene {
  const positions = quads.flatMap(([a, b, c, d]) => [...a, ...b, ...c, ...a, ...c, ...d]);
  return {
    positions: Float32Array.from(positions),
    normals: new Float32Array(positions.length),
    uvs: new Float32Array((positions.length / 9) * 6),
    material: Uint16Array.from(quads.flatMap((q) => [q[4] ?? 0, q[4] ?? 0])),
    ...{ materials: [MATTE, GLASS], textures: [], lights: [], sun: null, skyLux: 0 },
    ...more,
  };
}
const plate = (y: number, size = 50, m = 0): [P, P, P, P, number] => [
  ...([
    [-size, y, -size],
    [size, y, -size],
    [size, y, size],
    [-size, y, size],
  ] as [P, P, P, P]),
  m,
];
function box(x: number, y: number, z: number): [P, P, P, P, number?][] {
  const q = (i: number): P => [i & 1 ? x : -x, i & 2 ? y : 0, i & 4 ? z : -z];
  return [
    [0, 1, 3, 2],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 3, 7, 5],
  ].map((f) => f.map(q) as [P, P, P, P]);
}
const DOWN: TraceCamera = { position: [0, 2, 0], target: [0, 0, 0], fovDeg: 20 };
function shoot(s: TraceScene, camera: TraceCamera, samples = 64, size = 24, bounces = 4) {
  const film = createFilm(size, size);
  const tracer = createTracer(s);
  for (const t of tilesOf(size, size, 10)) {
    const tile = { ...t, from: 0, samples };
    const out = new Float32Array(t.width * t.height * FILM_CHANNELS);
    tracer.tile(camera, film, tile, bounces, out);
    addTile(film, tile, out);
  }
  return film;
}
/** Průměrný jas snímku, cd/m². */
const mean = (f: ReturnType<typeof createFilm>) => {
  let s = 0;
  for (let i = 0; i < f.samples.length; i++)
    s += (f.sum[i * FILM_CHANNELS + 1]! / f.samples[i]!) * 1;
  return s / f.samples.length;
};

test('matná deska s odrazivostí 0,5: obloha, Slunce i svítidlo dají jas E · ρ / π', () => {
  const expected = (lux: number) => (lux * 0.5) / Math.PI;
  const day = shoot(scene([plate(0)], { skyLux: 10_000 }), DOWN);
  // obloha má barvu, zelená složka se od jasu liší do 4 %
  expect(mean(day) / expected(10_000)).toBeGreaterThan(0.93);
  expect(mean(day) / expected(10_000)).toBeLessThan(1.05);
  const sun = { direction: [0.6, 0.8, 0] as const, lux: 50_000 };
  expect(mean(shoot(scene([plate(0)], { sun }), DOWN)) / expected(40_000)).toBeCloseTo(1, 1);
  const lamp = {
    ...{ position: [0, 3, 0] as const, direction: [0, -1, 0] as const, radius: 0.01 },
    ...{ cosInner: -1, cosOuter: -1, candela: [900, 900, 900] as const },
  };
  const night = mean(shoot(scene([plate(0)], { lights: [lamp] }), DOWN));
  expect(night / expected(100)).toBeGreaterThan(0.95);
  expect(night / expected(100)).toBeLessThan(1.05);
});

test('zavřená krabice na slunci je uvnitř černá a otočené trojúhelníky nic nemění', () => {
  const light = { skyLux: 15_000, sun: { direction: [0.5, 0.7, 0.5] as const, lux: 90_000 } };
  const inside: TraceCamera = { position: [0.3, 1, 0.2], target: [3, 0.1, 2], fovDeg: 90 };
  expect(mean(shoot(scene(box(3, 2.5, 2), light), inside))).toBe(0);
  const lamp = {
    ...{ position: [0, 2.2, 0] as const, direction: [0, -1, 0] as const, radius: 0.03 },
    ...{ cosInner: 0.6, cosOuter: 0.5, candela: [300, 300, 300] as const },
  };
  const room = box(3, 2.5, 2);
  const turned = room.map(([a, b, c, d, m]) => [d, c, b, a, m] as (typeof room)[number]);
  const a = mean(shoot(scene(room, { lights: [lamp] }), inside));
  const b = mean(shoot(scene(turned, { lights: [lamp] }), inside));
  expect(a).toBeGreaterThan(1);
  expect(Math.abs(a / b - 1)).toBeLessThan(0.03);
});

test('tabule skla propustí většinu světla, pevná deska žádné', () => {
  const sun = { direction: [0, 1, 0] as const, lux: 50_000 };
  // bez odrazů, jinak tabule vrátí dolů i světlo odražené od desky
  const open = mean(shoot(scene([plate(0)], { sun }), DOWN, 64, 24, 0));
  const pane = mean(shoot(scene([plate(0), plate(3, 50, 1)], { sun }), DOWN, 64, 24, 0));
  const roof = mean(shoot(scene([plate(0), plate(3)], { sun }), DOWN, 64, 24, 0));
  expect(pane / open).toBeGreaterThan(0.9);
  expect(pane / open).toBeLessThan(1);
  expect(roof).toBe(0);
});

test('obraz nezávisí na rozdělení na dlaždice ani průchody', () => {
  const s = scene(box(3, 2.5, 2).slice(0, 5), { skyLux: 9000 });
  const camera: TraceCamera = { position: [0, 1, 0], target: [3, 1, 0], fovDeg: 60 };
  const tracer = createTracer(s);
  const size = { width: 20, height: 12 };
  const whole = new Float32Array(20 * 12 * FILM_CHANNELS);
  tracer.tile(camera, size, { x: 0, y: 0, ...size, from: 0, samples: 6 }, 3, whole);
  const film = createFilm(20, 12);
  for (const [from, samples] of [
    [2, 4],
    [0, 2],
  ] as const)
    for (const t of tilesOf(20, 12, 7)) {
      const out = new Float32Array(t.width * t.height * FILM_CHANNELS);
      tracer.tile(camera, size, { ...t, from, samples }, 3, out);
      addTile(film, { ...t, from, samples }, out);
    }
  expect(film.samples.every((n) => n === 6)).toBe(true);
  for (let i = 0; i < whole.length; i++)
    expect(Math.abs(film.sum[i]! - whole[i]!)).toBeLessThanOrEqual(
      1e-3 * (1 + Math.abs(whole[i]!)),
    );
});

test('odšumění zachová jas a ubere zrno, po pásech vyjde stejně jako vcelku', () => {
  const s = scene(box(3, 2.5, 2).slice(0, 5), { skyLux: 9000 });
  const camera: TraceCamera = { position: [2, 1, 0], target: [-3, 1, 0], fovDeg: 50 };
  const film = shoot(s, camera, 8, 48);
  const key = filmKey(film);
  const smooth = denoise(film, key);
  const raw = Array.from({ length: 48 * 48 }, (_, i) => film.sum[i * FILM_CHANNELS + 1]! / 8);
  const clean = Array.from({ length: 48 * 48 }, (_, i) => smooth[i * 3 + 1]!);
  const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  // rozdíl sousedů v řádku je skoro celý šum
  const grain = (v: number[]) =>
    avg(v.flatMap((x, i) => (i % 48 ? [Math.abs(x - v[i - 1]!)] : []))) / avg(v);
  expect(avg(clean) / avg(raw)).toBeGreaterThan(0.95);
  expect(avg(clean) / avg(raw)).toBeLessThan(1.05);
  expect(grain(clean)).toBeLessThan(grain(raw) / 3);
  expect(evOf(12.5)).toBeCloseTo(Math.log2(100), 9);

  const tall = createFilm(8, 600);
  for (let i = 0; i < tall.samples.length; i++) {
    tall.samples[i] = 1;
    for (let k = 0; k < FILM_CHANNELS; k++)
      tall.sum[i * FILM_CHANNELS + k] = film.sum[((i * 7) % 2304) * FILM_CHANNELS + k]!;
  }
  const strips = developFilm(tall, key, true);
  const at = (rows: number) => strips.subarray(rows * 32, rows * 32 + 32);
  const shifted = createFilm(8, 400);
  shifted.sum.set(tall.sum.subarray(200 * 8 * FILM_CHANNELS));
  shifted.samples.fill(1);
  // řádek 300 leží v obou filmech dál od kraje, než kam filtr dosáhne
  expect([...at(300)]).toEqual([...developFilm(shifted, key, true).subarray(3200, 3232)]);
});
