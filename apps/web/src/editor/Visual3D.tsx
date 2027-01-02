import { type Id, type Project, assignSurface, execute } from '@ed/core';
import {
  LAYER_PART,
  buildTimeline,
  buildView,
  builtAt,
  hiddenBranch,
  hiddenLines,
  meshOutlines,
  patchPart,
  sectionRange,
} from '@ed/electrical';
import {
  type ModelInstance,
  type VisualPatch,
  type VisualScene,
  type Xyz,
  missingTextures,
  projectSun,
  sceneRevision,
  visualScene,
} from '@ed/geometry';
import { OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type DirectionalLight,
  Matrix4,
  type InstancedMesh,
  Plane,
  type PerspectiveCamera,
  type Texture,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { useProjectStore } from '../store';
import { BuildPanel } from './BuildPanel';
import { HiddenPanel, shownParts } from './HiddenPanel';
import { useSpaceCheck } from './SpaceCheck';
import { SunPanel } from './SunPanel';
import { VisualControl, useBlinds } from './VisualControl';
import { VisualLights } from './VisualLights';
import { type SurfaceDraft, VisualPanel } from './VisualPanel';
import { VisualViews } from './VisualViews';
import { WalkPad, WalkPanel, toggleDoor } from './WalkPanel';
import { type ModelMesh, disposeMeshes, sceneMatrix, storedMeshes } from './model-three';
import { useCables } from './routing';
import { useSimState } from './sim-state';
import { useKnxRun, useLightBakes, useLitRooms } from './useTwinLight';
import { Blinds, HiddenMeshes, LitSurfaces, Markers, WalkRig } from './visual-layers';
import { useVisualState } from './visual-state';
import {
  type Batch,
  METRE,
  type Pose,
  batches,
  capture,
  createRenderer,
  disposeMaterial,
  makeMaterial,
  patchAt,
  sceneCentre,
  skyTexture,
  textureFrom,
} from './visual-three';
import './visual3d.css';

export type Shoot = (o: {
  width: number;
  height: number;
  background: boolean;
  note: string | null;
}) => Promise<Blob>;
export interface Stage {
  shoot: Shoot;
  pose: () => Pose;
  go: (pose: Pose, fovDeg?: number) => void;
}

/** Návrh změny povrchu se ukáže ve scéně i v ceně, do projektu jde až potvrzením. */
function withDraft(p: Project, draft: SurfaceDraft | null): Project {
  if (!draft) return p;
  try {
    const product = draft.product === undefined ? undefined : draft.product?.trim() || null;
    return execute(p, assignSurface({ ...draft, ...(product !== undefined && { product }) }), {
      ids: { next: () => '00000000000000000000000000' as Id },
      actor: 'user',
    }).state;
  } catch {
    return p;
  }
}

export default function Visual3D({
  pose,
  floorId,
  onLeave,
}: {
  /** Poslední kamera sdílená s technickým pohledem. */
  pose: RefObject<Pose | null>;
  floorId: Id;
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const assets = useProjectStore((s) => s.assets);
  const view = useVisualState();
  const [draft, setDraft] = useState<SurfaceDraft | null>(null);
  const [picked, pick] = useState<string | null>(null);
  const [restart, setRestart] = useState(0);
  const [lost, setLost] = useState(false);
  const [info, setInfo] = useState<{ backend: string; fallback: string | null } | null>(null);
  const [lostGpu, setLostGpu] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stage = useRef<Stage | null>(null);
  const next = useMemo(() => withDraft(p, draft), [p, draft]);
  const scene = useMemo(() => visualScene(next), [next]);
  const models = useModels(scene, assets);
  const origin = useMemo(() => sceneCentre(scene), [scene]);
  const walking = view.camera !== 'orbit';
  const opened = useSimState((s) => s.open);
  const { finishes } = view.hidden;
  const furniture = view.furniture && view.hidden.furniture;
  const { list: cables } = useCables();
  const building = view.build !== null;
  const timeline = useMemo(
    () => (building ? buildTimeline(p, cables) : null),
    [building, p, cables],
  );
  const moment = useMemo(
    () => (timeline && view.build ? buildView(timeline, view.build.at) : null),
    [timeline, view.build],
  );
  const stands = useMemo(
    () =>
      timeline && moment ? builtAt(timeline, moment, new Set(view.build?.lifted ?? [])) : null,
    [timeline, moment, view.build?.lifted],
  );
  // dokud desku nic nezakrývá, výkop je otevřený a terén průhledný
  const dug = !!stands && !scene.patches.some((x) => x.solid === 'baseSlab' && seen(x, stands));
  const patches = useMemo(() => {
    const top = p.floors[floorId];
    const open = new Set<string>(walking ? opened : []);
    return scene.patches.filter((x) => {
      if (stands && !seen(x, stands)) return false;
      // otevřené křídlo se při procházce nekreslí
      if (open.has(x.sourceId) && LEAVES.includes(x.type)) return false;
      if (!finishes && FINISHES.includes(x.type)) return false;
      if (x.type === 'ceiling' && !view.ceilings) return false;
      if (x.key.startsWith('object:')) return view.around;
      if (x.key === 'terrain' || x.key.startsWith('area:')) return true;
      if (x.type === 'furniture' && !furniture) return false;
      if (!view.open) return view.roof || !(x.type === 'roof' || x.type === 'pv');
      const f = p.floors[x.floorId];
      if (!f || !top || f.elevationMm > top.elevationMm) return false;
      if (x.type === 'roof' || x.type === 'pv' || x.key.startsWith('gable:')) return false;
      return !(f === top && (x.type === 'ceiling' || x.key.startsWith('structure:')));
    });
  }, [
    ...[scene, p.floors, floorId, view.open, view.roof, view.ceilings, view.around],
    ...[furniture, finishes, walking, opened, stands],
  ]);
  const instances = useMemo(() => {
    const top = p.floors[floorId];
    return scene.instances.filter(
      (x) =>
        furniture &&
        (!stands || stands('furniture', x.equipmentId)) &&
        (!view.open || p.floors[x.floorId]!.elevationMm <= (top?.elevationMm ?? Infinity)),
    );
  }, [scene, p.floors, floorId, view.open, furniture, stands]);
  const list = useMemo(
    () =>
      [
        patches.filter((x) => x.type !== 'ground'),
        patches.filter((x) => x.type === 'ground'),
      ].flatMap((x) => batches(x, origin)),
    [patches, origin],
  );
  useEffect(() => () => list.forEach((b) => b.geometry.dispose()), [list]);
  const textures = useTextures(next, assets);
  const missing = useMemo(() => missingTextures(next, (id) => !!assets[id]), [next, assets]);
  const sun = useMemo(() => projectSun(p, view.utcMs), [p, view.utcMs]);
  const selected = scene.patches.find((x) => x.key === picked) ?? null;
  const run = useKnxRun(p);
  const lamps = view.light !== 'day';
  const litFloor = lamps || view.control ? floorId : null;
  const lit = useLitRooms(p, litFloor, run.sim, run.running ? run.live.state : null);
  const litIds = useMemo(() => lit.map((r) => r.id), [lit.map((r) => r.id).join()]);
  const bakes = useLightBakes(next, litIds, lamps);
  const blinds = useBlinds(p, run);
  const markerFloors = useMemo(() => [floorId], [floorId]);
  const space = useSpaceCheck(p, cables);
  const layered = view.hidden.layers.length > 0 || building;
  const lines = useMemo(
    () => (layered ? hiddenLines(p, cables, space.items) : null),
    [layered, p, cables, space],
  );
  const meshes = useMemo(() => (building ? meshOutlines(p) : []), [building, p]);
  const parts = useMemo(() => {
    if (!lines) return [];
    if (!stands) return shownParts(lines, view.hidden);
    // bez zvolených vrstev jsou vidět všechny, které už stojí
    const all = view.hidden.layers.length ? shownParts(lines, view.hidden) : lines.parts;
    return [...all, ...meshes].filter((x) => stands(LAYER_PART[x.layer], x.sourceId));
  }, [lines, meshes, view.hidden, stands]);
  const branch = useMemo(
    () =>
      lines && view.hidden.picked
        ? hiddenBranch(lines.parts, view.hidden.picked)
        : new Set<string>(),
    [lines, view.hidden.picked],
  );
  const range = useMemo(() => sectionRange(p), [p]);
  // pohled na celek se po procházce vrátí, kde byl
  const outside = useRef<Pose | null>(null);
  const before = useRef(view.camera);
  if (before.current !== view.camera) {
    if (before.current === 'orbit') outside.current = pose.current;
    else if (view.camera === 'orbit' && outside.current) pose.current = outside.current;
    before.current = view.camera;
  }
  const radius =
    Math.max(
      1,
      Math.hypot(...([0, 1, 2] as const).map((i) => scene.max[i] - scene.min[i])) / 2 / METRE,
    ) || 1;
  if (!scene.patches.length) return <p>{t('visual.empty')}</p>;
  const key = [view.backend, view.lowPower, restart].join(':');
  return (
    <div className="visual3d">
      <div className="visual-tools">
        <label>
          <input
            type="checkbox"
            data-testid="visual-open"
            checked={view.open}
            onChange={() => view.set({ open: !view.open })}
          />
          {t('visual.openFloor')}
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="visual-roof"
            disabled={view.open}
            checked={view.roof && !view.open}
            onChange={() => view.set({ roof: !view.roof })}
          />
          {t('visual.roof')}
        </label>
        {(p.plot?.objects.length ?? 0) > 0 && (
          <label>
            <input
              type="checkbox"
              data-testid="visual-around"
              checked={view.around}
              onChange={() => view.set({ around: !view.around })}
            />
            {t('visual.around')}
          </label>
        )}
        {Object.keys(p.equipment).length > 0 && (
          <label>
            <input
              type="checkbox"
              data-testid="visual-furniture"
              checked={view.furniture}
              onChange={() => view.set({ furniture: !view.furniture })}
            />
            {t('visual.furniture')}
          </label>
        )}
        <label>
          <input
            type="checkbox"
            checked={view.background}
            onChange={() => view.set({ background: !view.background })}
          />
          {t('visual.background')}
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="visual-low"
            checked={view.lowPower}
            onChange={() => view.set({ lowPower: !view.lowPower })}
          />
          {t('visual.lowPower')}
        </label>
        <label>
          {t('visual.backend')}{' '}
          <select
            data-testid="visual-backend"
            value={view.backend}
            onChange={(e) => {
              setInfo(null);
              view.set({ backend: e.target.value as 'webgl' | 'webgpu' });
            }}
          >
            <option value="webgl">WebGL</option>
            <option value="webgpu">{t('visual.webgpu')}</option>
          </select>
        </label>
        <label>
          {t('visual.exposure')}{' '}
          <input
            type="range"
            min={-2}
            max={2}
            step={0.1}
            value={Math.log2(view.exposure)}
            aria-valuetext={view.exposure.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })}
            onChange={(e) => view.set({ exposure: 2 ** Number(e.target.value) })}
          />
        </label>
      </div>
      {(info?.fallback ?? lostGpu) && (
        <p role="status" data-testid="visual-fallback">
          {t('visual.fallback', { why: info?.fallback ?? lostGpu })}
        </p>
      )}
      {missing.length > 0 && (
        <p role="status" data-testid="visual-missing">
          {t('visual.missingTextures', {
            list: missing.map((m) => `${m.material} (${m.texture})`).join(', '),
          })}
        </p>
      )}
      {scene.instances.some((x) => !assets[x.assetId]) && (
        <p role="status" data-testid="visual-missing-models">
          {t('visual.missingModels')}
        </p>
      )}
      {error && (
        <p role="alert">
          {error}{' '}
          <button onClick={() => (setError(null), setRestart(restart + 1))}>
            {t('visual.again')}
          </button>
        </p>
      )}
      <div className="visual-body">
        <div
          className="model-viewport"
          data-testid="visual-viewport"
          data-backend={info?.backend}
          data-light={lamps && !bakes.busy && bakes.rooms.size ? view.light : undefined}
          tabIndex={walking ? 0 : undefined}
          role="img"
          aria-label={t('visual.label', { name: p.name })}
        >
          {lost ? (
            <div className="visual-lost" role="alert">
              <p>{t('visual.lost')}</p>
              <button
                data-testid="visual-restore"
                onClick={() => (setLost(false), setRestart(restart + 1))}
              >
                {t('visual.again')}
              </button>{' '}
              <button onClick={onLeave}>{t('visual.toPlan')}</button>
            </div>
          ) : (
            <Canvas
              key={key}
              frameloop="demand"
              shadows={view.lowPower ? false : 'percentage'}
              camera={{ fov: 44, near: 0.03, far: radius * 60 }}
              gl={async (props) => {
                const r = await createRenderer(
                  props.canvas as HTMLCanvasElement,
                  view.backend,
                  view.lowPower,
                  (why) => {
                    // obraz pokračuje přes WebGL, projekt ani kamera se nemění
                    setLostGpu(why);
                    view.set({ backend: 'webgl' });
                  },
                );
                setInfo({ backend: r.backend, fallback: r.fallback });
                if (r.backend === 'webgpu') setLostGpu(null);
                return r.renderer;
              }}
              onPointerMissed={() => pick(null)}
              onCreated={({ gl }) => {
                gl.domElement.addEventListener('webglcontextlost', (e) => {
                  e.preventDefault();
                  // zavření pohledu kontext také uvolní
                  if (gl.domElement.isConnected) setLost(true);
                });
              }}
              fallback={<p role="alert">{t('visual.noGpu')}</p>}
            >
              {walking && view.walker ? (
                <WalkRig project={p} pose={pose} origin={origin} stage={stage} />
              ) : (
                <Rig pose={pose} origin={origin} radius={radius} stage={stage} />
              )}
              <Section
                y={
                  view.hidden.sectionMm === null
                    ? null
                    : (view.hidden.sectionMm - origin[1]) / METRE
                }
              />
              <Light
                direction={sun.direction}
                elevation={lamps ? -20 : sun.elevationDeg}
                lamps={lamps}
                radius={radius}
                shadows={!view.lowPower}
              />
              {list.map((b) => (
                <Surface
                  key={b.key}
                  batch={b}
                  textures={textures}
                  ghost={
                    dug && b.type === 'ground'
                      ? Math.min(DUG, view.hidden.opacity)
                      : view.hidden.opacity
                  }
                  onPick={(key) => {
                    const at = scene.patches.find((x) => x.key === key);
                    if (walking && at && LEAVES.includes(at.type)) toggleDoor(at.sourceId);
                    pick(key);
                  }}
                />
              ))}
              <Models list={instances} models={models} origin={origin} />
              {lamps && (
                <LitSurfaces
                  {...{ patches, origin, textures, rooms: lit, bakes: bakes.rooms }}
                  map={view.light === 'lux'}
                />
              )}
              <Blinds
                project={p}
                list={stands ? blinds.filter((x) => stands('windows', x.openingId)) : blinds}
                origin={origin}
              />
              {view.control && (
                <Markers {...{ project: p, rooms: lit, run, origin }} floorIds={markerFloors} />
              )}
              {parts.length > 0 && <HiddenMeshes parts={parts} branch={branch} origin={origin} />}
              {selected && <Highlight patch={selected} origin={origin} />}
              <Ground
                z={(scene.groundMm - origin[1]) / METRE}
                radius={radius}
                ghost={dug ? Math.min(DUG, view.hidden.opacity) : view.hidden.opacity}
              />
            </Canvas>
          )}
          {walking && <WalkPad fly={view.camera === 'fly'} />}
        </div>
        <aside className="visual-side">
          <VisualPanel
            project={p}
            next={next}
            patch={selected}
            draft={draft}
            onDraft={setDraft}
            onPlan={(id, kind) => {
              const s = useProjectStore.getState();
              s.setFloor(selected!.floorId);
              s.select({ kind, id } as never);
              onLeave();
            }}
          />
          <WalkPanel project={p} onLeave={onLeave} />
          <VisualLights rooms={lit} busy={bakes.busy} error={bakes.error} byKnx={run.running} />
          <VisualControl project={p} run={run} />
          <HiddenPanel project={p} lines={lines} range={range} onLeave={onLeave} />
          <BuildPanel project={p} timeline={timeline} view={moment} patch={selected} />
          <SunPanel sun={sun} />
          <VisualViews
            stage={stage}
            floorId={floorId}
            revision={sceneRevision(p)}
            onError={setError}
          />
          <Performance />
        </aside>
      </div>
      <small>{t('visual.note')}</small>
    </div>
  );
}

const LEAVES: readonly string[] = ['leaf', 'gate', 'glass', 'hardware'];
/** Krytí terénu nad otevřeným výkopem. */
const DUG = 0.25;
const seen = (x: VisualPatch, stands: ReturnType<typeof builtAt>) =>
  stands(patchPart(x), x.sourceId);
/** Co v hrubé stavbě ještě není. */
const FINISHES: readonly string[] = [
  ...['floor', 'ceiling', 'tile', 'sill', 'frame', 'furniture', 'pv'],
  ...LEAVES,
];
/** Vodorovný řez celou scénou; jen obraz, prostupy ani geometrii nemění. */
function Section({ y }: { y: number | null }) {
  const { gl, invalidate } = useThree();
  useEffect(() => {
    (gl as WebGLRenderer).clippingPlanes = y === null ? [] : [new Plane(new Vector3(0, -1, 0), y)];
    invalidate();
    return () => {
      (gl as WebGLRenderer).clippingPlanes = [];
    };
  }, [gl, y, invalidate]);
  return null;
}

/** Každý model se připraví jednou; kusy se liší jen maticí. */
function useModels(scene: VisualScene, assets: Record<string, Uint8Array>) {
  const [ready, setReady] = useState<ReadonlyMap<string, ModelMesh[] | null>>(() => new Map());
  const key = [...new Set(scene.instances.map((x) => x.assetId))]
    .filter((id) => assets[id])
    .sort()
    .join('|');
  useEffect(() => {
    let live = true;
    const made: ModelMesh[][] = [];
    void Promise.all(
      (key ? key.split('|') : []).map(async (id) => {
        const list = await storedMeshes(assets[id]!);
        if (list) {
          if (live) made.push(list);
          else disposeMeshes(list);
        }
        return [id, list] as const;
      }),
    ).then((rows) => live && setReady(new Map(rows)));
    return () => {
      live = false;
      made.forEach(disposeMeshes);
    };
  }, [key]);
  return ready;
}
function Models({
  list,
  models,
  origin,
}: {
  list: readonly ModelInstance[];
  models: ReadonlyMap<string, ModelMesh[] | null>;
  origin: Xyz;
}) {
  const groups = new Map<string, ModelInstance[]>();
  for (const x of list) {
    const key = x.assetId + (isMirrored(x) ? ':z' : '');
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  return [...groups].flatMap(([id, rows]) =>
    (models.get(rows[0]!.assetId) ?? []).map((m, i) => (
      <Instances key={`${id}:${i}:${rows.length}`} mesh={m} rows={rows} origin={origin} />
    )),
  );
}
const FLIP = new Matrix4().makeScale(-1, 1, 1);
const isMirrored = (x: ModelInstance) => new Matrix4().fromArray(x.matrix).determinant() < 0;
function Instances({
  mesh,
  rows,
  origin,
}: {
  mesh: ModelMesh;
  rows: readonly ModelInstance[];
  origin: Xyz;
}) {
  const ref = useRef<InstancedMesh>(null);
  const flip = isMirrored(rows[0]!);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    rows.forEach((x, i) => {
      const at = sceneMatrix(x.matrix, origin);
      // zrcadlení nese celá síť, aby líce trojúhelníků zůstaly venku
      m.setMatrixAt(i, flip ? FLIP.clone().multiply(at) : at);
    });
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    invalidate();
  });
  return (
    <instancedMesh
      ref={ref}
      args={[mesh.geometry, mesh.material, rows.length]}
      scale={flip ? [-1, 1, 1] : 1}
      castShadow
      receiveShadow
      dispose={null}
    />
  );
}

/** Dekódované obrázky přežijí změnu materiálů, uvolní se až se svou přílohou. */
function useTextures(p: Project, assets: Record<string, Uint8Array>) {
  const [ready, setReady] = useState<ReadonlyMap<string, Texture>>(() => new Map());
  const wanted = (p.visual?.materials ?? []).flatMap((m) => [
    ...(m.texture ? [{ id: m.texture.assetId, color: true }] : []),
    ...(m.normal ? [{ id: m.normal.assetId, color: false }] : []),
  ]);
  const key = [
    ...new Set(
      wanted.map((w) => `${w.color}${w.id}`).filter((w) => assets[w.slice(w.indexOf('t'))]),
    ),
  ]
    .sort()
    .join('|');
  useEffect(() => {
    let live = true;
    const made: Texture[] = [];
    void Promise.all(
      wanted.map(async ({ id, color }) => {
        const bytes = assets[id];
        if (!bytes) return [];
        try {
          const texture = await textureFrom(id, bytes, color);
          if (live) made.push(texture);
          else texture.dispose();
          return [[id, texture] as const];
        } catch {
          return []; // vadný obrázek nechá ploše základní barvu
        }
      }),
    ).then((rows) => live && setReady(new Map(rows.flat())));
    return () => {
      live = false;
      made.forEach((x) => x.dispose());
    };
  }, [key]);
  return ready;
}

function Surface({
  batch,
  textures,
  ghost,
  onPick,
}: {
  batch: Batch;
  textures: ReadonlyMap<string, Texture>;
  /** Krytí stavby při pohledu na skryté rozvody. */
  ghost: number;
  onPick: (key: string) => void;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const own = JSON.stringify(batch.material);
  const material = useMemo(() => {
    const m = makeMaterial(batch.type, batch.material, textures);
    if (ghost < 1)
      Object.assign(m, { transparent: true, opacity: m.opacity * ghost, depthWrite: false });
    return m;
  }, [batch.type, own, textures, ghost]);
  useEffect(() => {
    invalidate();
    return () => disposeMaterial(material);
  }, [material, invalidate]);
  const glass = batch.type === 'glass';
  return (
    <mesh
      geometry={batch.geometry}
      material={material}
      castShadow={!glass && ghost === 1 && !batch.patches[0]!.noShadow}
      receiveShadow={!glass && ghost === 1}
      dispose={null}
      onClick={(e) => {
        if (glass || ghost < 0.5 || e.delta >= 4 || e.faceIndex == null) return;
        e.stopPropagation();
        const patch = patchAt(batch, e.faceIndex);
        if (patch) onPick(patch.key);
      }}
    />
  );
}
function Highlight({ patch, origin }: { patch: VisualPatch; origin: Xyz }) {
  const batch = useMemo(() => batches([patch], origin)[0]!, [patch, origin]);
  useEffect(() => () => batch.geometry.dispose(), [batch]);
  return (
    <mesh name="editor" geometry={batch.geometry} raycast={() => {}} renderOrder={5}>
      <meshBasicMaterial
        color="#f0a53a"
        transparent
        opacity={0.38}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
      />
    </mesh>
  );
}
function Ground({ z, radius, ghost }: { z: number; radius: number; ghost: number }) {
  return (
    <mesh rotation-x={-Math.PI / 2} position-y={z - 0.005} receiveShadow raycast={() => {}}>
      <circleGeometry args={[radius * 40, 64]} />
      <meshStandardMaterial
        color="#8a9a70"
        roughness={1}
        key={ghost < 1 ? 'ghost' : 'solid'}
        transparent={ghost < 1}
        opacity={ghost}
        depthWrite={ghost === 1}
      />
    </mesh>
  );
}

function Light({
  direction,
  elevation,
  radius,
  shadows,
  lamps,
}: {
  direction: Xyz;
  elevation: number;
  radius: number;
  shadows: boolean;
  /** Svítí jen svítidla, z oblohy zbývá nepatrný odlesk. */
  lamps: boolean;
}) {
  const light = useRef<DirectionalLight>(null);
  const { scene, invalidate, gl } = useThree();
  const { exposure, background } = useVisualState();
  const sky = useMemo(() => skyTexture(elevation), [elevation]);
  useEffect(() => {
    // obloha, odrazy a expozice patří scéně, ne jednomu prvku
    scene.environment = sky;
    scene.environmentIntensity = lamps ? 0.25 : 0.55;
    invalidate();
    return () => {
      scene.environment = null;
      sky.dispose();
    };
  }, [scene, sky, lamps, invalidate]);
  useEffect(() => {
    scene.background = background ? sky : null;
    invalidate();
    return () => {
      scene.background = null;
    };
  }, [scene, sky, background, invalidate]);
  useEffect(() => {
    // expozici nastavuje vykreslovač
    (gl as WebGLRenderer).toneMappingExposure = exposure;
    invalidate();
  }, [gl, exposure, invalidate]);
  const reach = radius * 1.6;
  useLayoutEffect(() => {
    const l = light.current;
    if (!l) return;
    const c = l.shadow.camera;
    Object.assign(c, { left: -reach, right: reach, top: reach, bottom: -reach });
    Object.assign(c, { near: 0.1, far: radius * 12 });
    c.updateProjectionMatrix();
    l.shadow.needsUpdate = true;
    invalidate();
  }, [reach, radius, direction, invalidate]);
  const up = elevation > 0;
  const low = Math.min(1, Math.max(0, elevation / 12));
  return (
    <directionalLight
      ref={light}
      position={[direction[0] * radius * 5, direction[1] * radius * 5, direction[2] * radius * 5]}
      // pod obzorem není přímé světlo
      intensity={up ? 1.2 + 2.6 * low : 0}
      color={
        up && low < 1 ? `hsl(${28 + 14 * low}, ${80 - 45 * low}%, ${68 + 24 * low}%)` : '#fff6e8'
      }
      castShadow={shadows && up}
      shadow-mapSize={[2048, 2048]}
      shadow-bias={-0.0004}
      shadow-normalBias={0.02}
      shadow-radius={3}
    />
  );
}

function Rig({
  pose,
  origin,
  radius,
  stage,
}: {
  pose: RefObject<Pose | null>;
  origin: Xyz;
  radius: number;
  stage: RefObject<Stage | null>;
}) {
  const { camera, gl, scene, invalidate, setDpr } = useThree();
  const controls = useRef<{ target: Vector3; update: () => void } | null>(null);
  const start = useRef(origin);
  const { lowPower } = useVisualState();
  const rest = useRef<ReturnType<typeof setTimeout> | null>(null);
  const world = (v: Vector3): Xyz => [
    v.x * METRE + origin[0],
    v.y * METRE + origin[1],
    v.z * METRE + origin[2],
  ];
  const local = (v: Xyz) =>
    new Vector3((v[0] - origin[0]) / METRE, (v[1] - origin[1]) / METRE, (v[2] - origin[2]) / METRE);
  const go = ({ position, target }: Pose) => {
    camera.position.copy(local(position));
    controls.current?.target.copy(local(target));
    controls.current?.update();
    camera.lookAt(local(target));
    invalidate();
  };
  const save = () => {
    pose.current = {
      position: world(camera.position),
      target: world(controls.current?.target ?? new Vector3()),
    };
  };
  useLayoutEffect(() => {
    const c = camera as PerspectiveCamera;
    c.fov = 44;
    c.updateProjectionMatrix();
    if (pose.current) go(pose.current);
    else {
      camera.position.set(1.12, 0.85, 1.72).setLength(radius * 2.9);
      camera.lookAt(0, 0, 0);
      invalidate();
      save();
    }
    start.current = origin;
    // změna stavby kamerou nehýbe, jen její soustavou souřadnic
  }, [origin]);
  useLayoutEffect(() => {
    stage.current = {
      shoot: (o) => capture(gl as WebGLRenderer, scene, camera as PerspectiveCamera, o),
      pose: () => {
        save();
        return pose.current!;
      },
      go: (next, fovDeg) => {
        if (fovDeg && 'fov' in camera) {
          (camera as PerspectiveCamera).fov = fovDeg;
          camera.updateProjectionMatrix();
        }
        go(next);
        pose.current = next;
      },
    };
    return () => {
      stage.current = null;
    };
  });
  useEffect(
    () => () => {
      if (rest.current) clearTimeout(rest.current);
    },
    [],
  );
  useMeter();
  const full = () => Math.min(window.devicePixelRatio, lowPower ? 1 : 2);
  return (
    <OrbitControls
      ref={controls as never}
      makeDefault
      enableDamping={false}
      minDistance={0.3}
      maxDistance={radius * 14}
      maxPolarAngle={Math.PI * 0.92}
      onStart={() => {
        if (rest.current) clearTimeout(rest.current);
        // při pohybu stačí hrubší obraz, detail se dopočítá po zastavení
        setDpr(lowPower ? 0.5 : Math.min(1, full()));
      }}
      onEnd={() => {
        save();
        if (rest.current) clearTimeout(rest.current);
        rest.current = setTimeout(() => {
          setDpr(full());
          invalidate();
        }, 220);
      }}
    />
  );
}

/** Snímkový čas se měří jen mezi snímky plynulého pohybu. */
function useMeter() {
  const { gl } = useThree();
  const opened = useRef(performance.now());
  const times = useRef<{ last: number; list: number[]; first: number | null }>({
    last: 0,
    list: [],
    first: null,
  });
  useFrame(() => {
    const now = performance.now();
    const m = times.current;
    if (now - m.last < 250) m.list = [...m.list.slice(-59), now - m.last];
    m.last = now;
    requestAnimationFrame(() => {
      m.first ??= performance.now() - opened.current;
      const { memory, render } = (gl as WebGLRenderer).info;
      const sorted = [...m.list].sort((a, b) => a - b);
      useVisualState.setState({
        stats: {
          firstMs: Math.round(m.first),
          frameMs: sorted.length ? Math.round(sorted[sorted.length >> 1]! * 10) / 10 : null,
          geometries: memory.geometries,
          textures: memory.textures,
          triangles: render.triangles,
        },
      });
    });
  });
}
function Performance() {
  const { t } = useTranslation();
  const s = useVisualState((v) => v.stats);
  if (!s) return null;
  return (
    <details className="visual-stats" data-testid="visual-stats" data-stats={JSON.stringify(s)}>
      <summary>{t('visual.stats')}</summary>
      <p>
        {t('visual.statsText', {
          first: s.firstMs,
          frame: s.frameMs === null ? '—' : s.frameMs.toLocaleString('cs-CZ'),
          tri: s.triangles.toLocaleString('cs-CZ'),
          geo: s.geometries,
          tex: s.textures,
        })}
      </p>
    </details>
  );
}
