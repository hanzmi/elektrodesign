import { type Id, type Project } from '@ed/core';
import {
  DEFAULT_LOOKS,
  type ModelInstance,
  type VisualPatch,
  type VisualType,
  type Xyz,
  visualScene,
} from '@ed/geometry';
import {
  type ModelData,
  type ModelLight,
  type ModelMaterial,
  type ModelNode,
  type ModelPart,
  imageMime,
  readModel,
} from './glb';

/**
 * Dům jako výměnný model: stejné plochy jako realistický pohled, v metrech a v osách glTF
 * (x doprava, y nahoru, z podle osy y výkresu). Model, obrázek i balíček pro Blender se skládají
 * odtud, takže mají stejná ID, materiály a rozměry.
 */
export interface HouseTube {
  sourceId: Id;
  floorId: Id;
  layer: string;
  /** Osy projektu v mm: x, y výkresu a výška. */
  a: readonly [number, number, number];
  b: readonly [number, number, number];
  /** null = rozměr není zadaný, kreslí se tenká osa. */
  diameterMm: number | null;
  color: string;
}
export interface HouseCamera {
  id: string;
  name: string;
  /** Osy projektu v mm. */
  position: Xyz;
  target: Xyz;
  fovDeg: number;
}
export interface HouseLamp {
  id: Id;
  name: string;
  floorId: Id;
  /** Osy projektu v mm; u pásku jeho začátek a konec. */
  a: Xyz;
  b: Xyz;
  lumens: number;
  /** Barva světla lineárně, nejvyšší složka 1. */
  rgb: [number, number, number];
  /** Celý úhel kužele; null = svítí všemi směry. */
  beamDeg: number | null;
  /** Svítí nahoru. */
  up?: boolean;
  /** Barvu neuvádí výrobek ani návrh. */
  assumedColor?: boolean;
}
export interface HouseModelOptions {
  /** Příloha projektu podle názvu, null = chybí. */
  asset: (id: string) => Uint8Array | null;
  name: (type: VisualType | 'pipe' | 'instance') => string;
  /** Terén, sousední stavby, ploty a stromy. */
  surroundings?: boolean;
  furniture?: boolean;
  /** Obraz pro vlastní potřebu smí ukázat i model, jehož soubor se předat nesmí. */
  ownUse?: boolean;
  tubes?: readonly HouseTube[];
  cameras?: readonly HouseCamera[];
  lamps?: readonly HouseLamp[];
  /** Směr ke Slunci v osách obrazu a osvětlenost kolmé plochy. */
  sun?: { direction: Xyz; lux: number } | undefined;
}
export type ModelGap =
  /** Příloha v projektu není. */
  | 'missingTexture'
  | 'missingModel'
  /** Licence modelu nedovoluje předání. */
  | 'excludedModel'
  /** Soubor modelu nejde přečíst. */
  | 'brokenModel'
  /** Trubka bez zadaného průměru je jen osa 10 mm. */
  | 'noDiameter'
  /** Tvar doplněný jen pro obraz. */
  | 'schematic';
export interface HouseModel {
  data: ModelData;
  /** Bod projektu (x, výška, y) v počátku modelu, mm. */
  originMm: Xyz;
  objects: number;
  triangles: number;
  gaps: { code: ModelGap; what: string; n: number }[];
}

const SURROUNDINGS: ReadonlySet<VisualType> = new Set([
  'ground',
  'paving',
  'neighbour',
  'fence',
  'plant',
]);
/** Barva z #rrggbb do lineárního prostoru, ve kterém počítá glTF. */
export function linearColor(hex: string): [number, number, number] {
  const c = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [c(1), c(3), c(5)];
}

export function houseModel(p: Project, o: HouseModelOptions): HouseModel {
  const scene = visualScene(p);
  const gaps = new Map<string, HouseModel['gaps'][number]>();
  const gap = (code: ModelGap, what: string, n = 1) => {
    const key = code + what;
    const g = gaps.get(key) ?? { code, what, n: 0 };
    g.n += n;
    gaps.set(key, g);
  };
  // počátek na celé metry, aby malá čísla neztrácela přesnost a dva exporty na sebe seděly
  const house = scene.patches.filter((x) => !SURROUNDINGS.has(x.type));
  const origin = originOf(house.length ? house : scene.patches);
  const local = ([x, y, z]: readonly [number, number, number]): Xyz => [
    (x - origin[0]) / 1000,
    (y - origin[1]) / 1000,
    (z - origin[2]) / 1000,
  ];
  /** Osy projektu (x, y výkresu, výška) → osy modelu. */
  const fromPlan = ([x, y, z]: readonly [number, number, number]) => local([x, z, y]);

  const data: ModelData = { parts: [], images: [] };
  const imageIndex = new Map<string, number | null>();
  const image = (assetId: string, name: string) => {
    let i = imageIndex.get(assetId);
    if (i === undefined) {
      const bytes = o.asset(assetId);
      const mime = bytes && imageMime(bytes);
      if (!mime) gap('missingTexture', name);
      i = mime ? data.images.push({ mime, bytes: bytes! }) - 1 : null;
      imageIndex.set(assetId, i);
    }
    return i;
  };
  const byFloor = new Map<Id, ModelNode[]>();
  const put = (floorId: Id, node: ModelNode) => {
    const list = byFloor.get(floorId);
    if (list) list.push(node);
    else byFloor.set(floorId, [node]);
  };

  // ---- plochy: jeden objekt za prvek, druh a materiál
  const groups = new Map<string, VisualPatch[]>();
  for (const x of scene.patches) {
    if (!o.surroundings && SURROUNDINGS.has(x.type)) continue;
    if (o.furniture === false && x.type === 'furniture') continue;
    const key = [x.sourceId, x.floorId, x.type, x.look.material?.id].join('|');
    const list = groups.get(key);
    if (list) list.push(x);
    else groups.set(key, [x]);
  }
  for (const list of groups.values()) {
    const [first] = list as [VisualPatch];
    const own = first.look.material;
    const base = DEFAULT_LOOKS[first.type];
    const look = own ?? base;
    const texture = own?.texture && image(own.texture.assetId, own.texture.name);
    const normal = own?.normal && image(own.normal.assetId, own.normal.name);
    const opacity = look.opacity ?? 1;
    const material: ModelMaterial = {
      name: own?.name ?? o.name(first.type),
      color: [...linearColor(look.color), opacity],
      ...{ roughness: look.roughness, metalness: look.metalness, emissive: [0, 0, 0] },
      ...{ doubleSided: false, blend: opacity < 1 },
      ...{ texture: texture ?? null, normal: normal ?? null },
    };
    const mapped = material.texture !== null || material.normal !== null;
    const size = own?.texture ?? { widthMm: 1000, heightMm: 1000, rotationDeg: 0 };
    if (list.some((x) => x.schematic)) gap('schematic', o.name(first.type));
    const node = { id: first.sourceId, druh: first.type, podlazi: first.floorId };
    put(first.floorId, {
      name: o.name(first.type) + ' ' + first.sourceId.slice(-6),
      extras: node,
      part: [data.parts.push(patchPart(list, local, material, mapped ? size : null)) - 1],
    });
  }

  // ---- nábytek s modelem: geometrie jednou, kusy jen odkazují
  const models = new Map<string, number[] | null>();
  const load = (i: ModelInstance): number[] | null => {
    const known = models.get(i.modelId);
    if (known !== undefined) return known;
    const m = p.visual!.models!.find((x) => x.id === i.modelId)!;
    const read = (): number[] | null => {
      if (!m.shareable && !o.ownUse) return (gap('excludedModel', m.name), null);
      const bytes = o.asset(m.assetId);
      if (!bytes) return (gap('missingModel', m.name), null);
      try {
        const file = readModel('model.glb', bytes);
        const shift = data.images.length;
        data.images.push(...file.images);
        const at = (x: number | null) => (x === null ? null : x + shift);
        return file.parts.map(
          ({ material: q, ...part }) =>
            data.parts.push({
              ...part,
              material: { ...q, texture: at(q.texture), normal: at(q.normal) },
            }) - 1,
        );
      } catch {
        return (gap('brokenModel', m.name), null);
      }
    };
    const parts = read();
    models.set(i.modelId, parts);
    return parts;
  };
  if (o.furniture !== false)
    for (const i of scene.instances) {
      const part = load(i);
      if (!part) continue;
      // matice převádí soubor do mm projektu, uzel chce metry od počátku
      const matrix = i.matrix.map((v, k) =>
        k % 4 === 3 ? v : (v - (k >= 12 ? origin[k - 12]! : 0)) / 1000,
      );
      put(i.floorId, {
        name: o.name('instance') + ' ' + i.equipmentId.slice(-6),
        extras: { id: i.equipmentId, druh: 'furniture', podlazi: i.floorId },
        ...{ part, matrix },
      });
    }

  // ---- rozvody
  const tubes = new Map<string, HouseTube[]>();
  for (const x of o.tubes ?? []) {
    if (x.diameterMm === null) gap('noDiameter', x.layer);
    const key = [x.sourceId, x.floorId, x.layer].join('|');
    const list = tubes.get(key);
    if (list) list.push(x);
    else tubes.set(key, [x]);
  }
  for (const list of tubes.values()) {
    const [first] = list as [HouseTube];
    put(first.floorId, {
      name: `${o.name('pipe')} ${first.layer} ${first.sourceId.slice(-6)}`,
      extras: { id: first.sourceId, druh: first.layer, podlazi: first.floorId },
      part: [data.parts.push(tubePart(list, fromPlan)) - 1],
    });
  }

  // ---- světla a kamery
  for (const x of o.lamps ?? []) {
    const length = Math.hypot(...[0, 1, 2].map((k) => x.b[k]! - x.a[k]!));
    // pásek jako řada bodů po nejvýš 300 mm se stejným součtem toku
    const n = Math.max(1, Math.ceil(length / 300));
    for (let i = 0; i < n; i++) {
      const at = [0, 1, 2].map((k) => x.a[k]! + ((i + 0.5) / n) * (x.b[k]! - x.a[k]!)) as Xyz;
      const light: ModelLight = lampLight(x, x.lumens / n);
      put(x.floorId, {
        name: x.name + (n > 1 ? ` ${i + 1}` : ''),
        extras: { id: x.id, druh: 'light', podlazi: x.floorId },
        // světlo glTF svítí ve směru −z, svítidlo dolů nebo nahoru
        matrix: aim(fromPlan(at), [0, x.up ? 1 : -1, 0]),
        light,
      });
    }
  }
  const roots: ModelNode[] = p.floorOrder.flatMap((id) => {
    const children = byFloor.get(id);
    return children ? [{ name: p.floors[id]!.name, extras: { id, druh: 'floor' }, children }] : [];
  });
  if (o.sun && o.sun.lux > 0) {
    const [x, y, z] = o.sun.direction;
    roots.push({
      name: 'Slunce',
      matrix: aim([x * 50, y * 50, z * 50], [-x, -y, -z]),
      light: { type: 'directional', color: [1, 1, 1], intensity: o.sun.lux },
    });
  }
  for (const c of o.cameras ?? []) {
    const [from, to] = [fromPlan(c.position), fromPlan(c.target)];
    roots.push({
      name: c.name,
      extras: { id: c.id, druh: 'camera' },
      matrix: aim(from, [to[0] - from[0], to[1] - from[1], to[2] - from[2]]),
      camera: { yfov: (c.fovDeg * Math.PI) / 180, znear: 0.05, zfar: 2000 },
    });
  }
  data.nodes = roots;
  const list = [...byFloor.values()].flat();
  return {
    data,
    originMm: origin,
    objects: list.filter((n) => n.part).length,
    triangles: list.reduce(
      (s, n) => s + (n.part ?? []).reduce((k, i) => k + data.parts[i]!.indices.length / 3, 0),
      0,
    ),
    gaps: [...gaps.values()],
  };
}

function originOf(patches: readonly VisualPatch[]): Xyz {
  const min = [Infinity, 0, Infinity];
  const max = [-Infinity, 0, -Infinity];
  for (const { positions } of patches)
    for (let i = 0; i < positions.length; i++)
      if (i % 3 !== 1) {
        min[i % 3] = Math.min(min[i % 3]!, positions[i]!);
        max[i % 3] = Math.max(max[i % 3]!, positions[i]!);
      }
  const at = (k: number) =>
    Number.isFinite(min[k]!) ? Math.round((min[k]! + max[k]!) / 2000) * 1000 : 0;
  return [at(0), 0, at(2)];
}
function patchPart(
  list: readonly VisualPatch[],
  local: (q: readonly [number, number, number]) => Xyz,
  material: ModelMaterial,
  size: { widthMm: number; heightMm: number; rotationDeg: number } | null,
): ModelPart {
  const n = list.reduce((s, x) => s + x.positions.length / 3, 0);
  const positions = new Float32Array(n * 3);
  const normals = new Float32Array(n * 3);
  const uvs = size && new Float32Array(n * 2);
  const turn = ((size?.rotationDeg ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  let at = 0;
  for (const x of list) {
    for (let i = 0; i < x.positions.length; i += 3, at++) {
      const q = [x.positions[i]!, x.positions[i + 1]!, x.positions[i + 2]!] as const;
      positions.set(local(q), at * 3);
      for (let k = 0; k < 3; k++) normals[at * 3 + k] = x.normals[i + k]!;
      if (!uvs || !size) continue;
      const [u, v] = [x.uvs[(i / 3) * 2]!, x.uvs[(i / 3) * 2 + 1]!];
      uvs[at * 2] = (cos * u + sin * v) / size.widthMm;
      // glTF má počátek obrázku vlevo nahoře
      uvs[at * 2 + 1] = 1 - (-sin * u + cos * v) / size.heightMm;
    }
  }
  const indices = Uint32Array.from({ length: n }, (_, i) => i);
  return { name: '', material, positions, normals, uvs, indices };
}
/** Trubky jako osmiboké hranoly s hladkými boky a uzavřenými konci. */
function tubePart(
  list: readonly HouseTube[],
  at: (q: readonly [number, number, number]) => Xyz,
): ModelPart {
  const SIDES = 8;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const x of list) {
    const [a, b] = [at(x.a), at(x.b)];
    const d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    if (!d) continue;
    const [u, v] = basis(d);
    const r = (x.diameterMm ?? 10) / 2000;
    const ring = (i: number) => {
      const t = (i * 2 * Math.PI) / SIDES;
      return [0, 1, 2].map((k) => u[k]! * Math.cos(t) + v[k]! * Math.sin(t));
    };
    const vertex = (q: Xyz, n: readonly number[], off: readonly number[]) => {
      positions.push(q[0] + off[0]! * r, q[1] + off[1]! * r, q[2] + off[2]! * r);
      normals.push(...n);
      return positions.length / 3 - 1;
    };
    const s = positions.length / 3;
    for (let i = 0; i < SIDES; i++) {
      const n = ring(i);
      vertex(a, n, n);
      vertex(b, n, n);
    }
    for (let i = 0; i < SIDES; i++) {
      const [p0, p1] = [s + i * 2, s + ((i + 1) % SIDES) * 2];
      indices.push(p0, p1, p1 + 1, p0, p1 + 1, p0 + 1);
    }
    for (const [q, sign] of [
      [a, -1],
      [b, 1],
    ] as const) {
      const n = d.map((w) => w * sign);
      const c = vertex(q, n, [0, 0, 0]);
      const rim = Array.from({ length: SIDES }, (_, i) => vertex(q, n, ring(i)));
      rim.forEach((m, i) => {
        const next = rim[(i + 1) % SIDES]!;
        indices.push(c, ...(sign > 0 ? [m, next] : [next, m]));
      });
    }
  }
  return {
    ...{ name: '', uvs: null },
    material: {
      ...{ name: list[0]!.layer, color: [...linearColor(list[0]!.color), 1] },
      ...{ roughness: 0.5, metalness: 0, emissive: [0, 0, 0] },
      ...{ doubleSided: false, blend: false, texture: null, normal: null },
    },
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint32Array.from(indices),
  };
}
function lampLight(x: HouseLamp, lumens: number): ModelLight {
  const color = x.rgb;
  if (x.beamDeg === null || x.beamDeg >= 180)
    return { type: 'point', color, intensity: lumens / (4 * Math.PI) };
  const half = Math.max(0.01, (x.beamDeg * Math.PI) / 360);
  return {
    ...{ type: 'spot', color, intensity: lumens / (2 * Math.PI * (1 - Math.cos(half))) },
    ...{ outer: half, inner: half * 0.7 },
  };
}
type V = readonly number[];
const cross = (a: V, b: V): Xyz => [
  a[1]! * b[2]! - a[2]! * b[1]!,
  a[2]! * b[0]! - a[0]! * b[2]!,
  a[0]! * b[1]! - a[1]! * b[0]!,
];
function unit(v: V): Xyz | null {
  const l = Math.hypot(...v);
  return l > 1e-9 ? [v[0]! / l, v[1]! / l, v[2]! / l] : null;
}
/** Dva kolmé směry tak, že u × v = d. */
function basis(d: V): [Xyz, Xyz] {
  const u = unit(cross(Math.abs(d[1]!) > 0.9 ? [1, 0, 0] : [0, 1, 0], d))!;
  return [u, cross(d, u)];
}
/** Matice uzlu, který stojí v `at` a dívá se směrem `dir` (osa −z, nahoru y). */
function aim(at: V, dir: V): number[] {
  const z = unit(dir.map((v) => -v)) ?? [0, 0, 1];
  const x = unit(cross(Math.abs(z[1]!) > 0.9999 ? [0, 0, 1] : [0, 1, 0], z))!;
  const y = cross(z, x);
  return [...x, 0, ...y, 0, ...z, 0, ...at, 1].map(Number);
}
