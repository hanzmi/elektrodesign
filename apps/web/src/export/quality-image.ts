import type { Project, ViewImage, VisualView } from '@ed/core';
import { COLOR_DEFAULTS } from '@ed/electrical';
import {
  type Film,
  type TraceCamera,
  type TraceLight,
  type TraceMaterial,
  type TraceScene,
  type TraceTexture,
  type TraceTile,
  type Tracer,
  addTile,
  createFilm,
  createTracer,
  developFilm,
  evOf,
  FILM_CHANNELS,
  filmKey,
  keyOf,
  projectSun,
  sceneRevision,
  tilesOf,
  withoutShape,
} from '@ed/geometry';
import { type ModelImage, type ModelNode, writePng } from '@ed/io';
import type { TFunction } from 'i18next';
import { type HandoverInput, houseScene } from './house-model';

/**
 * Kvalitní obrázek ze stejného modelu, jaký se předává do Blenderu. Bez DOM: okno ho počítá ve
 * vláknech po dlaždicích, MCP v jednom kroku. Luxy se z něj nečtou, ty počítá Osvětlení.
 */
export type ImageView = Pick<VisualView, 'position' | 'target' | 'fovDeg'>;
export const IMAGE_PRESETS = {
  draft: { width: 960, height: 540, samples: 16 },
  fullHd: { width: 1920, height: 1080, samples: 32 },
  ultraHd: { width: 3840, height: 2160, samples: 32 },
} as const;
export type ImagePreset = keyof typeof IMAGE_PRESETS;
export const imageSettings = (preset: ImagePreset, at: string): ViewImage => ({
  ...IMAGE_PRESETS[preset],
  ...{ at, bounces: 5, denoise: true, lights: true, ev: null },
});

export interface ImageScene {
  trace: TraceScene;
  camera: TraceCamera;
  info: {
    revision: string;
    place: string;
    /** Místní čas stavby. */
    local: string;
    sunElevationDeg: number;
    /** Součet toku navržených svítidel. */
    lumens: number;
    triangles: number;
  };
  /** V čem se obraz liší od zadaných materiálů a od skutečnosti. */
  notes: string[];
}
export type Decode = (image: ModelImage) => Promise<TraceTexture | null>;

/**
 * Osvětlenost vodorovné plochy jasnou oblohou (IES: 800 + 15 500 · √sin h lx). Pod obzorem klesá
 * po přímce v logaritmu k 3,4 lx na konci občanského soumraku a dál k hvězdné obloze.
 */
export function skyLux(elevationDeg: number): number {
  if (elevationDeg >= 0) return 800 + 15_500 * Math.sqrt(Math.sin((elevationDeg * Math.PI) / 180));
  const at = Math.log(800) + (elevationDeg / -6) * (Math.log(3.4) - Math.log(800));
  return Math.max(0.002, Math.exp(at));
}

export async function imageScene(
  p: Project,
  view: ImageView,
  image: ViewImage,
  x: HandoverInput,
  t: TFunction,
  decode: Decode,
): Promise<ImageScene> {
  const utcMs = Date.parse(image.at);
  const house = houseScene(
    p,
    { furniture: true, surroundings: true, lights: image.lights, utcMs, ownUse: true },
    x,
    t,
  );
  const sun = projectSun(p, utcMs);
  const { parts, images, nodes } = house.data;
  const notes = [
    ...withoutShape(p).map((m) => t('houseModel.omitted.shape.' + m.kind, { n: m.n })),
    ...house.gaps
      .filter((g) => g.code !== 'noDiameter')
      .map((g) => t('houseModel.gap.' + g.code, { what: g.what, n: g.n })),
  ];

  // ---- textury
  const textures: TraceTexture[] = [];
  const index: (number | null)[] = [];
  for (const i of images) {
    const found = await decode(i).catch(() => null);
    index.push(found ? textures.push(found) - 1 : null);
  }
  const lost = index.filter((i) => i === null).length;
  if (lost) notes.push(t('qualityImage.note.texture', { n: lost }));

  const materials: TraceMaterial[] = parts.map(({ material: m }) => ({
    color: [m.color[0], m.color[1], m.color[2]],
    ...{ opacity: m.blend ? m.color[3] : 1, roughness: m.roughness, metalness: m.metalness },
    texture: m.texture === null ? null : index[m.texture]!,
    normal: m.normal === null ? null : index[m.normal]!,
    glass: m.blend && m.color[3] < 1 && m.texture === null && m.roughness <= 0.2,
  }));
  if (materials.some((m) => m.glass)) notes.push(t('qualityImage.note.glass'));

  // ---- strom uzlů se rozvine na trojúhelníky v metrech
  const flat: { part: number; matrix: number[] }[] = [];
  const lights: TraceLight[] = [];
  let triangles = 0;
  const walk = (n: ModelNode, parent: number[]) => {
    const m = n.matrix ? multiply(parent, n.matrix) : parent;
    for (const part of n.part ?? []) {
      flat.push({ part, matrix: m });
      triangles += parts[part]!.indices.length / 3;
    }
    const l = n.light;
    if (l && l.type !== 'directional') {
      const spot = l.type === 'spot' ? l : null;
      lights.push({
        position: [m[12]!, m[13]!, m[14]!],
        direction: [-m[8]!, -m[9]!, -m[10]!],
        cosInner: spot ? Math.cos(spot.inner) : -1,
        cosOuter: spot ? Math.cos(spot.outer) : -1,
        candela: [l.color[0] * l.intensity, l.color[1] * l.intensity, l.color[2] * l.intensity],
        radius: 0.03,
      });
    }
    n.children?.forEach((c) => walk(c, m));
  };
  nodes!.forEach((n) => walk(n, IDENTITY));

  // ---- bez nakresleného terénu dům stojí na rovině, jinak by nevrhal stín
  const extra: number[] = [];
  const extraMaterial: number[] = [];
  const [ox, oy, oz] = house.originMm;
  const terrain = (n: ModelNode): boolean =>
    n.extras?.['druh'] === 'ground' || !!n.children?.some(terrain);
  if (!nodes!.some(terrain)) {
    const near = p.floorOrder.map((id) => p.floors[id]!.elevationMm);
    const level = near.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a), Infinity);
    const y = (level - PLANE_BELOW_MM - oy) / 1000;
    const [a, b, c, d] = [
      [-PLANE_M, y, -PLANE_M],
      [-PLANE_M, y, PLANE_M],
      [PLANE_M, y, PLANE_M],
      [PLANE_M, y, -PLANE_M],
    ] as const;
    const own = materials.push({
      ...{ color: [0.205, 0.2, 0.17], opacity: 1, roughness: 1, metalness: 0 },
      ...{ texture: null, normal: null, glass: false },
    });
    extra.push(...a, ...b, ...c, ...a, ...c, ...d);
    extraMaterial.push(own - 1, own - 1);
    notes.push(t('qualityImage.note.plane'));
  }
  // ---- svítící plošky svítidel; osvětluje jejich světlo, samy jsou jen vidět
  for (const lamp of house.lamps) {
    const at = (q: readonly [number, number, number]) => [
      (q[0] - ox) / 1000,
      (q[2] - oy) / 1000,
      (q[1] - oz) / 1000,
    ];
    const [a, b] = [at(lamp.a), at(lamp.b)] as [number[], number[]];
    const length = Math.hypot(b[0]! - a[0]!, b[2]! - a[2]!);
    const strip = length > 0.05;
    const [ux, uz] = strip ? [(b[0]! - a[0]!) / length, (b[2]! - a[2]!) / length] : [1, 0];
    const half = strip ? 0.006 : 0.04;
    const ends = strip ? [0, length] : [-half, half];
    const quad = (
      [
        [0, -1],
        [1, -1],
        [1, 1],
        [0, 1],
      ] as const
    ).map(([e, s]) => [
      a[0]! + ux * ends[e]! - uz * half * s,
      a[1]! + (b[1]! - a[1]!) * e,
      a[2]! + uz * ends[e]! + ux * half * s,
    ]);
    const nits = lamp.lumens / (Math.PI * (strip ? length : 2 * half) * 2 * half);
    const y = 0.2126 * lamp.rgb[0] + 0.7152 * lamp.rgb[1] + 0.0722 * lamp.rgb[2] || 1;
    const emission = lamp.rgb.map((c) => (c * nits) / y) as [number, number, number];
    const own = materials.push({
      ...{ color: [1, 1, 1], opacity: 1, roughness: 1, metalness: 0 },
      ...{ texture: null, normal: null, glass: false, emission },
    });
    for (const k of [0, 1, 2, 0, 2, 3]) extra.push(...quad[k]!);
    extraMaterial.push(own - 1, own - 1);
  }
  const count = triangles + extraMaterial.length;
  const trace: TraceScene = {
    positions: new Float32Array(count * 9),
    normals: new Float32Array(count * 9),
    uvs: new Float32Array(count * 6),
    material: new Uint16Array(count),
    ...{ materials, textures, lights, skyLux: skyLux(sun.elevationDeg) },
    sun: house.sun ? { direction: house.sun.direction, lux: house.sun.lux } : null,
  };
  let at = 0;
  for (const { part, matrix: m } of flat) {
    const q = parts[part]!;
    for (let i = 0; i < q.indices.length; i++) {
      const v = q.indices[i]!;
      const o = at * 9 + (i % 3) * 3;
      for (let k = 0; k < 3; k++) {
        let [pos, nor] = [m[12 + k]!, 0];
        for (let c = 0; c < 3; c++) {
          pos += m[c * 4 + k]! * q.positions[v * 3 + c]!;
          nor += m[c * 4 + k]! * (q.normals[v * 3 + c] ?? 0);
        }
        trace.positions[o + k] = pos;
        trace.normals[o + k] = nor;
      }
      if (q.uvs) {
        trace.uvs[at * 6 + (i % 3) * 2] = q.uvs[v * 2]!;
        trace.uvs[at * 6 + (i % 3) * 2 + 1] = q.uvs[v * 2 + 1]!;
      }
      if (i % 3 === 2) trace.material[at++] = part;
    }
  }
  trace.positions.set(extra, at * 9);
  extraMaterial.forEach((m, i) => (trace.material[at + i] = m));

  if (house.lamps.length) {
    notes.push(t('qualityImage.note.lamp'));
    const plain = house.lamps.filter((l) => l.assumedColor).length;
    if (plain) notes.push(t('qualityImage.note.color', { n: plain, k: COLOR_DEFAULTS.colorK }));
  }
  if (sun.setup.sample.length)
    notes.push(
      t('qualityImage.note.sample', {
        list: sun.setup.sample.map((s) => t('visual.sun.missing.' + s)).join(', '),
      }),
    );
  notes.push(t('qualityImage.note.sky'));
  const point = (q: VisualView['position']): [number, number, number] => [
    (q.x - ox) / 1000,
    (q.z - oy) / 1000,
    (q.y - oz) / 1000,
  ];
  return {
    trace,
    camera: { position: point(view.position), target: point(view.target), fovDeg: view.fovDeg },
    info: {
      ...{ revision: sceneRevision(p), triangles: count },
      place: `${sun.setup.latitude.toFixed(4)}, ${sun.setup.longitude.toFixed(4)}`,
      local: `${sun.local.date} ${sun.local.time}`,
      sunElevationDeg: sun.elevationDeg,
      lumens: house.lamps.reduce((s, l) => s + l.lumens, 0),
    },
    notes,
  };
}

/** Úkoly od středu obrazu po vrstvách, takže se obraz zlepšuje celý najednou. */
export type ImageTile = TraceTile;
export function imageTiles(image: ViewImage): ImageTile[] {
  const tiles = tilesOf(image.width, image.height);
  const out: ImageTile[] = [];
  // první průchod je hned vidět, další jsou delší kvůli menší režii
  for (let from = 0, n = 1; from < image.samples; from += n, n = from < 4 ? 1 : 4)
    for (const x of tiles) out.push({ ...x, from, samples: Math.min(n, image.samples - from) });
  return out;
}

export interface FinishedImage {
  png: Uint8Array;
  meta: ReturnType<typeof imageMeta>;
}
export function imageMeta(
  house: string,
  name: string,
  view: ImageView,
  image: ViewImage,
  scene: ImageScene['info'],
  notes: readonly string[],
  ev: number,
  samples: number,
) {
  return {
    ...{ stavba: house, pohled: name, revize: scene.revision },
    kamera: { poloha: view.position, cil: view.target, uhelDeg: view.fovDeg },
    ...{ okamzik: image.at, mistniCas: scene.local, zemepisnaPoloha: scene.place },
    slunceNadObzoremDeg: Math.round(scene.sunElevationDeg * 10) / 10,
    svitidlaLm: Math.round(scene.lumens),
    ...{ sirka: image.width, vyska: image.height, odrazy: image.bounces },
    paprskuNaBod: Math.round(samples * 10) / 10,
    ...{ odsumeni: image.denoise, expoziceEV: Math.round(ev * 100) / 100 },
    ...{ trojuhelniku: scene.triangles, odlisnosti: notes },
  };
}
/** Hotový PNG s popisem uvnitř; stejný film dá při jiné expozici jen jinou jasnost. */
export function finishImage(
  house: string,
  name: string,
  view: ImageView,
  image: ViewImage,
  scene: Pick<ImageScene, 'info' | 'notes'>,
  film: Film,
): FinishedImage {
  const key = image.ev === null ? filmKey(film) : keyOf(image.ev);
  const data = developFilm(film, key, image.denoise);
  const done = film.samples.reduce((a, b) => a + b, 0) / film.samples.length;
  const meta = imageMeta(house, name, view, image, scene.info, scene.notes, evOf(key || 1), done);
  return {
    png: writePng(
      { width: film.width, height: film.height, data },
      {
        Title: `${house} – ${name}`,
        Software: 'Stavonaut',
        Description: JSON.stringify(meta),
      },
    ),
    meta,
  };
}
export function renderTile(tracer: Tracer, scene: ImageScene, image: ViewImage, tile: ImageTile) {
  const out = new Float32Array(tile.width * tile.height * FILM_CHANNELS);
  tracer.tile(scene.camera, image, tile, image.bounces, out);
  return out;
}
/** Celý obraz v jednom vlákně, pro MCP a testy. */
export async function renderImage(
  p: Project,
  name: string,
  view: ImageView,
  image: ViewImage,
  x: HandoverInput,
  t: TFunction,
  decode: Decode,
): Promise<FinishedImage> {
  const scene = await imageScene(p, view, image, x, t, decode);
  const tracer = createTracer(scene.trace);
  const film = createFilm(image.width, image.height);
  for (const tile of imageTiles(image)) addTile(film, tile, renderTile(tracer, scene, image, tile));
  return finishImage(p.name, name, view, image, scene, film);
}

/** Rovina okolo domu bez terénu: rozměr a hloubka pod podlahou přízemí. */
const PLANE_M = 3000;
const PLANE_BELOW_MM = 150;
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const multiply = (a: number[], b: number[]) =>
  Array.from({ length: 16 }, (_, i) => {
    const [c, r] = [i >> 2, i & 3];
    return [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + r]! * b[c * 4 + k]!, 0);
  });
