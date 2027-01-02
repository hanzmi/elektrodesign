import type { Id, Project } from '@ed/core';
import { type HiddenPart, isMotionSensor } from '@ed/electrical';
import {
  type VisualPatch,
  type Xyz,
  blindBox,
  openingViews,
  resolveDevice,
  walkMove,
  walkWorld,
} from '@ed/geometry';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  type InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  type PerspectiveCamera,
  Quaternion,
  SRGBColorSpace,
  type Texture,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { useCatalog } from '../catalog';
import { type RoomBake, litColours } from '../twinLight';
import { LAYER_COLORS } from './layer-colors';
import type { Stage } from './Visual3D';
import { placed, toggleDoor, nearestDoor, openSet } from './WalkPanel';
import { luxRgb } from './lux-scale';
import type { KnxRun, LitRoom } from './useTwinLight';
import { type Walker, useVisualState } from './visual-state';
import { METRE, type Pose, capture, makeMaterial } from './visual-three';
import { moveOf, walkInput, walkStep } from './walk-input';

const local = (v: Xyz, origin: Xyz) =>
  new Vector3((v[0] - origin[0]) / METRE, (v[1] - origin[1]) / METRE, (v[2] - origin[2]) / METRE);

// ---- umělé světlo

/** Jas bílé plochy s touto svítivostí (cd/m²) je v obrazu 1. Pevné, aby šly obrazy porovnat. */
export const REFERENCE_CD = 100;
export function LitSurfaces({
  rooms,
  bakes,
  patches,
  map,
  ...rest
}: {
  rooms: readonly LitRoom[];
  bakes: ReadonlyMap<Id, RoomBake>;
  patches: readonly VisualPatch[];
  map: boolean;
  origin: Xyz;
  textures: ReadonlyMap<string, Texture>;
}) {
  const shown = useMemo(() => new Map(patches.map((x) => [x.key, x])), [patches]);
  return rooms.flatMap((r) => {
    const bake = bakes.get(r.id);
    if (!bake) return [];
    const looks = new Map<string, { patch: VisualPatch; ranges: [number, number][] }>();
    for (const x of bake.surface.parts) {
      const patch = shown.get(x.key);
      if (!patch) continue;
      const key = patch.look.material?.id ?? patch.type;
      const row = looks.get(key) ?? { patch, ranges: [] };
      row.ranges.push([x.start, x.count]);
      looks.set(key, row);
    }
    return [...looks].map(([key, { patch, ranges }]) => (
      <LitPart
        key={`${r.id}:${key}:${ranges.join(';')}`}
        {...{ bake, patch, ranges, map, ...rest }}
        tints={r.result.tints}
      />
    ));
  });
}
function LitPart({
  bake,
  patch,
  ranges,
  tints,
  map,
  origin,
  textures,
}: {
  bake: RoomBake;
  patch: VisualPatch;
  ranges: readonly [number, number][];
  tints: LitRoom['result']['tints'];
  map: boolean;
  origin: Xyz;
  textures: ReadonlyMap<string, Texture>;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const geometry = useMemo(() => {
    const { positions, uvs } = bake.surface;
    const g = new BufferGeometry();
    const cut = (list: readonly number[], k: number) =>
      ranges.flatMap(([s, n]) => list.slice(s * k, (s + n) * k));
    g.setAttribute(
      'position',
      new Float32BufferAttribute(
        cut(positions, 3).map((v, i) => (v - origin[i % 3]!) / METRE),
        3,
      ),
    );
    g.setAttribute('uv', new Float32BufferAttribute(cut(uvs, 2), 2));
    g.setAttribute(
      'color',
      new Float32BufferAttribute(new Float32Array(g.attributes.position!.count * 3), 3),
    );
    return g;
  }, [bake, origin]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const look = JSON.stringify(patch.look.material);
  const material = useMemo(() => {
    const m = new MeshBasicMaterial({
      ...{ vertexColors: true, toneMapped: !map },
      ...{ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 },
    });
    if (!map) {
      const base = makeMaterial(patch.type, patch.look.material, textures);
      m.color.copy(base.color);
      m.map = base.map;
      base.normalMap?.dispose();
      base.dispose();
    }
    return m;
  }, [look, patch.type, textures, map]);
  useEffect(
    () => () => {
      material.map?.dispose();
      material.dispose();
    },
    [material],
  );
  useLayoutEffect(() => {
    const light = litColours(bake, tints);
    const target = geometry.attributes.color!;
    const c = new Color();
    let at = 0;
    for (const [s, n] of ranges)
      for (let i = s; i < s + n; i++, at++) {
        const k = bake.surface.index[i]! * 3;
        const [r, g, b] = [light[k]!, light[k + 1]!, light[k + 2]!];
        if (map) {
          const [x, y, z] = luxRgb(0.2126 * r + 0.7152 * g + 0.0722 * b);
          c.setRGB(x / 255, y / 255, z / 255, SRGBColorSpace);
        } else c.setRGB(r, g, b).multiplyScalar(1 / (Math.PI * REFERENCE_CD));
        target.setXYZ(at, c.r, c.g, c.b);
      }
    target.needsUpdate = true;
    invalidate();
  }, [geometry, bake, tints, map, invalidate]);
  return <mesh geometry={geometry} material={material} raycast={() => {}} dispose={null} />;
}

// ---- ovladače, světla a žaluzie

/** Značky ovladačů a světel; kliknutí na ovladač ho ukáže v panelu. Na snímku nejsou. */
export function Markers({
  project: p,
  floorIds,
  rooms,
  run,
  origin,
}: {
  project: Project;
  floorIds: readonly Id[];
  rooms: readonly LitRoom[];
  run: KnxRun;
  origin: Xyz;
}) {
  const { byCode } = useCatalog();
  const { controller, set } = useVisualState();
  const list = useMemo(() => {
    const controllers = new Set(run.sim.links.map((l) => l.controllerId));
    return Object.values(p.devices).flatMap((d) => {
      const item = byCode.get(d.catalogCode);
      const floor = p.floors[d.floorId];
      const light = item?.category === 'luminaire';
      if (!floor || !floorIds.includes(d.floorId) || !(light || controllers.has(d.id))) return [];
      const r = resolveDevice(p, d);
      if (!r) return [];
      const q = placed(p, d.floorId, r.pose);
      const z = r.heightMm ?? (d.mounting === 'ceiling' ? floor.clearHeightMm - 40 : 1100);
      const kind = light ? 'light' : isMotionSensor(item ?? null) ? 'sensor' : 'button';
      return [{ id: d.id, kind, at: [q.x, floor.elevationMm + z, q.y] as Xyz } as const];
    });
  }, [p, byCode, floorIds, run.sim]);
  const on = new Set(
    rooms.flatMap((r) => [...r.result.output].flatMap(([id, v]) => (v.flux > 0 ? [id] : []))),
  );
  return list.map((x) => (
    <mesh
      key={x.id}
      name="editor"
      position={local(x.at, origin)}
      renderOrder={8}
      onClick={(e) => {
        if (x.kind === 'light' || e.delta >= 4) return;
        e.stopPropagation();
        set({ controller: x.id });
      }}
    >
      {x.kind === 'light' ? (
        <sphereGeometry args={[0.06, 16, 12]} />
      ) : (
        <boxGeometry args={[0.1, 0.1, 0.1]} />
      )}
      <meshBasicMaterial
        color={
          x.kind === 'light'
            ? on.has(x.id)
              ? '#ffd257'
              : '#6b7280'
            : x.id === controller
              ? '#f0a53a'
              : x.kind === 'sensor'
                ? '#8835c5'
                : '#0061b0'
        }
      />
    </mesh>
  ));
}
export function Blinds({
  project: p,
  list,
  origin,
}: {
  project: Project;
  list: readonly { openingId: Id; position: number }[];
  origin: Xyz;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const boxes = useMemo(() => {
    const view = openingViews(p);
    return list.flatMap((b) => {
      const v = view(b.openingId);
      const box = v && blindBox(p, v, b.position);
      if (!box) return [];
      const [a, c, d] = box.polygon as [
        { x: number; y: number },
        { x: number; y: number },
        { x: number; y: number },
      ];
      return [
        {
          id: box.openingId,
          at: [(a.x + d.x) / 2, (box.z0 + box.z1) / 2, (a.y + d.y) / 2] as Xyz,
          size: [
            Math.hypot(c.x - a.x, c.y - a.y) / METRE,
            (box.z1 - box.z0) / METRE,
            0.03,
          ] as const,
          turn: -Math.atan2(c.y - a.y, c.x - a.x),
        },
      ];
    });
  }, [p, list]);
  useEffect(() => invalidate(), [boxes, invalidate]);
  return boxes.map((b) => (
    <mesh
      key={b.id}
      position={local(b.at, origin)}
      rotation-y={b.turn}
      scale={[...b.size]}
      castShadow
      receiveShadow
      raycast={() => {}}
    >
      <boxGeometry />
      <meshStandardMaterial color="#b9bec4" roughness={0.6} />
    </mesh>
  ));
}

// ---- skryté rozvody

const UP = new Vector3(0, 1, 0);
export function HiddenMeshes({
  parts,
  branch,
  origin,
}: {
  parts: readonly HiddenPart[];
  /** Zvýrazněná větev vybraného dílu. */
  branch: ReadonlySet<string>;
  origin: Xyz;
}) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const { hidden, set } = useVisualState();
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const matrix = new Matrix4();
    const turn = new Quaternion();
    parts.forEach((x, i) => {
      // výkres má y dozadu, scéna výšku uprostřed
      const a = local([x.a[0], x.a[2], x.a[1]], origin);
      const b = local([x.b[0], x.b[2], x.b[1]], origin);
      const d = b.clone().sub(a);
      const length = d.length();
      const r = Math.max(0.012, (x.diameterMm ?? 20) / 2 / METRE);
      turn.setFromUnitVectors(UP, d.normalize());
      matrix.compose(a.add(b).multiplyScalar(0.5), turn, new Vector3(r, length, r));
      m.setMatrixAt(i, matrix);
      const c = new Color(x.conflict ? '#de172d' : LAYER_COLORS[x.layer]);
      if (x.state === 'estimate') c.lerp(new Color('#ffffff'), 0.55);
      if (branch.has(x.key)) c.lerp(new Color('#ffb020'), x.key === hidden.picked ? 1 : 0.6);
      m.setColorAt(i, c);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
    invalidate();
  }, [parts, branch, hidden.picked, origin, invalidate]);
  return (
    <instancedMesh
      key={parts.length}
      ref={ref}
      args={[undefined, undefined, parts.length]}
      renderOrder={3}
      onClick={(e) => {
        const x = e.instanceId === undefined ? undefined : parts[e.instanceId];
        if (!x || e.delta >= 4) return;
        e.stopPropagation();
        set({ hidden: { ...hidden, picked: x.key } });
      }}
    >
      <cylinderGeometry args={[1, 1, 1, 12]} />
      <meshStandardMaterial roughness={0.6} />
    </instancedMesh>
  );
}

// ---- procházka

const rad = Math.PI / 180;
const ahead = (w: Walker): Xyz => [
  Math.cos(w.yawDeg * rad) * Math.cos(w.pitchDeg * rad),
  Math.sin(w.pitchDeg * rad),
  Math.sin(w.yawDeg * rad) * Math.cos(w.pitchDeg * rad),
];
/** Kamera v očích. Poloha je dočasný stav zobrazení, do projektu ani historie nejde. */
export function WalkRig({
  project: p,
  pose,
  origin,
  stage,
}: {
  project: Project;
  pose: RefObject<Pose | null>;
  origin: Xyz;
  stage: RefObject<Stage | null>;
}) {
  const { camera, gl, scene, invalidate } = useThree();
  const view = useVisualState();
  const me = useRef<Walker>(view.walker!);
  const feet = useRef(view.walker!.feetMm);
  const last = useRef(0);
  const told = useRef(0);
  const fly = view.camera === 'fly';
  const eye = view.eyeMm;
  const show = () => {
    const w = me.current;
    const position: Xyz = [w.x, feet.current + eye, w.y];
    const d = ahead(w);
    const target = position.map((v, i) => v + d[i]! * 3000) as Xyz;
    camera.position.copy(local(position, origin));
    camera.lookAt(local(target, origin));
    pose.current = { position, target };
  };
  const tell = () => useVisualState.setState({ walker: me.current });
  useLayoutEffect(() => {
    const c = camera as PerspectiveCamera;
    c.fov = view.fovDeg;
    c.updateProjectionMatrix();
    show();
    invalidate();
  }, [camera, view.fovDeg, eye, origin, invalidate]);
  // skok z panelu, uložená kamera nebo směr zadaný číslem
  useLayoutEffect(() => {
    if (!view.walker || view.walker === me.current) return;
    me.current = view.walker;
    feet.current = view.walker.feetMm;
    show();
    invalidate();
  }, [view.walker]);
  useFrame(() => {
    const now = performance.now();
    const dt = Math.min(0.1, last.current ? (now - last.current) / 1000 : 0.016);
    const moving = walkInput.held.size > 0;
    last.current = moving ? now : 0;
    if (moving) {
      const w = me.current;
      const s = walkStep(walkInput.held, w.yawDeg, view.speedMs, dt);
      let block = null;
      let next = { x: w.x + s.delta.x, y: w.y + s.delta.y, feetMm: w.feetMm };
      if (fly) next.feetMm += s.liftMm + s.forward * Math.sin(w.pitchDeg * rad);
      else {
        const r = walkMove(walkWorld(p), w, s.delta, openSet());
        next = r.state;
        block = r.block;
      }
      me.current = { ...w, ...next, yawDeg: w.yawDeg + s.turnDeg };
      if (now - told.current > 200) {
        told.current = now;
        tell();
        if (
          block?.sourceId !== view.walkBlock?.sourceId ||
          block?.reason !== view.walkBlock?.reason
        )
          useVisualState.setState({ walkBlock: block });
      }
      invalidate();
    }
    // schod se zdolá plynule
    const rise = me.current.feetMm - feet.current;
    if (Math.abs(rise) > 2) {
      feet.current += rise * Math.min(1, dt * 12);
      invalidate();
    } else feet.current = me.current.feetMm;
    show();
  });
  useEffect(() => {
    const el = gl.domElement;
    const box = el.closest<HTMLElement>('[data-testid=visual-viewport]') ?? el;
    let look: { id: number; x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      look = { id: e.pointerId, x: e.clientX, y: e.clientY };
      box.focus({ preventScroll: true });
    };
    const turn = (e: PointerEvent) => {
      if (look?.id !== e.pointerId) return;
      const k = 0.25;
      const w = me.current;
      me.current = {
        ...w,
        yawDeg: w.yawDeg - (e.clientX - look.x) * k,
        pitchDeg: Math.max(-85, Math.min(85, w.pitchDeg + (e.clientY - look.y) * k)),
      };
      look = { id: e.pointerId, x: e.clientX, y: e.clientY };
      invalidate();
    };
    const end = (e: PointerEvent) => {
      if (look?.id !== e.pointerId) return;
      look = null;
      tell();
    };
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = moveOf(e.code);
      if (k) walkInput.press(k);
      else if (e.code === 'KeyE') {
        const door = e.repeat ? null : nearestDoor(p, me.current);
        if (door) toggleDoor(door);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const up = (e: KeyboardEvent) => {
      const k = moveOf(e.code);
      if (k) walkInput.release(k);
    };
    const stop = () => {
      look = null;
      walkInput.stop();
      tell();
    };
    const hidden = () => document.hidden && stop();
    const off = walkInput.subscribe(() => {
      if (walkInput.held.size) invalidate();
      else tell();
    });
    const many: [EventTarget, string, EventListener][] = [
      [el, 'pointerdown', down as EventListener],
      [window, 'pointermove', turn as EventListener],
      [window, 'pointerup', end as EventListener],
      [window, 'pointercancel', stop],
      [box, 'keydown', key as EventListener],
      [window, 'keyup', up as EventListener],
      [window, 'blur', stop],
      [document, 'visibilitychange', hidden],
    ];
    many.forEach(([t, n, f]) => t.addEventListener(n, f));
    box.focus({ preventScroll: true });
    return () => {
      many.forEach(([t, n, f]) => t.removeEventListener(n, f));
      off();
      walkInput.stop();
      tell();
    };
  }, [gl, p, invalidate]);
  useLayoutEffect(() => {
    stage.current = {
      shoot: (o) => capture(gl as WebGLRenderer, scene, camera as PerspectiveCamera, o),
      pose: () => pose.current!,
      go: (next, fovDeg) => {
        const d = next.target.map((v, i) => v - next.position[i]!) as Xyz;
        const flat = Math.hypot(d[0], d[2]);
        view.set({
          walker: {
            ...{ x: next.position[0], y: next.position[2], feetMm: next.position[1] - eye },
            yawDeg: Math.atan2(d[2], d[0]) / rad,
            pitchDeg: Math.atan2(d[1], flat) / rad,
          },
          ...(fovDeg && { fovDeg }),
        });
      },
    };
    return () => {
      stage.current = null;
    };
  });
  return null;
}
