import type { VisualMaterial } from '@ed/core';
import {
  DEFAULT_LOOKS,
  type VisualPatch,
  type VisualScene,
  type VisualType,
  type Xyz,
} from '@ed/geometry';
import {
  ACESFilmicToneMapping,
  BufferGeometry,
  Color,
  DataTexture,
  EquirectangularReflectionMapping,
  Float32BufferAttribute,
  FrontSide,
  LinearFilter,
  type Material,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  type PerspectiveCamera,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  type Scene,
  type Texture,
  Texture as ThreeTexture,
  Vector2,
  WebGLRenderer,
  LinearMipmapLinearFilter,
} from 'three';

/** Poloha kamery v souřadnicích projektu (mm), společná pro technický i realistický pohled. */
export interface Pose {
  position: Xyz;
  target: Xyz;
}
export const METRE = 1000;

// ---- plochy

export interface Batch {
  key: string;
  type: VisualType;
  material: VisualMaterial | null;
  geometry: BufferGeometry;
  /** Začátek trojúhelníků jednotlivých ploch pro výběr kliknutím. */
  starts: number[];
  patches: VisualPatch[];
}
/** Plochy se stejným materiálem jsou jedna síť. Souřadnice jsou v metrech od středu scény. */
export function batches(patches: readonly VisualPatch[], origin: Xyz): Batch[] {
  const groups = new Map<string, VisualPatch[]>();
  for (const x of patches) {
    const key =
      (x.noShadow ? 'n:' : '') +
      (x.look.material ? 'm:' + x.look.material.id + ':' + (x.type === 'glass') : x.type);
    const list = groups.get(key);
    if (list) list.push(x);
    else groups.set(key, [x]);
  }
  return [...groups].map(([key, list]) => {
    const size = list.reduce((s, x) => s + x.positions.length, 0);
    const [position, normal, uv] = [size, size, (size / 3) * 2].map((n) => new Float32Array(n)) as [
      Float32Array,
      Float32Array,
      Float32Array,
    ];
    const starts: number[] = [];
    let at = 0;
    for (const x of list) {
      starts.push(at / 9);
      for (let i = 0; i < x.positions.length; i++)
        position[at + i] = (x.positions[i]! - origin[i % 3]!) / METRE;
      normal.set(x.normals, at);
      uv.set(x.uvs, (at / 3) * 2);
      at += x.positions.length;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    geometry.computeBoundingSphere();
    return {
      key,
      type: list[0]!.type,
      material: list[0]!.look.material,
      geometry,
      starts,
      patches: list,
    };
  });
}
export function patchAt(batch: Batch, face: number) {
  let i = batch.starts.length - 1;
  while (i > 0 && batch.starts[i]! > face) i--;
  return batch.patches[i];
}

// ---- materiály a textury

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
/** Obrázek z přílohy projektu; nic se nestahuje ze sítě. */
export async function textureFrom(assetId: string, bytes: Uint8Array, color: boolean) {
  const type = MIME[assetId.split('.').pop() ?? ''] ?? 'image/png';
  const image = await createImageBitmap(new Blob([bytes.slice()], { type }), {
    imageOrientation: 'flipY',
  });
  const texture = new ThreeTexture(image);
  texture.flipY = false;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  if (color) texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
/** Plocha má souřadnice vzorku v mm, rozměr a natočení proto dodá až textura. */
function fit(source: Texture, size: { widthMm: number; heightMm: number; rotationDeg: number }) {
  const texture = source.clone();
  texture.repeat.set(1 / size.widthMm, 1 / size.heightMm);
  texture.rotation = (size.rotationDeg * Math.PI) / 180;
  texture.needsUpdate = true;
  return texture;
}
export function makeMaterial(
  type: VisualType,
  own: VisualMaterial | null,
  textures: ReadonlyMap<string, Texture>,
): MeshStandardMaterial {
  const base = DEFAULT_LOOKS[type];
  const look = own ?? { ...base, texture: undefined, normal: undefined };
  const opacity = look.opacity ?? 1;
  const common = {
    color: new Color(look.color),
    roughness: look.roughness,
    metalness: look.metalness,
    side: FrontSide,
  };
  if (type === 'glass')
    return new MeshPhysicalMaterial({
      ...common,
      ...{ transparent: true, opacity, depthWrite: false },
      // odraz na skle drží i při malé krycí síle
      ...{ ior: 1.5, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.03 },
    });
  const map = look.texture && textures.get(look.texture.assetId);
  const normal = look.normal && textures.get(look.normal.assetId);
  const size = look.texture ?? { widthMm: METRE, heightMm: METRE, rotationDeg: 0 };
  return new MeshStandardMaterial({
    ...common,
    ...(opacity < 1 && { transparent: true, opacity }),
    ...(map && { map: fit(map, size) }),
    ...(normal && { normalMap: fit(normal, size), normalScale: new Vector2(1, 1) }),
  });
}
export function disposeMaterial(m: Material) {
  if (m instanceof MeshStandardMaterial) {
    m.map?.dispose();
    m.normalMap?.dispose();
  }
  m.dispose();
}

// ---- obloha

const mix = (a: Color, b: Color, t: number) => a.clone().lerp(b, Math.min(1, Math.max(0, t)));
/** Přímé světlo podle výšky Slunce; pod obzorem není žádné. */
export function sunLook(elevationDeg: number) {
  const up = elevationDeg > 0;
  const low = Math.min(1, Math.max(0, elevationDeg / 12));
  return {
    intensity: up ? 1.2 + 2.6 * low : 0,
    color:
      up && low < 1 ? `hsl(${28 + 14 * low}, ${80 - 45 * low}%, ${68 + 24 * low}%)` : '#fff6e8',
  };
}
/** Jednoduchá obloha podle výšky Slunce: osvětlení z okolí, odrazy i pozadí. Je ilustrativní. */
export function skyTexture(elevationDeg: number) {
  const day = Math.min(1, Math.max(0, (elevationDeg + 6) / 16));
  const low = Math.max(0, 1 - Math.abs(elevationDeg) / 14) * day;
  const zenith = mix(new Color('#05070f'), new Color('#3f74b8'), day);
  const horizon = mix(
    mix(new Color('#0a0e19'), new Color('#cfdfea'), day),
    new Color('#e9a873'),
    low * 0.6,
  );
  const ground = mix(new Color('#05060a'), new Color('#77796f'), day);
  const [w, h] = [32, 64];
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const up = (y / (h - 1)) * 2 - 1;
    const c =
      up >= 0
        ? mix(horizon, zenith, Math.pow(up, 0.55))
        : mix(horizon, ground, Math.min(1, Math.max(0, -up * 3 - 0.3)));
    const [r, g, b] = c.convertLinearToSRGB().toArray() as Xyz;
    for (let x = 0; x < w; x++)
      data.set([r * 255, g * 255, b * 255, 255].map(Math.round), (y * w + x) * 4);
  }
  const t = new DataTexture(data, w, h, RGBAFormat);
  t.mapping = EquirectangularReflectionMapping;
  t.colorSpace = SRGBColorSpace;
  t.magFilter = t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---- vykreslovač

export type Backend = 'webgl' | 'webgpu';
export interface RendererChoice {
  renderer: WebGLRenderer;
  backend: Backend;
  /** Proč se místo WebGPU použilo WebGL. */
  fallback: string | null;
}
interface GpuProbe {
  requestAdapter(): Promise<{ requestDevice(): Promise<GpuDevice> } | null>;
  getPreferredCanvasFormat(): string;
}
interface GpuDevice {
  createCommandEncoder(): {
    beginRenderPass(d: unknown): { end(): void };
    finish(): unknown;
  };
  queue: { submit(list: unknown[]): void };
  pushErrorScope(filter: string): void;
  popErrorScope(): Promise<{ message: string } | null>;
  destroy(): void;
}
/** Vykreslí zkušební plátno. Některá zařízení WebGPU hlásí, ale na obrazovku ho nedostanou. */
async function probeWebGpu() {
  const gpu = (navigator as { gpu?: GpuProbe }).gpu;
  if (!gpu) throw new Error('Prohlížeč WebGPU nenabízí.');
  const adapter = await gpu.requestAdapter();
  if (!adapter) throw new Error('Grafická karta WebGPU nepodporuje.');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 4;
  const device = await adapter.requestDevice();
  try {
    const context = canvas.getContext('webgpu') as unknown as {
      configure(d: unknown): void;
      getCurrentTexture(): { createView(): unknown };
    } | null;
    if (!context) throw new Error('Plátno WebGPU nejde vytvořit.');
    device.pushErrorScope('validation');
    context.configure({ device, format: gpu.getPreferredCanvasFormat() });
    const encoder = device.createCommandEncoder();
    const view = context.getCurrentTexture().createView();
    encoder
      .beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] })
      .end();
    device.queue.submit([encoder.finish()]);
    const failed = await device.popErrorScope().catch(() => ({ message: '' }));
    if (failed) throw new Error('Grafická karta přes WebGPU nevykreslila zkušební obraz.');
  } finally {
    device.destroy();
  }
}
/** WebGPU jen na výslovnou volbu. Když selže, pohled pokračuje přes WebGL 2. */
export async function createRenderer(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  want: Backend,
  lowPower: boolean,
  /** Zařízení WebGPU zaniklo až za běhu. */
  onLost: (why: string) => void,
): Promise<RendererChoice> {
  let fallback: string | null = null;
  if (want === 'webgpu')
    try {
      await probeWebGpu();
      const { WebGPURenderer } = await import('three/webgpu');
      const renderer = new WebGPURenderer({
        canvas: canvas as HTMLCanvasElement,
        antialias: !lowPower,
        alpha: true,
      });
      await renderer.init();
      if (!('isWebGPUBackend' in renderer.backend)) {
        renderer.dispose();
        throw new Error('Zařízení WebGPU nejde vytvořit.');
      }
      const closed = renderer.dispose.bind(renderer);
      let live = true;
      renderer.dispose = () => {
        live = false;
        return closed();
      };
      renderer.onDeviceLost = (info: { message?: string }) => {
        if (live) onLost(info.message || 'Zařízení přestalo odpovídat.');
      };
      setup(renderer as unknown as WebGLRenderer, lowPower);
      return { renderer: renderer as unknown as WebGLRenderer, backend: 'webgpu', fallback };
    } catch (error) {
      fallback = error instanceof Error ? error.message : String(error);
    }
  const renderer = new WebGLRenderer({
    canvas,
    ...{ antialias: !lowPower, alpha: true, powerPreference: lowPower ? 'low-power' : 'default' },
  });
  setup(renderer, lowPower);
  return { renderer, backend: 'webgl', fallback };
}
function setup(renderer: WebGLRenderer, lowPower: boolean) {
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = !lowPower;
  renderer.shadowMap.type = PCFShadowMap;
}

// ---- snímek

export interface ShotOptions {
  width: number;
  height: number;
  background: boolean;
  /** Text v rohu, třeba revize; null = bez textu. */
  note: string | null;
}
/** Snímek se stejnou kamerou v zadané velikosti. Prvky editoru se na něm nevykreslí. */
export async function capture(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  { width, height, background, note }: ShotOptions,
): Promise<Blob> {
  const size = renderer.getSize(new Vector2());
  const ratio = renderer.getPixelRatio();
  const aspect = camera.aspect;
  const sky = scene.background;
  const editor = scene.getObjectsByProperty('name', 'editor');
  const shown = editor.map((o) => o.visible);
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Prohlížeč nedovolil připravit obrázek.');
  try {
    editor.forEach((o) => (o.visible = false));
    if (!background) scene.background = null;
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    ctx.drawImage(renderer.domElement, 0, 0, width, height);
  } finally {
    scene.background = sky;
    editor.forEach((o, i) => (o.visible = shown[i]!));
    renderer.setPixelRatio(ratio);
    renderer.setSize(size.x, size.y, false);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }
  if (note) {
    const px = Math.max(12, Math.round(height / 60));
    ctx.font = `${px}px sans-serif`;
    const w = ctx.measureText(note).width;
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillRect(width - w - px * 2, height - px * 2.2, w + px * 2, px * 2.2);
    ctx.fillStyle = '#1c2833';
    ctx.fillText(note, width - w - px, height - px * 0.75);
  }
  return new Promise((done, fail) =>
    out.toBlob((b) => (b ? done(b) : fail(new Error('Obrázek nejde uložit.'))), 'image/png'),
  );
}

export const sceneCentre = ({ min, max }: Pick<VisualScene, 'min' | 'max'>): Xyz => [
  (min[0] + max[0]) / 2,
  (min[1] + max[1]) / 2,
  (min[2] + max[2]) / 2,
];
