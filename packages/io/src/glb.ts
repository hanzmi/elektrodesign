import { strFromU8, strToU8, unzipSync } from 'fflate';

/**
 * Čtení a zápis glTF 2.0 bez prohlížeče. Soubor od uživatele se ověří, síť uzlů se sečte do
 * jednoho dílu na materiál a uloží se jako samostatný GLB. Odkazy ven se nikdy nestahují, jen
 * se vypíšou. Souřadnice zůstávají v jednotkách souboru (podle normy metry, osa y nahoru).
 */
export const MODEL_LIMITS = {
  bytes: 64 * 1024 * 1024,
  unpackedBytes: 256 * 1024 * 1024,
  files: 200,
  triangles: 500_000,
  imageBytes: 32 * 1024 * 1024,
  nodes: 20_000,
};
export class ModelError extends Error {
  override readonly name = 'ModelError';
}

export interface ModelMaterial {
  name: string;
  color: [number, number, number, number];
  roughness: number;
  metalness: number;
  emissive: [number, number, number];
  doubleSided: boolean;
  blend: boolean;
  /** Pořadí obrázku v `images`. */
  texture: number | null;
  normal: number | null;
}
export interface ModelPart {
  name: string;
  /** Zdrojový prvek projektu; jen u vlastního exportu. */
  extras?: Record<string, unknown>;
  material: ModelMaterial;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array | null;
  indices: Uint32Array;
}
export interface ModelImage {
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  bytes: Uint8Array;
}
/** Světlo podle KHR_lights_punctual: cd, u `directional` lx. Svítí ve směru −z uzlu. */
export type ModelLight =
  | { type: 'point' | 'directional'; color: [number, number, number]; intensity: number }
  | {
      type: 'spot';
      color: [number, number, number];
      intensity: number;
      /** Poloviční úhly kužele, rad. */
      inner: number;
      outer: number;
    };
/** Uzel scény. Jeden díl může nést víc uzlů, geometrie se pak nekopíruje. */
export interface ModelNode {
  name: string;
  extras?: Record<string, unknown>;
  /** 4 × 4 po sloupcích. */
  matrix?: number[];
  /** Indexy do `parts`. */
  part?: number[];
  camera?: { yfov: number; znear: number; zfar: number };
  light?: ModelLight;
  children?: ModelNode[];
}
export interface ModelData {
  parts: ModelPart[];
  images: ModelImage[];
  /** Strom scény; bez něj je každý díl samostatný uzel v počátku. */
  nodes?: ModelNode[];
}
export interface ModelRead extends ModelData {
  triangles: number;
  min: [number, number, number];
  max: [number, number, number];
  /** Přílohy, které v souboru chybí nebo vedou mimo něj. */
  missing: string[];
  /** Co se ze souboru nepřevzalo. */
  notes: string[];
}

type Json = Record<string, unknown>;
const object = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const rows = (v: unknown): Json[] => (Array.isArray(v) ? v.map(object) : []);
const num = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const nums = (v: unknown, fallback: number[]) =>
  Array.isArray(v) && v.length === fallback.length && v.every((x) => Number.isFinite(x))
    ? (v as number[])
    : fallback;

const MAGIC = 0x46546c67;
/** Druh obrázku podle obsahu; přípona ani popis v souboru nerozhodují. */
export function imageMime(b: Uint8Array): ModelImage['mime'] | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (
    b.length > 12 &&
    strFromU8(b.subarray(0, 4)) === 'RIFF' &&
    strFromU8(b.subarray(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

/** Balíček glTF s přílohami. Rozbalení se zastaví dřív, než překročí meze. */
export function unpackModelZip(bytes: Uint8Array): Record<string, Uint8Array> {
  let total = 0;
  let count = 0;
  try {
    const files = unzipSync(bytes, {
      filter: (f) => {
        if (f.name.endsWith('/')) return false;
        total += f.originalSize;
        count += 1;
        if (total > MODEL_LIMITS.unpackedBytes || count > MODEL_LIMITS.files)
          throw new ModelError('Balíček je po rozbalení příliš velký.');
        return true;
      },
    });
    const real = Object.values(files).reduce((n, f) => n + f.length, 0);
    if (real > MODEL_LIMITS.unpackedBytes)
      throw new ModelError('Balíček je po rozbalení příliš velký.');
    return files;
  } catch (e) {
    if (e instanceof ModelError) throw e;
    throw new ModelError('Balíček ZIP je poškozený.');
  }
}

/** Cesta přílohy uvnitř balíčku; null = vede ven. */
function inside(base: string, uri: string): string | null {
  let clean: string;
  try {
    clean = decodeURIComponent(uri);
  } catch {
    return null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('/') || clean.includes('\\'))
    return null;
  const path = base.split('/').slice(0, -1);
  for (const part of clean.split('/')) {
    if (part === '..') {
      if (!path.length) return null;
      path.pop();
    } else if (part && part !== '.') path.push(part);
  }
  return path.join('/');
}
function dataUri(uri: string): Uint8Array | null {
  const m = /^data:[^,]*;base64,(.*)$/s.exec(uri);
  if (!m) return null;
  try {
    const raw = atob(m[1]!);
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

type Mat = number[];
const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function multiply(a: Mat, b: Mat): Mat {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}
function nodeMatrix(n: Json): Mat {
  if (n['matrix']) return nums(n['matrix'], IDENTITY);
  const [x, y, z, w] = nums(n['rotation'], [0, 0, 0, 1]) as [number, number, number, number];
  const [sx, sy, sz] = nums(n['scale'], [1, 1, 1]) as [number, number, number];
  const t = nums(n['translation'], [0, 0, 0]);
  return [
    ...[(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0],
    ...[2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0],
    ...[2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0],
    ...[t[0]!, t[1]!, t[2]!, 1],
  ];
}

const SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const TYPES: Record<
  number,
  { bytes: number; max: number; read: (d: DataView, o: number) => number }
> = {
  5120: { bytes: 1, max: 127, read: (d, o) => d.getInt8(o) },
  5121: { bytes: 1, max: 255, read: (d, o) => d.getUint8(o) },
  5122: { bytes: 2, max: 32767, read: (d, o) => d.getInt16(o, true) },
  5123: { bytes: 2, max: 65535, read: (d, o) => d.getUint16(o, true) },
  5125: { bytes: 4, max: 4294967295, read: (d, o) => d.getUint32(o, true) },
  5126: { bytes: 4, max: 1, read: (d, o) => d.getFloat32(o, true) },
};

const SUPPORTED = new Set([
  'KHR_materials_emissive_strength',
  'KHR_mesh_quantization',
  'EXT_texture_webp',
]);
const COMPRESSED = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression'];

/**
 * Přečte GLB, glTF nebo ZIP s glTF a přílohami. `files` jsou místní soubory vybrané spolu
 * s glTF. Poškozený soubor skončí srozumitelnou chybou, nic jiného se nezmění.
 */
export function readModel(
  name: string,
  bytes: Uint8Array,
  files: Readonly<Record<string, Uint8Array>> = {},
): ModelRead {
  if (bytes.length > MODEL_LIMITS.bytes) throw new ModelError('Soubor modelu je větší než 64 MB.');
  const head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const inner = unpackModelZip(bytes);
    const main = Object.keys(inner).filter((k) => /\.(gltf|glb)$/i.test(k) && !/__MACOSX/.test(k));
    if (main.length !== 1)
      throw new ModelError(
        main.length
          ? 'V balíčku je více modelů. Nahrajte je po jednom.'
          : 'V balíčku není model glTF ani GLB.',
      );
    return readModel(main[0]!, inner[main[0]!]!, inner);
  }
  let text: string;
  let chunk: Uint8Array | null = null;
  if (bytes.length >= 20 && head.getUint32(0, true) === MAGIC) {
    if (head.getUint32(4, true) !== 2) throw new ModelError('Podporujeme jen glTF verze 2.');
    if (head.getUint32(8, true) > bytes.length) throw new ModelError('Soubor GLB je neúplný.');
    const length = head.getUint32(12, true);
    if (head.getUint32(16, true) !== 0x4e4f534a || 20 + length > bytes.length)
      throw new ModelError('Soubor GLB je poškozený.');
    text = strFromU8(bytes.subarray(20, 20 + length));
    const at = 20 + length;
    if (at + 8 <= bytes.length && head.getUint32(at + 4, true) === 0x004e4942) {
      const size = head.getUint32(at, true);
      if (at + 8 + size > bytes.length) throw new ModelError('Soubor GLB je neúplný.');
      chunk = bytes.subarray(at + 8, at + 8 + size);
    }
  } else if (/^\s*\{/.test(strFromU8(bytes.subarray(0, 64)).replace(/^\uFEFF/, '')))
    text = strFromU8(bytes).replace(/^\uFEFF/, '');
  else throw new ModelError('Soubor není GLB ani glTF.');

  let json: Json;
  try {
    json = object(JSON.parse(text));
  } catch {
    throw new ModelError('Popis modelu uvnitř souboru je poškozený.');
  }
  if (!String(object(json['asset'])['version'] ?? '').startsWith('2'))
    throw new ModelError('Podporujeme jen glTF verze 2.');
  const required = Array.isArray(json['extensionsRequired'])
    ? json['extensionsRequired'].map(String)
    : [];
  if (required.some((x) => COMPRESSED.includes(x)))
    throw new ModelError(
      'Model má komprimovanou geometrii. Uložte ho prosím bez komprese Draco nebo meshopt.',
    );
  const notes: string[] = [];
  const missing: string[] = [];
  const unknown = required.filter((x) => !SUPPORTED.has(x));
  if (unknown.length) notes.push(`Nepodporované rozšíření: ${unknown.join(', ')}.`);
  if (rows(json['animations']).length) notes.push('Animace se nepřevzaly.');
  if (rows(json['skins']).length) notes.push('Kostra se nepřevzala, model je v základní poloze.');

  function attachment(uri: string): Uint8Array | null {
    const own = uri.startsWith('data:') ? dataUri(uri) : null;
    if (own) return own;
    const path = uri.startsWith('data:') ? null : inside(name, uri);
    const found = path === null ? undefined : (files[path] ?? files[path.split('/').at(-1)!]);
    if (found) return found;
    missing.push(uri.startsWith('data:') ? 'vložená data' : uri.slice(0, 200));
    return null;
  }

  const buffers = rows(json['buffers']).map((b, i) => {
    const length = num(b['byteLength'], -1);
    const data = typeof b['uri'] === 'string' ? attachment(b['uri']) : i === 0 ? chunk : null;
    if (!data) throw new ModelError('Chybí data geometrie. Nahrajte i přiložený soubor .bin.');
    if (length < 0 || length > data.length)
      throw new ModelError('Data geometrie jsou kratší, než soubor uvádí.');
    return data.subarray(0, length);
  });
  const views = rows(json['bufferViews']);
  function view(index: unknown) {
    const v = views[num(index, -1)];
    const data = v && buffers[num(v['buffer'], -1)];
    if (!v || !data) throw new ModelError('Soubor odkazuje na neexistující data.');
    const offset = num(v['byteOffset'], 0);
    const length = num(v['byteLength'], -1);
    if (offset < 0 || length < 0 || offset + length > data.length)
      throw new ModelError('Data v souboru přesahují jeho konec.');
    return { bytes: data.subarray(offset, offset + length), stride: num(v['byteStride'], 0) };
  }
  const accessors = rows(json['accessors']);
  const limit = MODEL_LIMITS.triangles * 3;
  function accessor(index: unknown, width: number): Float64Array {
    const a = accessors[num(index, -1)];
    const type = a && TYPES[num(a['componentType'], 0)];
    const n = a && SIZE[String(a['type'])];
    const count = a ? num(a['count'], -1) : -1;
    if (!a || !type || n !== width || !Number.isInteger(count) || count < 0)
      throw new ModelError('Neplatný popis dat geometrie.');
    if (count > limit)
      throw new ModelError('Model je příliš podrobný, nejvýše 500 000 trojúhelníků.');
    if (a['sparse']) throw new ModelError('Řídká data geometrie nepodporujeme.');
    const out = new Float64Array(count * n);
    if (a['bufferView'] === undefined) return out;
    const v = view(a['bufferView']);
    const start = num(a['byteOffset'], 0);
    const stride = v.stride || type.bytes * n;
    if (count && (start < 0 || start + stride * (count - 1) + type.bytes * n > v.bytes.length))
      throw new ModelError('Data v souboru přesahují jeho konec.');
    const d = new DataView(v.bytes.buffer, v.bytes.byteOffset, v.bytes.byteLength);
    const scale = a['normalized'] === true ? 1 / type.max : 1;
    for (let i = 0; i < count; i++)
      for (let k = 0; k < n; k++)
        out[i * n + k] = type.read(d, start + i * stride + k * type.bytes) * scale;
    return out;
  }

  // ---- obrázky a materiály
  const images: ModelImage[] = [];
  const sources = rows(json['images']);
  const loaded = new Map<number, number | null>();
  function image(textureInfo: unknown): number | null {
    const info = object(textureInfo);
    if (info['index'] === undefined) return null;
    if (object(info['extensions'])['KHR_texture_transform'])
      note('Posun a natočení textury se nepřevzaly.');
    const tex = rows(json['textures'])[num(info['index'], -1)];
    const webp = object(object(tex?.['extensions'])['EXT_texture_webp'])['source'];
    const index = num(webp ?? tex?.['source'], -1);
    if (loaded.has(index)) return loaded.get(index)!;
    const src = sources[index];
    let found: number | null = null;
    if (src) {
      const data =
        typeof src['uri'] === 'string'
          ? attachment(src['uri'])
          : src['bufferView'] !== undefined
            ? view(src['bufferView']).bytes
            : null;
      const mime = data && data.length <= MODEL_LIMITS.imageBytes ? imageMime(data) : null;
      if (data && mime) {
        images.push({ mime, bytes: data.slice() });
        found = images.length - 1;
      } else if (data) note('Obrázek v nepodporovaném formátu se nepřevzal.');
    }
    loaded.set(index, found);
    return found;
  }
  function note(x: string) {
    if (!notes.includes(x)) notes.push(x);
  }
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  function material(m: Json | undefined): ModelMaterial {
    const pbr = object(m?.['pbrMetallicRoughness']);
    return {
      name: typeof m?.['name'] === 'string' ? m['name'].slice(0, 120) : '',
      color: nums(pbr['baseColorFactor'], [1, 1, 1, 1]).map(clamp) as ModelMaterial['color'],
      roughness: clamp(num(pbr['roughnessFactor'], m ? 1 : 0.8)),
      metalness: clamp(num(pbr['metallicFactor'], m ? 1 : 0)),
      emissive: nums(m?.['emissiveFactor'], [0, 0, 0]).map(clamp) as ModelMaterial['emissive'],
      doubleSided: m?.['doubleSided'] === true,
      blend: m?.['alphaMode'] === 'BLEND',
      texture: image(pbr['baseColorTexture']),
      normal: image(m?.['normalTexture']),
    };
  }
  const materials = rows(json['materials']).map(material);
  const plain = material(undefined);

  // ---- uzly
  interface Draft {
    name: string;
    material: ModelMaterial;
    positions: number[];
    normals: number[];
    uvs: number[];
    indices: number[];
  }
  const drafts = new Map<number, Draft>();
  const nodes = rows(json['nodes']);
  const meshes = rows(json['meshes']);
  let triangles = 0;
  let visited = 0;
  function mesh(index: number, m: Mat) {
    for (const pr of rows(meshes[index]?.['primitives'])) {
      const mode = num(pr['mode'], 4);
      if (mode < 4) {
        note('Čáry a body se nepřevzaly.');
        continue;
      }
      if (COMPRESSED.some((x) => object(pr['extensions'])[x]))
        throw new ModelError(
          'Model má komprimovanou geometrii. Uložte ho prosím bez komprese Draco nebo meshopt.',
        );
      const at = object(pr['attributes']);
      const pos = accessor(at['POSITION'], 3);
      const count = pos.length / 3;
      const nor = at['NORMAL'] === undefined ? null : accessor(at['NORMAL'], 3);
      const uv = at['TEXCOORD_0'] === undefined ? null : accessor(at['TEXCOORD_0'], 2);
      if (at['COLOR_0'] !== undefined) note('Barvy vrcholů se nepřevzaly.');
      const raw =
        pr['indices'] === undefined
          ? Float64Array.from({ length: count }, (_, i) => i)
          : accessor(pr['indices'], 1);
      if (raw.some((i) => i >= count)) throw new ModelError('Síť odkazuje na neexistující bod.');
      const list: number[] = [];
      if (mode === 4)
        for (let i = 0; i + 2 < raw.length; i += 3) list.push(raw[i]!, raw[i + 1]!, raw[i + 2]!);
      else
        for (let i = 0; i + 2 < raw.length; i++) {
          if (mode === 6) list.push(raw[0]!, raw[i + 1]!, raw[i + 2]!);
          else if (i % 2) list.push(raw[i + 1]!, raw[i]!, raw[i + 2]!);
          else list.push(raw[i]!, raw[i + 1]!, raw[i + 2]!);
        }
      triangles += list.length / 3;
      if (triangles > MODEL_LIMITS.triangles)
        throw new ModelError('Model je příliš podrobný, nejvýše 500 000 trojúhelníků.');
      const key = num(pr['material'], -1);
      let d = drafts.get(key);
      if (!d) {
        const own = materials[key] ?? plain;
        d = { name: own.name, material: own, positions: [], normals: [], uvs: [], indices: [] };
        drafts.set(key, d);
      }
      const base = d.positions.length / 3;
      const mirrored =
        m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) -
          m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) +
          m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!) <
        0;
      // kofaktory matice dají směr normály i při nestejném měřítku
      const c = [
        ...[
          m[5]! * m[10]! - m[6]! * m[9]!,
          m[6]! * m[8]! - m[4]! * m[10]!,
          m[4]! * m[9]! - m[5]! * m[8]!,
        ],
        ...[
          m[2]! * m[9]! - m[1]! * m[10]!,
          m[0]! * m[10]! - m[2]! * m[8]!,
          m[1]! * m[8]! - m[0]! * m[9]!,
        ],
        ...[
          m[1]! * m[6]! - m[2]! * m[5]!,
          m[2]! * m[4]! - m[0]! * m[6]!,
          m[0]! * m[5]! - m[1]! * m[4]!,
        ],
      ] as number[];
      const world: number[] = [];
      for (let i = 0; i < count; i++) {
        const [x, y, z] = [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
        for (let r = 0; r < 3; r++)
          world.push(m[r]! * x + m[4 + r]! * y + m[8 + r]! * z + m[12 + r]!);
      }
      if (world.some((v) => !Number.isFinite(v)))
        throw new ModelError('Síť obsahuje neplatné souřadnice.');
      const normals = new Array<number>(count * 3).fill(0);
      if (nor && nor.length === pos.length)
        for (let i = 0; i < count; i++)
          for (let r = 0; r < 3; r++)
            normals[i * 3 + r] =
              (c[r]! * nor[i * 3]! + c[3 + r]! * nor[i * 3 + 1]! + c[6 + r]! * nor[i * 3 + 2]!) *
              (mirrored ? -1 : 1);
      if (mirrored)
        for (let i = 0; i < list.length; i += 3)
          [list[i + 1], list[i + 2]] = [list[i + 2]!, list[i + 1]!];
      if (!nor)
        for (let i = 0; i < list.length; i += 3) {
          const [a, b, e] = [list[i]! * 3, list[i + 1]! * 3, list[i + 2]! * 3];
          const u = [0, 1, 2].map((k) => world[b + k]! - world[a + k]!);
          const v = [0, 1, 2].map((k) => world[e + k]! - world[a + k]!);
          const n = [
            u[1]! * v[2]! - u[2]! * v[1]!,
            u[2]! * v[0]! - u[0]! * v[2]!,
            u[0]! * v[1]! - u[1]! * v[0]!,
          ];
          for (const at of [a, b, e]) for (let k = 0; k < 3; k++) normals[at + k]! += n[k]!;
        }
      for (let i = 0; i < count; i++) {
        const l = Math.hypot(normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!);
        if (l > 0) for (let k = 0; k < 3; k++) normals[i * 3 + k]! /= l;
        else normals[i * 3 + 1] = 1;
      }
      for (const v of world) d.positions.push(v);
      for (const v of normals) d.normals.push(v);
      for (let i = 0; i < count * 2; i++) d.uvs.push(uv && uv.length === count * 2 ? uv[i]! : 0);
      for (const i of list) d.indices.push(base + i);
    }
  }
  function walk(index: number, parent: Mat, path: readonly number[]) {
    const n = nodes[index];
    if (!n) return;
    if (path.includes(index) || ++visited > MODEL_LIMITS.nodes || path.length > 200)
      throw new ModelError('Strom uzlů modelu je zacyklený nebo příliš velký.');
    const m = multiply(parent, nodeMatrix(n));
    if (typeof n['mesh'] === 'number') mesh(n['mesh'], m);
    for (const c of Array.isArray(n['children']) ? n['children'] : [])
      walk(num(c, -1), m, [...path, index]);
  }
  const scenes = rows(json['scenes']);
  const scene = scenes[num(json['scene'], 0)] ?? scenes[0];
  const children = new Set(
    nodes.flatMap((n) => (Array.isArray(n['children']) ? n['children'] : [])),
  );
  const roots: unknown[] = scene
    ? Array.isArray(scene['nodes'])
      ? scene['nodes']
      : []
    : nodes.map((_, i) => i).filter((i) => !children.has(i));
  for (const r of roots) walk(num(r, -1), IDENTITY, []);
  if (!triangles) throw new ModelError('V souboru není žádná plocha k zobrazení.');

  const min: ModelRead['min'] = [Infinity, Infinity, Infinity];
  const max: ModelRead['max'] = [-Infinity, -Infinity, -Infinity];
  const parts = [...drafts.values()].map((d): ModelPart => {
    d.positions.forEach((v, i) => {
      const k = (i % 3) as 0 | 1 | 2;
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    });
    const textured = d.material.texture !== null || d.material.normal !== null;
    return {
      ...{ name: d.name, material: d.material },
      positions: Float32Array.from(d.positions),
      normals: Float32Array.from(d.normals),
      uvs: textured ? Float32Array.from(d.uvs) : null,
      indices: Uint32Array.from(d.indices),
    };
  });
  return { parts, images, triangles, min, max, missing: [...new Set(missing)], notes };
}

/** Samostatný GLB: všechna data uvnitř, žádné odkazy ven. Stejný vstup dá stejné bajty. */
export function writeGlb(data: ModelData, extras: Record<string, unknown> = {}): Uint8Array {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const bufferViews: Json[] = [];
  const accessors: Json[] = [];
  function view(bytes: Uint8Array, target?: number) {
    bufferViews.push({
      buffer: 0,
      byteOffset: length,
      byteLength: bytes.length,
      ...(target && { target }),
    });
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    chunks.push(padded);
    length += padded.length;
    return bufferViews.length - 1;
  }
  function accessor(array: Float32Array | Uint32Array, type: string, bounds = false) {
    const n = SIZE[type]!;
    const limits = (pick: (...v: number[]) => number, start: number) =>
      Array.from({ length: n }, (_, k) => {
        let v = start;
        for (let i = k; i < array.length; i += n) v = pick(v, array[i]!);
        return v;
      });
    accessors.push({
      bufferView: view(
        new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
        array instanceof Uint32Array ? 34963 : 34962,
      ),
      componentType: array instanceof Uint32Array ? 5125 : 5126,
      count: array.length / n,
      type,
      ...(bounds && { min: limits(Math.min, Infinity), max: limits(Math.max, -Infinity) }),
    });
    return accessors.length - 1;
  }
  const materials: Json[] = [];
  const known = new Map<string, number>();
  function material(m: ModelMaterial) {
    const key = JSON.stringify(m);
    let i = known.get(key);
    if (i === undefined) {
      i = materials.length;
      known.set(key, i);
      materials.push({
        ...(m.name && { name: m.name }),
        pbrMetallicRoughness: {
          baseColorFactor: m.color,
          metallicFactor: m.metalness,
          roughnessFactor: m.roughness,
          ...(m.texture !== null && { baseColorTexture: { index: m.texture } }),
        },
        ...(m.normal !== null && { normalTexture: { index: m.normal } }),
        ...(m.emissive.some((x) => x > 0) && { emissiveFactor: m.emissive }),
        ...(m.doubleSided && { doubleSided: true }),
        ...(m.blend && { alphaMode: 'BLEND' }),
      });
    }
    return i;
  }
  const meshes: Json[] = [];
  const nodes: Json[] = [];
  const primitives = new Map<number, Json>();
  function primitive(i: number): Json {
    let done = primitives.get(i);
    if (!done) {
      const part = data.parts[i]!;
      done = {
        attributes: {
          POSITION: accessor(part.positions, 'VEC3', true),
          NORMAL: accessor(part.normals, 'VEC3'),
          ...(part.uvs && { TEXCOORD_0: accessor(part.uvs, 'VEC2') }),
        },
        indices: accessor(part.indices, 'SCALAR'),
        material: material(part.material),
      };
      primitives.set(i, done);
    }
    return done;
  }
  const meshOf = new Map<string, number | null>();
  function mesh(parts: readonly number[], name: string) {
    const key = parts.join();
    let i = meshOf.get(key);
    if (i === undefined) {
      const full = parts.filter((x) => data.parts[x]!.indices.length);
      i = full.length
        ? meshes.push({ ...(name && { name }), primitives: full.map(primitive) }) - 1
        : null;
      meshOf.set(key, i);
    }
    return i;
  }
  const cameras: Json[] = [];
  const lights: Json[] = [];
  function light(l: ModelLight) {
    const { type, color, intensity } = l;
    const spot = l.type === 'spot' && {
      spot: { innerConeAngle: l.inner, outerConeAngle: l.outer },
    };
    return lights.push({ ...{ type, color, intensity }, ...spot }) - 1;
  }
  /** Zapíše uzel s potomky; prázdný vrátí null. */
  function node(n: ModelNode): number | null {
    const children = (n.children ?? []).flatMap((c) => node(c) ?? []);
    const body = n.part ? mesh(n.part, n.name) : null;
    if (body === null && !children.length && !n.camera && !n.light) return null;
    const { matrix, camera } = n;
    const index = cameras.length;
    if (camera) cameras.push({ type: 'perspective', perspective: camera });
    return (
      nodes.push({
        ...(body !== null && { mesh: body }),
        ...(n.name && { name: n.name }),
        ...(n.extras && { extras: n.extras }),
        ...(matrix && { matrix }),
        ...(camera && { camera: index }),
        ...(n.light && { extensions: { KHR_lights_punctual: { light: light(n.light) } } }),
        ...(children.length && { children }),
      }) - 1
    );
  }
  const tree: readonly ModelNode[] =
    data.nodes ??
    data.parts.map((x, i) => ({
      ...{ name: x.name, part: [i] },
      ...(x.extras && { extras: x.extras }),
    }));
  const roots = tree.flatMap((n) => node(n) ?? []);
  const webp = data.images.some((i) => i.mime === 'image/webp');
  const images = data.images.map((i) => ({ bufferView: view(i.bytes), mimeType: i.mime }));
  const json: Json = {
    asset: {
      version: '2.0',
      generator: 'Stavonaut',
      ...(Object.keys(extras).length && { extras }),
    },
    scene: 0,
    scenes: [{ nodes: roots }],
    ...{ nodes, meshes, materials, accessors, bufferViews },
    ...(cameras.length && { cameras }),
    ...(lights.length && { extensions: { KHR_lights_punctual: { lights } } }),
    ...(images.length && {
      images,
      samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
      textures: data.images.map((i, source) =>
        i.mime === 'image/webp'
          ? { sampler: 0, extensions: { EXT_texture_webp: { source } } }
          : { sampler: 0, source },
      ),
    }),
    ...((webp || lights.length) && {
      extensionsUsed: [
        ...(webp ? ['EXT_texture_webp'] : []),
        ...(lights.length ? ['KHR_lights_punctual'] : []),
      ],
    }),
    ...(webp && { extensionsRequired: ['EXT_texture_webp'] }),
    buffers: [{ byteLength: length }],
  };
  const text = strToU8(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  padded.set(text);
  const out = new Uint8Array(12 + 8 + padded.length + 8 + length);
  const d = new DataView(out.buffer);
  [MAGIC, 2, out.length, padded.length, 0x4e4f534a].forEach((v, i) => d.setUint32(i * 4, v, true));
  out.set(padded, 20);
  d.setUint32(20 + padded.length, length, true);
  d.setUint32(24 + padded.length, 0x004e4942, true);
  let at = 28 + padded.length;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
