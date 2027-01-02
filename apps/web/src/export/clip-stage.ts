import type { CatalogItem } from '@ed/catalog';
import type { Project } from '@ed/core';
import {
  type PresentationClip,
  type PresentationFrame,
  cameraAxes,
  eyeDistance,
  frameInk,
  patchPart,
  titleBox,
} from '@ed/electrical';
import { type VisualPatch, type Xyz, projectSun } from '@ed/geometry';
import { VECTOR_STROKES } from '@ed/io';
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  CircleGeometry,
  Color,
  DirectionalLight,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  type Texture,
  Vector3,
  WebGLRenderer,
} from 'three';
import { litColor, litGeometry } from '../editor/lit-three';
import { sceneMatrix, storedMeshes } from '../editor/model-three';
import {
  METRE,
  batches,
  makeMaterial,
  sceneCentre,
  skyTexture,
  sunLook,
  textureFrom,
} from '../editor/visual-three';
import { bakeRoom, controlledRoom, litColours, litRooms } from '../twinLight';

const PAPER = '#f6f5f1';
const AROUND = new Set(['ground', 'neighbour', 'paving', 'fence', 'plant']);
type Pen = OffscreenCanvasRenderingContext2D;
const font = (size: number, bold: boolean) => `${bold ? '700 ' : ''}${size}px sans-serif`;

/** Kreslí snímky klipu do jednoho plátna: papír, dům, kresbu a titulek. */
export class ClipStage {
  readonly canvas: OffscreenCanvas;
  private readonly pen: Pen;
  private readonly gl: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera();
  private readonly sun = new DirectionalLight();
  /** Dům, který roste z roviny půdorysu. */
  private readonly house = new Group();
  private readonly steps = new Map<string, Mesh[]>();
  private readonly lit: { material: MeshBasicMaterial; color: Color }[] = [];
  private sky: { key: number; texture: Texture } | null = null;
  private readonly origin: Xyz;
  private readonly radius: number;
  private shadows = '';
  private light: (onStep: (share: number) => void) => void = () => {};

  private constructor(
    private readonly project: Project,
    public clip: PresentationClip,
  ) {
    const { width, height, scene } = clip;
    this.canvas = new OffscreenCanvas(width, height);
    this.pen = this.canvas.getContext('2d', { alpha: false })!;
    this.gl = new WebGLRenderer({
      canvas: new OffscreenCanvas(width, height),
      antialias: true,
      preserveDrawingBuffer: true,
    });
    this.gl.setSize(width, height, false);
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.toneMapping = ACESFilmicToneMapping;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = PCFShadowMap;
    this.gl.shadowMap.autoUpdate = false;
    this.origin = sceneCentre(scene);
    this.radius =
      Math.hypot(...[0, 1, 2].map((i) => scene.max[i]! - scene.min[i]!)) / 2 / METRE || 10;
    const reach = this.radius * 1.6;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 3;
    Object.assign(this.sun.shadow.camera, {
      ...{ left: -reach, right: reach, top: reach, bottom: -reach, near: 0.1 },
      far: this.radius * 12,
    });
    this.camera.matrixAutoUpdate = false;
    this.scene.add(this.sun, this.house);
  }

  /** Připraví plochy, textury, modely a světlo svítidel. `onStep` hlásí podíl hotové přípravy. */
  static async open(
    p: Project,
    clip: PresentationClip,
    assets: Record<string, Uint8Array>,
    items: readonly CatalogItem[],
    onStep: (share: number) => void = () => {},
  ) {
    const stage = new ClipStage(p, clip);
    await stage.load(assets, items, onStep);
    return stage;
  }
  private async load(
    assets: Record<string, Uint8Array>,
    items: readonly CatalogItem[],
    onStep: (share: number) => void,
  ) {
    const { clip, origin } = this;
    const textures = new Map<string, Texture>();
    for (const m of this.project.visual?.materials ?? [])
      for (const [x, color] of [
        [m.texture, true],
        [m.normal, false],
      ] as const)
        if (x && assets[x.assetId] && !textures.has(x.assetId))
          textures.set(x.assetId, await textureFrom(x.assetId, assets[x.assetId]!, color));

    const around = (x: VisualPatch) => AROUND.has(x.type);
    const stepOf = (x: VisualPatch) => {
      const part = patchPart(x);
      return (part && clip.timeline.stepOf(part, x.sourceId)) ?? '';
    };
    const add = (list: VisualPatch[], parent: Group | Scene, step: string) => {
      for (const b of batches(list, origin)) {
        const glass = b.type === 'glass';
        const mesh = new Mesh(b.geometry, makeMaterial(b.type, b.material, textures));
        mesh.castShadow = !glass && !b.patches[0]!.noShadow;
        mesh.receiveShadow = !glass;
        parent.add(mesh);
        this.steps.set(step, [...(this.steps.get(step) ?? []), mesh]);
      }
    };
    add(
      clip.scene.patches.filter((x) => around(x)),
      this.scene,
      'around',
    );
    const groups = new Map<string, VisualPatch[]>();
    for (const x of clip.scene.patches) {
      if (around(x)) continue;
      const step = stepOf(x);
      const row = groups.get(step);
      if (row) row.push(x);
      else groups.set(step, [x]);
    }
    for (const [step, list] of groups) add(list, this.house, step);
    for (const x of clip.scene.instances) {
      const meshes = assets[x.assetId] && (await storedMeshes(assets[x.assetId]!));
      const step = clip.timeline.stepOf('furniture', x.equipmentId) ?? '';
      for (const m of meshes || []) {
        const mesh = new Mesh(m.geometry, m.material);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(sceneMatrix(x.matrix, origin));
        mesh.castShadow = mesh.receiveShadow = true;
        this.house.add(mesh);
        this.steps.set(step, [...(this.steps.get(step) ?? []), mesh]);
      }
    }
    const ground = new Mesh(
      new CircleGeometry(this.radius * 40, 64),
      new MeshStandardMaterial({ color: '#8a9a70', roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = (clip.scene.groundMm - origin[1]) / METRE - 0.005;
    ground.receiveShadow = true;
    this.scene.add(ground);
    onStep(0.2);
    this.light = (step) => this.loadLight(items, textures, step);
    this.light(onStep);
  }
  /** Světlo svítidel se počítá, až když ho některá scéna potřebuje. */
  private loadLight(
    items: readonly CatalogItem[],
    textures: ReadonlyMap<string, Texture>,
    onStep: (share: number) => void,
  ) {
    const { clip, origin } = this;

    // světlo svítidel se přičítá k dennímu, stejná osvětlenost jako v okně Osvětlení
    if (this.lit.length || !clip.scenes.some((s) => s.kind === 'dusk')) return onStep(1);
    const byCode = new Map(items.map((i) => [i.code, i]));
    const itemOf = (code: string) => byCode.get(code) ?? null;
    const patches = new Map(clip.scene.patches.map((x) => [x.key, x]));
    const rooms = this.project.floorOrder.flatMap((id) => litRooms(this.project, id, itemOf));
    rooms.forEach((room, n) => {
      const bake = bakeRoom(this.project, room.id, itemOf);
      onStep(0.2 + (0.8 * (n + 1)) / rooms.length);
      if (!bake) return;
      const { tints } = controlledRoom(room.scene, { levels: {}, mix: {} });
      const light = litColours(bake, tints);
      const looks = new Map<string, { patch: VisualPatch; ranges: [number, number][] }>();
      for (const part of bake.surface.parts) {
        const patch = patches.get(part.key);
        if (!patch) continue;
        const key = patch.look.material?.id ?? patch.type;
        const row = looks.get(key) ?? { patch, ranges: [] };
        row.ranges.push([part.start, part.count]);
        looks.set(key, row);
      }
      for (const { patch, ranges } of looks.values()) {
        const geometry = litGeometry(bake, ranges, origin);
        const target = geometry.attributes['color']!;
        const c = new Color();
        let at = 0;
        for (const [s, count] of ranges)
          for (let i = s; i < s + count; i++, at++) {
            const k = bake.surface.index[i]! * 3;
            litColor(c, light[k]!, light[k + 1]!, light[k + 2]!);
            target.setXYZ(at, c.r, c.g, c.b);
          }
        const base = makeMaterial(patch.type, patch.look.material, textures);
        const material = new MeshBasicMaterial({
          ...{ vertexColors: true, color: base.color, map: base.map, blending: AdditiveBlending },
          ...{ transparent: true, depthWrite: false },
          ...{ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 },
        });
        const mesh = new Mesh(geometry, material);
        // dřív než sklo, skrz které je vidět
        mesh.renderOrder = -1;
        this.lit.push({ material, color: base.color.clone() });
        this.house.add(mesh);
      }
    });
    onStep(1);
  }

  /** Jiná osa nebo rozměr téhož domu; plochy zůstanou v paměti. */
  retime(clip: PresentationClip, onStep: (share: number) => void = () => {}) {
    this.clip = clip;
    Object.assign(this.canvas, { width: clip.width, height: clip.height });
    this.gl.setSize(clip.width, clip.height, false);
    this.light(onStep);
  }
  /** Nakreslí snímek do `canvas`. */
  draw(index: number): PresentationFrame {
    const f = this.clip.frame(index);
    const { pen } = this;
    const { width, height } = this.clip;
    pen.globalAlpha = 1;
    pen.fillStyle = PAPER;
    pen.fillRect(0, 0, width, height);
    if (f.house > 0) {
      this.render(f);
      pen.globalAlpha = f.house;
      pen.drawImage(this.gl.domElement, 0, 0);
    }
    this.ink(f);
    if (f.title && f.title.alpha > 0) this.title(f.title.text, f.title.alpha);
    if (f.dip > 0) {
      pen.globalAlpha = f.dip;
      pen.fillStyle = '#000';
      pen.fillRect(0, 0, width, height);
    }
    pen.globalAlpha = 1;
    return f;
  }
  private render(f: PresentationFrame) {
    const { clip, camera, origin, sun, scene, house, radius } = this;
    // osy projektu: y je v půdorysu dolů, scéna má výšku uprostřed
    const local = ([x, y, z]: readonly number[]) =>
      new Vector3((x! - origin[0]) / METRE, (z! - origin[1]) / METRE, (y! - origin[2]) / METRE);
    const axis = ([x, y, z]: readonly number[]) => new Vector3(x, z, y);
    const axes = cameraAxes(f.camera);
    const [right, up, back] = [axis(axes.right), axis(axes.up), axis(axes.forward).negate()];
    const far = eyeDistance(f.camera) / METRE;
    const eye = local(f.camera.target).addScaledVector(back, far);
    camera.matrix.copy(new Matrix4().makeBasis(right, up, back).setPosition(eye));
    camera.matrixWorldNeedsUpdate = true;
    camera.fov = Math.max(f.camera.fovDeg, 0.05);
    camera.aspect = clip.width / clip.height;
    camera.near = Math.max(0.05, far - radius * 4);
    camera.far = far + radius * 60;
    camera.updateProjectionMatrix();

    const grow = Math.max(0.002, f.grow);
    const plane = (clip.planeMm - origin[1]) / METRE;
    house.scale.y = grow;
    house.position.y = plane * (1 - grow);
    const order = clip.timeline.rows.map((r) => r.step.id);
    const last = f.built === null ? Infinity : order.indexOf(f.built);
    for (const [step, list] of this.steps)
      for (const mesh of list)
        mesh.visible =
          step === 'around' || last === Infinity || (step !== '' && order.indexOf(step) <= last);

    const { direction, elevationDeg } = projectSun(this.project, f.utcMs);
    const look = sunLook(elevationDeg);
    sun.position.set(...direction).multiplyScalar(radius * 5);
    sun.intensity = look.intensity;
    sun.color.set(look.color);
    const key = Math.round(elevationDeg * 2) / 2;
    if (this.sky?.key !== key) {
      const texture = skyTexture(key);
      scene.environment = scene.background = texture;
      this.sky?.texture.dispose();
      this.sky = { key, texture };
    }
    scene.environmentIntensity = 0.55;
    this.gl.toneMappingExposure = f.exposure;
    for (const x of this.lit) {
      x.material.visible = f.lamps > 0 && f.built === null;
      x.material.color.copy(x.color).multiplyScalar(f.lamps);
    }
    const shadows = [f.utcMs, grow, f.built].join();
    if (shadows !== this.shadows) this.gl.shadowMap.needsUpdate = true;
    this.shadows = shadows;
    this.gl.render(scene, camera);
  }
  private ink(f: PresentationFrame) {
    const { pen } = this;
    const unit = Math.min(this.clip.width, this.clip.height) / 1080;
    for (const i of frameInk(this.clip, f)) {
      pen.globalAlpha = i.alpha;
      if (i.kind === 'text') {
        // drobné písmo by na listech jen zrnilo
        if (i.size < 3) continue;
        pen.save();
        pen.translate(i.x, i.y);
        pen.rotate((i.angle * Math.PI) / 180);
        pen.font = font(i.size, i.bold);
        pen.textAlign = i.anchor === 'middle' ? 'center' : i.anchor;
        pen.fillStyle = '#1f2933';
        pen.fillText(i.text, 0, 0);
        pen.restore();
        continue;
      }
      const s = VECTOR_STROKES[i.stroke];
      pen.beginPath();
      i.pts.forEach(([x, y], k) => (k ? pen.lineTo(x, y) : pen.moveTo(x, y)));
      if (i.closed) pen.closePath();
      if (i.fill) {
        pen.fillStyle = s.color;
        pen.fill();
      }
      pen.strokeStyle = s.color;
      pen.lineWidth = Math.max(0.8 * unit, s.width * i.pxPerMm);
      pen.setLineDash(s.dash ? s.dash.map((d) => Math.max(1, d * i.pxPerMm)) : []);
      pen.stroke();
    }
    pen.setLineDash([]);
  }
  private title(text: string, alpha: number) {
    const { pen } = this;
    const measure = (line: string, size: number) => {
      pen.font = font(size, true);
      return pen.measureText(line).width;
    };
    const b = titleBox(text, this.clip.width, this.clip.height, measure);
    pen.globalAlpha = alpha * 0.72;
    pen.fillStyle = '#10202c';
    pen.fillRect(b.x, b.y, b.w, b.h);
    pen.globalAlpha = alpha;
    pen.fillStyle = '#fff';
    pen.font = font(b.size, true);
    pen.textAlign = 'start';
    b.lines.forEach((line, i) =>
      pen.fillText(line, b.x + b.size * 0.5, b.y + b.size * (1.15 + i * 1.25)),
    );
  }
}
