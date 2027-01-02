import { OpeningModels, OpeningDimensions } from './OpeningModel';
import { useNavStore } from '../navigate';
import { PortalHeight } from './PortalHeight';
import { effectiveRouteNodes } from '@ed/core';
import { ConduitLayers } from './ConduitLayers';
import { CableEntry, CableEntrySelect } from './CableEntry';
import { type RefObject, Suspense, lazy, useRef, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { panelScene, categoryHeightMm } from '@ed/electrical';
import { Line, OrbitControls, Edges } from '@react-three/drei';
import {
  BufferGeometry,
  Color,
  Matrix4,
  Plane,
  type InstancedMesh,
  DoubleSide,
  Float32BufferAttribute,
  Shape,
  ShapeUtils,
  Vector2,
  Vector3,
  Spherical,
} from 'three';
import type { Floor as FloorModel, Id, PathPoint, Opening } from '@ed/core';
import {
  type BuildingModel,
  openingViews,
  type OpeningView,
  foundationRebar,
  type VerticalBar,
  sceneModel,
  applyPlacement,
  fromPlacement,
  localIfc,
  scenePoint,
  wallTopMm,
  updateDevice,
  floorWalls,
  roomFloors,
  resolveDevice,
  wallElevation,
  elevationWiring,
  type RoofFace,
  planeZ,
  type Vec2,
  pvLayout,
  sceneRoof,
} from '@ed/geometry';
import { useProjectStore } from '../store';
import { useCatalog } from '../catalog';
import { IfcModelMesh, IfcTypes, ifcCorners, useIfcMesh } from './IfcModelMesh';
import { BandLegend, installationBands } from './InstallationBands';
import { useCables, useRoutingOptions } from './routing';
import { type SpaceItem, type SpaceReport, isCollision } from '@ed/electrical';
import {
  BuildingSection,
  ROOF_COLOR,
  SOLID_COLORS,
  SpaceIssues,
  faceBands,
} from './BuildingSection';
import { LOOK_COLORS } from './layer-looks';
import { SpaceCheck, useSpaceCheck } from './SpaceCheck';
import './building3d.css';
import { FormNumber } from '../ui/number-field';
import type { Pose } from './visual-three';

const Visual3D = lazy(() => import('./Visual3D'));

type XYZ = [number, number, number];
const xyz = (p: PathPoint): XYZ => [p.x, p.zMm, p.y];
const colors = {
  bars: '#006b80',
  devices: '#0061b0',
  wires: '#df490b',
  routes: '#00857b',
  sleeves: '#8835c5',
};
function VerticalBars({
  bars,
  elevation,
  ghost,
}: {
  bars: VerticalBar[];
  elevation: number;
  ghost: boolean;
}) {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current!;
    const matrix = new Matrix4();
    const normal = new Color(colors.bars),
      conflict = new Color('#de172d');
    bars.forEach((bar, i) => {
      const r = bar.diameterMm / 2;
      matrix
        .makeScale(r, bar.z1 - bar.z0, r)
        .setPosition(bar.x, (bar.z1 + bar.z0) / 2 - elevation, bar.y);
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, bar.conflict ? conflict : normal);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [bars, elevation]);
  // Ve vzdáleném pohledu může mít skutečný průměr méně než pixel.
  const highlights = useMemo(
    () =>
      new Float32Array(
        bars.flatMap((b) =>
          b.conflict ? [b.x, b.z0 - elevation, b.y, b.x, b.z1 - elevation, b.y] : [],
        ),
      ),
    [bars, elevation],
  );
  return (
    <>
      <instancedMesh ref={ref} args={[undefined, undefined, bars.length]}>
        <cylinderGeometry args={[1, 1, 1, 12]} />
        <meshBasicMaterial />
      </instancedMesh>
      {ghost && highlights.length > 0 && (
        <lineSegments renderOrder={10}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[highlights, 3]} />
          </bufferGeometry>
          <lineBasicMaterial color="#de172d" transparent depthTest={false} depthWrite={false} />
        </lineSegments>
      )}
    </>
  );
}

function Fit({
  radius,
  opening,
  center,
  el,
  side,
  pose,
  floor,
}: {
  radius: number;
  opening: OpeningView | null;
  center: XYZ;
  el: number;
  side: number;
  /** Kamera společná s vizualizací, v souřadnicích projektu. */
  pose: RefObject<Pose | null>;
  floor: FloorModel;
}) {
  const controls = useRef<{ target: Vector3; update: () => void } | null>(null);
  const x = opening ? opening.center.x + center[0] : 0,
    y = opening ? (opening.z0 + opening.z1) / 2 - el + center[1] : 0,
    z = opening ? opening.center.y + center[2] : 0;
  const { width, height } = useThree((s) => s.size);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const transition = useRef<{ start: number; end: Spherical } | null>(null);
  const entered = useRef(false);
  useFrame(() => {
    const move = transition.current;
    if (!move) return;
    const t = Math.min(1, (performance.now() - move.start) / 420);
    const progress = t * t * (3 - 2 * t);
    const { radius: r, phi, theta } = move.end;
    camera.position
      .setFromSphericalCoords(r, 0.05 + (phi - 0.05) * progress, theta)
      .add(new Vector3(x, y, z));
    camera.lookAt(x, y, z);
    if (t < 1) invalidate();
    else transition.current = null;
  });
  useLayoutEffect(() => {
    const distance = radius * 2.85 * Math.max(1, height / Math.max(1, width));
    camera.position.set(1.12, 1.95, 1.72).setLength(distance);
    if (opening) {
      const d =
        1.85 *
        Math.max((opening.widthMm * height) / Math.max(1, width), opening.z1 - opening.z0, 700);
      camera.position.set(
        x + side * d * opening.normal.x,
        y + d * 0.06,
        z + side * d * opening.normal.y,
      );
    }
    if (
      !entered.current &&
      width > 0 &&
      height > 0 &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      const end = new Spherical().setFromVector3(camera.position.clone().sub(new Vector3(x, y, z)));
      transition.current = { start: performance.now(), end };
      camera.position.setFromSphericalCoords(end.radius, 0.05, end.theta).add(new Vector3(x, y, z));
    } else if (entered.current) transition.current = null;
    if (width > 0 && height > 0) entered.current = true;
    camera.lookAt(x, y, z);
    if (pose.current && !opening) {
      const local = ([px, py, pz]: XYZ) => {
        const q = fromPlacement({ x: px, y: pz }, floor.placement);
        return new Vector3(q.x + center[0], py - el + center[1], q.y + center[2]);
      };
      transition.current = null;
      camera.position.copy(local(pose.current.position));
      const at = local(pose.current.target);
      controls.current?.target.copy(at);
      camera.lookAt(at);
    }
    invalidate();
    // poloha z vizualizace se bere jen při otevření pohledu
  }, [camera, invalidate, radius, width, height, opening, x, y, z, side]);
  return (
    <OrbitControls
      ref={controls as never}
      onStart={() => {
        transition.current = null;
      }}
      onEnd={() => {
        const world = (v: Vector3): XYZ => {
          const q = applyPlacement({ x: v.x - center[0], y: v.z - center[2] }, floor.placement);
          return [q.x, v.y - center[1] + el, q.y];
        };
        if (controls.current)
          pose.current = {
            position: world(camera.position),
            target: world(controls.current.target),
          };
      }}
      target={[x, y, z]}
      makeDefault
      enableDamping={false}
      minPolarAngle={0.05}
      maxPolarAngle={Math.PI / 2}
      minDistance={radius * 0.12}
      maxDistance={radius * 12}
      key={width + '-' + height}
    />
  );
}

// Split the wall at each jamb and remove only the covered vertical intervals.
function blocks(length: number, h: number, openings: Opening[], base: number) {
  const clamp = (x: number) => Math.max(0, Math.min(length, x));
  const cuts = [
    0,
    length,
    ...openings.flatMap((o) => [
      clamp(o.offsetMm - o.widthMm / 2),
      clamp(o.offsetMm + o.widthMm / 2),
    ]),
  ].sort((a, b) => a - b);
  const result: { x: number; y: number; w: number; h: number }[] = [];
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1]!,
      b = cuts[i]!,
      x = (a + b) / 2;
    if (b <= a) continue;
    let low = -base;
    function fill(top: number) {
      if (top > low) result.push({ x, y: (top + low) / 2, w: b - a, h: top - low });
    }
    for (const o of openings
      .filter((o) => Math.abs(x - o.offsetMm) < o.widthMm / 2)
      .sort((a, b) => a.sillMm - b.sillMm)) {
      fill(Math.min(h, o.sillMm));
      low = Math.max(low, o.sillMm + o.heightMm);
    }
    fill(h);
  }
  return result;
}
/** Šikmá deska střechy: horní a spodní plocha a svislé boky, výšky od podlahy podlaží. */
function roofGeometry(f: RoofFace, floorMm: number, low = 0, high = f.thickMm) {
  const n = f.polygon.length;
  const points = [low, high].flatMap((up) =>
    f.polygon.flatMap((q) => [q.x, planeZ(f.plane, q) + up - floorMm, q.y]),
  );
  const cap = ShapeUtils.triangulateShape(
    f.polygon.map((q) => new Vector2(q.x, q.y)),
    [],
  );
  const index = [
    ...cap.flat(),
    ...cap.flatMap(([a, b, c]) => [c! + n, b! + n, a! + n]),
    ...f.polygon.flatMap((_, i) => {
      const k = (i + 1) % n;
      return [i, k, k + n, i, k + n, i + n];
    }),
  ];
  const flat = new BufferGeometry();
  flat.setAttribute('position', new Float32BufferAttribute(points, 3));
  flat.setIndex(index);
  // bez sdílených vrcholů drží hrany ostré stínování
  const geometry = flat.toNonIndexed();
  geometry.computeVertexNormals();
  return geometry;
}
const PV_COLOR = '#1d3557';
const PV_LIFT_MM = 60;
/** Panely těsně nad krytinou. */
function panelGeometry(panels: { face: RoofFace; corners: Vec2[] }[], floorMm: number) {
  const geometry = new BufferGeometry();
  const points = panels.flatMap(({ face, corners }) => {
    const q = corners.map((c) => [
      c.x,
      planeZ(face.plane, c) + face.thickMm + PV_LIFT_MM - floorMm,
      c.y,
    ]);
    return [q[0]!, q[1]!, q[2]!, q[0]!, q[2]!, q[3]!].flat();
  });
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return geometry;
}
function supported() {
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
}
export default function Model({
  initial,
  target,
  onLeave,
}: {
  initial: Id;
  /** Stěna nebo prvek, ze kterých se náhled otevřel. */
  target: Id | null;
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  const [ok] = useState(supported);
  const p = useProjectStore((s) => s.project);
  const [chosen, choose] = useState(initial);
  const id = p.floors[chosen] ? chosen : initial;
  useLayoutEffect(() => {
    if (chosen !== id) choose(id);
  }, [chosen, id]);
  const { list } = useCables();
  const opening = useMemo(() => {
    const o = target && openingViews(p, id)(target);
    return o && o.floorId === id ? o : null;
  }, [p, id, target]);
  const building = useMemo(() => sceneModel(p, id), [p, id]);
  const report = useSpaceCheck(p, list);
  const [view, setView] = useState<'3d' | 'visual' | 'section'>('3d');
  const [focus, setFocus] = useState<SpaceItem | null>(null);
  const pose = useRef<Pose | null>(null);
  return (
    <>
      <div className="model-floor">
        <select
          aria-label={t('model3.floor')}
          value={id}
          onChange={(e) => {
            pose.current = null;
            choose(e.target.value as Id);
          }}
        >
          {p.floorOrder.map((i) => (
            <option key={i} value={i}>
              {p.floors[i]?.name}
            </option>
          ))}
        </select>
        {(['3d', 'visual', 'section'] as const).map((v) => (
          <button
            key={v}
            aria-pressed={view === v}
            data-testid={`space-view-${v}`}
            onClick={() => {
              setView(v);
              setFocus(null);
            }}
          >
            {t(`space.view.${v}`)}
          </button>
        ))}
      </div>
      <div className="model-conduits">
        <ConduitLayers key={id} floor={p.floors[id]!} />
      </div>
      <SpaceIssues project={p} model={building} />
      {view === 'section' ? (
        building.solids.length ? (
          <BuildingSection
            opening={opening}
            frame={id}
            key={id + (focus?.key ?? '')}
            project={p}
            model={building}
            cables={list}
            items={report.items}
            focus={focus}
          />
        ) : (
          <p>{t('model3.empty')}</p>
        )
      ) : ok && view === 'visual' ? (
        <Suspense fallback={<p>{t('model3.loading')}</p>}>
          <Visual3D pose={pose} floorId={id} onLeave={onLeave} />
        </Suspense>
      ) : ok ? (
        <Floor
          pose={pose}
          key={id}
          id={id}
          building={building}
          report={report}
          opening={opening}
          target={target}
          onLeave={onLeave}
        />
      ) : (
        <p role="alert">{t(view === 'visual' ? 'visual.noGpu' : 'model3.error')}</p>
      )}
      <SpaceCheck
        project={p}
        report={report}
        model={building}
        onLeave={onLeave}
        onSection={(item) => {
          setFocus(item);
          setView('section');
        }}
      />
    </>
  );
}
function Floor({
  pose,
  opening,
  id,
  building,
  report,
  target,
  onLeave,
}: {
  id: Id;
  building: BuildingModel;
  opening: OpeningView | null;
  report: SpaceReport;
  target: Id | null;
  onLeave: () => void;
  pose: RefObject<Pose | null>;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { list } = useCables();
  const { profile } = useRoutingOptions();
  const { byCode } = useCatalog();
  const nameOf = (deviceId: Id) => {
    const d = p.devices[deviceId];
    const panel = Object.values(p.panels).find((x) => x.deviceId === deviceId);
    return panel?.label || d?.label || (d ? (byCode.get(d.catalogCode)?.name ?? '?') : '?');
  };
  const [hidden, hide] = useState<Id[]>([]);
  const [side, setSide] = useState(1);
  const [layers, setLayers] = useState(false);
  const [reset, setReset] = useState(0);
  const [selected, pick] = useState<Id | null>(() =>
    target && p.devices[target]?.floorId === id ? target : null,
  );
  const [peek, reveal] = useState<Id | null>(null);
  useLayoutEffect(() => {
    if (selected && p.devices[selected]?.floorId !== id) pick(null);
    if (hidden.some((w) => p.walls[w]?.floorId !== id))
      hide(hidden.filter((w) => p.walls[w]?.floorId === id));
  }, [p, id, selected, hidden]);
  const marked = target && p.walls[target]?.floorId === id ? p.walls[target] : null;
  const [flags, toggle] = useState({
    roof: false,
    infill: true,
    covering: !!target && !!p.roofs?.some((r) => r.id === target),
    ghost: !opening,
    devices: true,
    wires: true,
    routes: true,
    sleeves: true,
    bars: false,
    bands: false,
    building: false,
    ifc: true,
  });
  const ifc = useIfcMesh(useProjectStore((s) => s.assets[p.ifcModel?.assetId ?? '']));
  const place = useMemo(() => (p.ifcModel ? localIfc(p.ifcModel, p.floors[id]!) : null), [p, id]);
  const [ifcHidden, hideIfc] = useState<string[]>([]);
  const [pins] = useState(() => new Map<Id, HTMLButtonElement>());
  const model = useMemo(() => {
    const height = p.floors[id]!.clearHeightMm;
    const axes = floorWalls(p, id);
    const levels = roomFloors(p, id);
    function makeShape(poly: { x: number; y: number }[]) {
      const shape = new Shape();
      poly.forEach(({ x, y }, i) => (i ? shape.lineTo(x, -y) : shape.moveTo(x, -y)));
      shape.closePath();
      return shape;
    }
    const top = p.floors[id]!.conduitLayers?.ceiling.thicknessMm ?? 0;
    const zones = levels.zones.map((z) => ({
      ...z,
      ceiling: p.rooms[z.id]!.ceilingBuildUpMm ?? top,
    }));
    // bez skladby je podlaha jen plocha, tělesa dodá společný model
    const surfaces = levels.base ? [] : levels.outlines.map(makeShape);
    const el = p.floors[id]!.elevationMm;
    const whole = flags.building;
    const projectOpening = openingViews(p, id);
    const infills = Object.values(p.openings).flatMap((o) => {
      if (!whole && p.walls[o.wallId]?.floorId !== id) return [];
      const view = projectOpening(o.id);
      return view && view.parts.length ? [view] : [];
    });
    const solids = building.solids
      .filter((s) => whole || s.floorId === id)
      .map((s) => {
        const shape = makeShape(s.polygon);
        shape.holes = s.holes.map(makeShape);
        return {
          ...s,
          shape,
          low: s.z0 - el,
          depth: s.z1 - s.z0,
          wallId: s.kind === 'lintel' ? p.openings[s.sourceId]!.wallId : s.sourceId,
        };
      });
    const covering = sceneRoof(p, id).faces.filter((f) => whole || f.floorId === id);
    const marks = report.items
      .filter((x) => (whole || x.floorId === id) && isCollision(x))
      .map((x) => ({ ...x, ...scenePoint(p, x.floorId, x, id) }));
    const customCeilings = zones.filter((z) => p.rooms[z.id]!.ceilingBuildUpMm != null);
    const walls = axes.map(({ id: key, a, b, thicknessMm }) => {
      const w = p.walls[key]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const openings = wallElevation(p, w, 'right', levels).openings.map((o) =>
        p.openings[o.id]!.sillMm === 0 && o.kind !== 'window'
          ? { ...o, heightMm: o.heightMm + o.sillMm + levels.base, sillMm: -levels.base }
          : o,
      );
      const planned = (['right', 'left'] as const).flatMap((side) => {
        const view = wallElevation(p, w, side, levels);
        return elevationWiring(p, w, side, view, list)
          .lines.filter((l) => l.planned)
          .map((l) => {
            const x = side === 'right' ? l.x : length - l.x,
              z = (side === 'right' ? 1 : -1) * (thicknessMm / 2 - (l.depthMm ?? 20));
            return [
              [x, l.z, z],
              [side === 'right' ? l.x2 : length - l.x2, l.z2, z],
            ] as XYZ[];
          });
      });
      return {
        a,
        key,
        thicknessMm,
        planned,
        angle: -Math.atan2(b.y - a.y, b.x - a.x),
        blocks: blocks(length, wallTopMm(p, w), openings, levels.base),
        bands: installationBands(p, key, profile, length, wallTopMm(p, w)),
      };
    });
    const all = Object.values(p.devices).filter((d) => d.floorId === id);
    const panels = new Map(Object.values(p.panels).map((panel) => [panel.deviceId, panel]));
    const devices = all.flatMap((d) => {
      const v = resolveDevice(p, d);
      if (!v) return [];
      const panel = panels.get(d.id);
      const cabinet = panel ? panelScene(p, panel.id).enclosure : null;
      // Pilíř stojí na zemi: výchozí výška rozvaděčů platí jen pro nástěnné.
      const standing = d.mounting === 'floor';
      const panelHeight = panel && !standing ? (v.heightMm ?? categoryHeightMm(p, 'panel')) : null;
      // With no height the cabinet rests on the floor in this preview only.
      const z = cabinet
        ? (panelHeight ?? cabinet.h / 2)
        : (v.heightMm ?? (d.mounting === 'ceiling' ? height : d.mounting === 'floor' ? 0 : null));
      if (z === null) return [];
      return [
        {
          id: d.id,
          cabinet,
          panel,
          unknownHeight: !!panel && !standing && panelHeight === null,
          angle: Math.PI / 2 - (v.pose.rotationDeg * Math.PI) / 180,
          name: [panel?.label || d.label, byCode.get(d.catalogCode)?.name ?? d.catalogCode]
            .filter(Boolean)
            .join(' · '),
          pos: [v.pose.x, z, v.pose.y] as XYZ,
        },
      ];
    });
    const lines: { points: XYZ[]; kind: 'wires' | 'routes' | 'sleeves' }[] = [];
    function segment(a: PathPoint, b: PathPoint, kind: 'wires' | 'routes' | 'sleeves') {
      if (a.floorId === id && b.floorId === id && (a.x !== b.x || a.y !== b.y || a.zMm !== b.zMm))
        lines.push({ points: [xyz(a), xyz(b)], kind });
    }
    const nodes = effectiveRouteNodes(p);
    for (const edge of Object.values(p.routeEdges)) {
      const a = nodes[edge.a],
        b = nodes[edge.b];
      if (a && b) segment(a, b, 'routes');
    }
    for (const c of list)
      if (c.status !== 'noRoute')
        c.points.slice(1).forEach((b, i) => segment(c.points[i]!, b, 'wires'));
    for (const c of list)
      for (const part of c.sleeves ?? []) segment(part.start, part.end, 'sleeves');
    const steel = foundationRebar(p).verticalModel;
    // obálka cizího modelu; u jednoho podlaží jen v půdorysu, výšku ořežou roviny
    const corners = flags.ifc && ifc && place ? ifcCorners(ifc, place) : [];
    const bars = steel.bars
      .filter((b) => whole || b.floorId === id)
      .map((b) => ({ ...b, ...scenePoint(p, b.floorId, b, id) }));
    const points = [
      ...corners.map((c) => ({ x: c[0], y: c[2] })),
      ...bars,
      ...solids.flatMap((s) => s.polygon),
      ...axes.flatMap((w) => [w.a, w.b]),
      ...(flags.covering ? covering.flatMap((f) => f.polygon) : []),
      ...devices.map((d) => ({ x: d.pos[0], y: d.pos[2] })),
      ...lines.flatMap((l) => l.points.map((v) => ({ x: v[0], y: v[2] }))),
    ];
    if (!points.length) return null;
    let x = Infinity,
      y = Infinity,
      xmax = -Infinity,
      ymax = -Infinity;
    for (const q of points) {
      x = Math.min(x, q.x);
      y = Math.min(y, q.y);
      xmax = Math.max(xmax, q.x);
      ymax = Math.max(ymax, q.y);
    }
    const dx = xmax - x,
      dy = ymax - y;
    const bottom = Math.max(
      bars.reduce((m, b) => Math.max(m, el - b.z0), levels.base),
      ...solids.map((s) => -s.low),
      ...(whole ? corners.map((c) => el - c[1]) : []),
    );
    const h = Math.max(
      bars.reduce((m, b) => Math.max(m, b.z1 - el), height + top),
      ...solids.map((s) => s.low + s.depth),
      ...(whole ? corners.map((c) => c[1] - el) : []),
      ...(flags.covering
        ? covering.flatMap((f) => f.polygon.map((q) => planeZ(f.plane, q) + f.thickMm - el))
        : []),
    );
    return {
      walls,
      bars,
      infills,
      omitted: steel.omitted.length,
      solids,
      covering: covering.flatMap((f) => {
        const roof = p.roofs?.find((r) => r.id === f.roofId);
        return (roof ? faceBands(p, f, roof) : []).map((b, i) => ({
          id: `${f.id}:${i}`,
          roofId: f.roofId,
          look: 'look' in b ? b.look : undefined,
          geometry: roofGeometry(f, el, b.low, b.high),
        }));
      }),
      pv: (p.energy?.pv ?? []).flatMap((field) => {
        const used = (pvLayout(p, field).layout?.slots ?? []).flatMap((s) => {
          const face = s.used && covering.find((f) => f.id === s.faceId);
          return face
            ? [{ face, corners: s.corners.map((q) => scenePoint(p, face.floorId, q, id)) }]
            : [];
        });
        return used.length ? [{ id: field.id, geometry: panelGeometry(used, el) }] : [];
      }),
      marks,
      surfaces,
      bottom,
      customCeilings,
      devices,
      lines,
      missing: all.length - devices.length,
      height,
      center: [-x - dx / 2, (bottom - h) / 2, -y - dy / 2] as XYZ,
      radius: Math.hypot(dx, dy, h + bottom) / 2,
    };
  }, [
    p,
    id,
    list,
    byCode,
    profile,
    building,
    report,
    flags.building,
    flags.covering,
    flags.ifc,
    ifc,
    place,
  ]);
  const centerY = model?.center[1] ?? 0;
  /** Řez cizího modelu: od hrubé podlahy po strop podlaží; celá stavba se neřeže. */
  const planes = useMemo(() => {
    if (flags.building) return [];
    const floor = p.floors[id]!;
    const low = -(floor.conduitLayers?.floor.thicknessMm ?? 0) - 1;
    return [
      new Plane(new Vector3(0, 1, 0), -(low + centerY)),
      new Plane(new Vector3(0, -1, 0), floor.clearHeightMm - 1 + centerY),
    ];
  }, [flags.building, p.floors, id, centerY]);
  const wallId = opening?.wallId ?? marked?.id;
  const hiddenDevice = !flags.devices && selected && model?.devices.find((d) => d.id === selected);
  const hiddenRoof =
    !flags.covering && target && model?.covering.some((f) => f.roofId === target) ? target : null;
  const candidate = hiddenDevice
    ? hiddenDevice.id
    : wallId && hidden.includes(wallId)
      ? wallId
      : hiddenRoof;
  useLayoutEffect(() => {
    if (peek !== candidate) reveal(null);
  }, [peek, candidate]);
  if (!model) return <p>{t('model3.empty')}</p>;
  const { radius: r } = model;
  const active = model.devices.find((d) => d.id === selected);
  const visibleDevices = flags.devices ? model.devices : model.devices.filter((d) => d.id === peek);
  const isHidden = (wall: Id) => hidden.includes(wall) && peek !== wall;

  return (
    <>
      {Object.values(p.openings)
        .filter((o) => o.kind === 'liftSlide' && o.sillMm > 0 && p.walls[o.wallId]?.floorId === id)
        .map((o) => (
          <PortalHeight key={o.id} opening={o} />
        ))}
      <button
        className="model-layers-toggle"
        aria-expanded={layers}
        onClick={() => setLayers(!layers)}
      >
        {t('model3.layers')} {layers ? '▴' : '▾'}
      </button>
      <div className="model-tools" data-layers={layers}>
        {(Object.keys(flags) as (keyof typeof flags)[])
          .filter((k) => k !== 'bars' || model.bars.length + model.omitted > 0)
          .filter((k) => k !== 'ifc' || ifc)
          .map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={flags[k]}
                onChange={() => toggle({ ...flags, [k]: !flags[k] })}
              />
              {k in colors && (
                <i aria-hidden style={{ background: colors[k as keyof typeof colors] }} />
              )}
              {t('model3.' + k)}
            </label>
          ))}
        {opening && (
          <>
            <button
              data-testid="focus-opening"
              onClick={() => {
                hide(hidden.filter((w) => w !== opening.wallId));
                setSide(1);
                reveal(null);
                setReset(reset + 1);
              }}
            >
              {t('model3.opening', { w: opening.widthMm, h: opening.z1 - opening.z0 })}
            </button>
            <button
              data-testid="reverse-opening"
              onClick={() => {
                hide(hidden.filter((w) => w !== opening.wallId));
                setSide(side === -1 ? 1 : -1);
              }}
            >
              {t('model3.reverse')}
            </button>
          </>
        )}
        <button disabled={!hidden.length} onClick={() => hide([])}>
          {t('model3.restore', { n: hidden.length })}
        </button>
        <button
          onClick={() => {
            reveal(null);
            pose.current = null;
            setReset(reset + 1);
            setSide(0);
            hide([]);
            pick(null);
            toggle({
              roof: false,
              infill: true,
              covering: false,
              ghost: true,
              devices: true,
              wires: true,
              routes: true,
              sleeves: true,
              bars: false,
              bands: false,
              building: false,
              ifc: true,
            });
            hideIfc([]);
          }}
        >
          {t('model3.reset')}
        </button>
      </div>
      {flags.infill && model.infills.length > 0 && (
        <small className="infill-note">{t('model3.schematic')}</small>
      )}
      {opening && (
        <OpeningDimensions
          key={opening.id}
          view={opening}
          o={p.openings[opening.id]!}
          names={opening.deviceIds.map(nameOf)}
        />
      )}
      {candidate && (
        <div className="model-reveal" role="status">
          <span>
            {t(peek === candidate ? 'model3.visibleSelection' : 'model3.hiddenSelection', {
              name: hiddenDevice
                ? hiddenDevice.name
                : hiddenRoof
                  ? t('model3.covering')
                  : opening
                    ? t('model3.selectedOpening')
                    : t('model3.selectedWall'),
            })}
          </span>
          <button
            data-testid="model3-reveal"
            aria-pressed={peek === candidate}
            onClick={() => reveal(peek === candidate ? null : candidate)}
          >
            {t(peek === candidate ? 'model3.hideAgain' : 'model3.reveal')}
          </button>
        </div>
      )}
      {flags.ifc && ifc && <IfcTypes mesh={ifc} hidden={ifcHidden} onChange={hideIfc} />}
      {p.ifcModel && !ifc && <small>{t('model3.ifcMissing')}</small>}
      {flags.roof && model.customCeilings.length > 0 && (
        <small>
          Vlastní skladba stropu ·{' '}
          {model.customCeilings.map((z) => z.name + ' ' + z.ceiling + ' mm').join(' · ')}
        </small>
      )}
      {flags.bars && (
        <small data-testid="model3-bars">
          {t('model3.barInfo', {
            n: model.bars.length,
            hits: model.bars.filter((b) => b.conflict).length,
            skip: model.omitted,
          })}
        </small>
      )}
      {flags.bands && <BandLegend project={p} profile={profile} />}
      {marked && (
        <p data-testid="model3-wall">
          {t('model3.wall', { type: t(`wallType.${marked.type}`), mm: marked.thicknessMm })}
        </p>
      )}
      <div className="model-viewport">
        <Canvas
          frameloop="demand"
          dpr={[1, 1.5]}
          camera={{ position: [r * 1.12, r * 1.95, r * 1.72], fov: 44, near: 1, far: r * 15 }}
          gl={{ antialias: true }}
          onCreated={({ gl }) => {
            gl.localClippingEnabled = true;
          }}
        >
          <Fit
            key={reset}
            radius={r}
            opening={side ? opening : null}
            side={side}
            center={model.center}
            el={p.floors[id]!.elevationMm}
            pose={pose}
            floor={p.floors[id]!}
          />
          <hemisphereLight args={['#ffffff', '#c2ceda', 1.8]} />
          <directionalLight position={[4, 9, 5]} intensity={1.9} />
          <group position={model.center}>
            {flags.infill && (
              <OpeningModels
                views={model.infills.filter((v) => !isHidden(v.wallId))}
                el={p.floors[id]!.elevationMm}
                ghost={flags.ghost}
                onPick={(focus) => {
                  const view = model.infills.find((v) => v.id === focus);
                  if (view?.floorId !== id) return;
                  pick(null);
                  setSide(1);
                  hide([]);
                  toggle({ ...flags, ghost: false });
                  useNavStore.setState({ model3: { floorId: id, focus } });
                }}
              />
            )}
            {opening && !!side && !isHidden(opening.wallId) && (
              <mesh
                position={[
                  opening.center.x,
                  (opening.z0 + opening.z1) / 2 - p.floors[id]!.elevationMm,
                  opening.center.y,
                ]}
                rotation-y={Math.atan2(opening.normal.x, opening.normal.y)}
              >
                <boxGeometry
                  args={[
                    opening.widthMm,
                    opening.z1 - opening.z0,
                    p.walls[opening.wallId]!.thicknessMm + 6,
                  ]}
                />
                <meshBasicMaterial transparent opacity={0.07} color="#00ad97" depthWrite={false} />
                <Edges color="#008773" />
              </mesh>
            )}
            {flags.ifc && ifc && place && (
              <IfcModelMesh
                mesh={ifc}
                place={place}
                floorMm={p.floors[id]!.elevationMm}
                ghost={flags.ghost}
                hidden={ifcHidden}
                planes={planes}
              />
            )}
            {model.surfaces.map((shape, i) => (
              <mesh key={'floor' + i} rotation-x={-Math.PI / 2} position-y={-2}>
                <shapeGeometry args={[shape]} />
                <meshStandardMaterial color={SOLID_COLORS.floorLayer} side={DoubleSide} />
              </mesh>
            ))}
            {flags.bars && model.bars.length > 0 && (
              <VerticalBars
                key={model.bars.length}
                bars={model.bars}
                ghost={flags.ghost}
                elevation={p.floors[id]!.elevationMm}
              />
            )}
            {model.solids.map((s) => {
              const flat = s.kind === 'ceilingLayer' || s.kind === 'slab';
              const wall =
                !flat &&
                !['floorLayer', 'baseSlab', 'baseLayer', 'footing', 'formBlock', 'stair'].includes(
                  s.kind,
                );
              if ((flat && !flags.roof) || (wall && isHidden(s.wallId))) return null;
              const clear = !wall || flags.ghost;
              return (
                <mesh
                  key={s.id}
                  rotation-x={-Math.PI / 2}
                  position-y={s.low}
                  onClick={(e) => {
                    if (!wall) return;
                    if (flags.ghost && e.intersections.some((hit) => hit.object.name === 'device'))
                      return;
                    e.stopPropagation();
                    if (e.delta < 4) {
                      if (peek === s.wallId) reveal(null);
                      else hide([...hidden, s.wallId]);
                    }
                  }}
                >
                  <extrudeGeometry args={[s.shape, { depth: s.depth, bevelEnabled: false }]} />
                  <meshStandardMaterial
                    color={
                      wall && s.wallId === marked?.id
                        ? '#f0a53a'
                        : s.look
                          ? LOOK_COLORS[s.look]
                          : SOLID_COLORS[s.kind]
                    }
                    side={DoubleSide}
                    transparent={clear}
                    depthWrite={!clear}
                    opacity={!clear ? 1 : wall ? (s.kind === 'wall' ? 0.32 : 0.5) : 0.44}
                  />
                  {(wall ||
                    s.kind === 'footing' ||
                    s.kind === 'formBlock' ||
                    s.kind === 'stair') && <Edges color="#607992" transparent opacity={0.55} />}
                </mesh>
              );
            })}
            {model.covering
              .filter((f) => flags.covering || f.roofId === peek)
              .map((f) => (
                <mesh key={f.id} geometry={f.geometry} raycast={() => {}}>
                  <meshStandardMaterial
                    color={f.look ? LOOK_COLORS[f.look] : ROOF_COLOR}
                    side={DoubleSide}
                    transparent={flags.ghost}
                    depthWrite={!flags.ghost}
                    opacity={flags.ghost ? 0.6 : 1}
                  />
                  <Edges color="#6d4633" />
                </mesh>
              ))}
            {flags.covering &&
              model.pv.map((f) => (
                <mesh key={f.id} geometry={f.geometry} raycast={() => {}}>
                  <meshStandardMaterial color={PV_COLOR} side={DoubleSide} />
                  <Edges color="#c3d3e6" threshold={1} />
                </mesh>
              ))}
            {model.marks.map((x) => (
              <mesh
                key={x.key}
                position={[
                  x.x,
                  (x.zMm ?? 0) + p.floors[x.floorId]!.elevationMm - p.floors[id]!.elevationMm,
                  x.y,
                ]}
                raycast={() => {}}
              >
                <sphereGeometry args={[90, 16, 12]} />
                <meshBasicMaterial color="#c01818" transparent opacity={0.75} depthTest={false} />
              </mesh>
            ))}
            {model.walls.map((w) => (
              <group key={w.key} position={[w.a.x, 0, w.a.y]} rotation-y={w.angle}>
                {flags.bands &&
                  !isHidden(w.key) &&
                  w.blocks.map((b, i) => (
                    <group key={i} position={[b.x, b.y, 0]}>
                      {w.bands.map((band, j) => {
                        const left = Math.max(band.left - b.x, -b.w / 2),
                          right = Math.min(band.right - b.x, b.w / 2);
                        const bottom = Math.max(band.bottom - b.y, -b.h / 2),
                          top = Math.min(band.top - b.y, b.h / 2);
                        if (right <= left || top <= bottom) return null;
                        return [-1, 1].map((side) => (
                          <mesh
                            key={j + '-' + side}
                            position={[
                              (left + right) / 2,
                              (top + bottom) / 2,
                              side * (w.thicknessMm / 2 + 0.5),
                            ]}
                            rotation-y={side < 0 ? Math.PI : 0}
                            raycast={() => {}}
                          >
                            <planeGeometry args={[right - left, top - bottom]} />
                            <meshBasicMaterial
                              color={band.color}
                              transparent
                              opacity={flags.ghost ? 0.35 : 0.55}
                              depthWrite={false}
                            />
                          </mesh>
                        ));
                      })}
                    </group>
                  ))}
                {flags.wires &&
                  w.planned.map((points, i) => (
                    <Line
                      key={i}
                      points={points}
                      color={colors.wires}
                      lineWidth={3}
                      dashed
                      dashSize={80}
                      gapSize={55}
                    />
                  ))}
              </group>
            ))}
            {model.lines.map(
              ({ points, kind }, i) =>
                flags[kind] && (
                  <Line
                    key={i}
                    points={points}
                    color={colors[kind]}
                    lineWidth={kind === 'sleeves' ? 10 : kind === 'routes' ? 6 : 3}
                    depthWrite={kind !== 'sleeves'}
                    renderOrder={kind === 'sleeves' ? 0 : kind === 'routes' ? 1 : 2}
                  />
                ),
            )}
            {visibleDevices.map((d) =>
              d.cabinet && d.panel ? (
                <group
                  key={d.id}
                  position={d.pos}
                  rotation-y={d.angle}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (e.delta < 4) pick(d.id);
                  }}
                >
                  <group
                    position-z={
                      d.panel.enclosure.mounting === 'surface'
                        ? d.cabinet.d / 2
                        : 6 - d.cabinet.d / 2
                    }
                  >
                    <mesh name="device">
                      <boxGeometry args={[d.cabinet.w, d.cabinet.h, d.cabinet.d]} />
                      <meshStandardMaterial color="#43586b" />
                      <Edges color="#132940" />
                    </mesh>
                    <mesh name="device" position-z={d.cabinet.d / 2 + 3}>
                      <boxGeometry args={[d.cabinet.w * 0.93, d.cabinet.h * 0.94, 6]} />
                      <meshStandardMaterial color={selected === d.id ? '#ffd27d' : '#f2f6fa'} />
                      <Edges color="#27435a" />
                    </mesh>
                    <mesh name="device" position={[d.cabinet.w * 0.36, 0, d.cabinet.d / 2 + 9]}>
                      <boxGeometry args={[d.cabinet.w * 0.045, d.cabinet.h * 0.19, 7]} />
                      <meshBasicMaterial color="#24465a" />
                    </mesh>
                  </group>
                  <Pin
                    position={d.pos}
                    center={model.center}
                    offset={d.cabinet.h / 2}
                    pins={pins}
                    id={d.id}
                  />
                </group>
              ) : (
                <mesh
                  key={d.id}
                  name="device"
                  position={d.pos}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (e.delta < 4) pick(d.id);
                  }}
                >
                  <sphereGeometry args={[selected === d.id ? 95 : 64, 16, 12]} />
                  <meshBasicMaterial color={selected === d.id ? '#b1006c' : colors.devices} />
                </mesh>
              ),
            )}
          </group>
        </Canvas>
        {visibleDevices.map(
          (d) =>
            d.panel && (
              <button
                key={d.id}
                ref={(node) => {
                  if (node) pins.set(d.id, node);
                  else pins.delete(d.id);
                }}
                className="cabinet-pin"
                data-testid="cabinet-pin"
                onClick={() => pick(d.id)}
              >
                {d.panel.label || t('model3.panel')}
                {d.unknownHeight ? ' · ?' : ''}
              </button>
            ),
        )}
      </div>
      {active && (flags.devices || peek === active.id) && (
        <div className="model-detail">
          <div>
            <strong>{active.name}</strong>{' '}
            {!active.unknownHeight && <> · {Math.round(active.pos[1])} mm</>}{' '}
            <button
              data-testid="model3-to-plan"
              onClick={() => {
                const s = useProjectStore.getState();
                s.setFloor(id);
                s.select({ kind: 'device', id: active.id });
                onLeave();
              }}
            >
              {t('model3.toPlan')}
            </button>{' '}
            <button onClick={() => pick(null)}>{t('model3.dismiss')}</button>
          </div>
          {active.cabinet && (
            <>
              <span>
                {active.cabinet.dimensionsFromModel ? t('model3.size') : t('model3.estimate')} ·{' '}
                {[active.cabinet.w, active.cabinet.h, active.cabinet.d].join(' × ')} mm
              </span>
              {active.unknownHeight && <strong>{t('model3.unset')}</strong>}
              {p.devices[active.id]?.placement.kind !== 'assembly' &&
                p.devices[active.id]?.mounting !== 'floor' && (
                  <PanelHeight
                    key={active.id + ':' + active.pos[1]}
                    id={active.id}
                    value={active.unknownHeight ? null : active.pos[1]}
                  />
                )}
            </>
          )}
          {p.devices[active.id]?.mounting === 'wall' && (
            <label>
              {t('entry.title')} <CableEntry device={p.devices[active.id]!} />
            </label>
          )}
          {list
            .filter(
              (c) =>
                (c.kind === 'power' || c.kind === 'bus' || c.kind === 'signal') &&
                (c.deviceId === active.id || c.toDeviceId === active.id),
            )
            .map((c) => (
              <label key={`${c.deviceId}-${c.kind}`} data-testid="model-cable">
                {t('entry.cableTo', { from: nameOf(c.deviceId), to: nameOf(c.toDeviceId) })}{' '}
                <CableEntrySelect deviceId={c.deviceId} kind={c.kind} />
              </label>
            ))}
          {list.some(
            (c) =>
              (c.deviceId === active.id || c.toDeviceId === active.id) && c.status === 'frozen',
          ) && <small>{t('entry.locked')}</small>}
          {list.some(
            (c) =>
              (c.deviceId === active.id || c.toDeviceId === active.id) && c.status === 'noRoute',
          ) && <small>{t('entry.missing')}</small>}
          {list.some(
            (c) =>
              (c.deviceId === active.id || c.toDeviceId === active.id) &&
              c.status === 'free' &&
              p.devices[c.deviceId]?.cableEntry &&
              p.devices[c.toDeviceId]?.cableEntry &&
              p.devices[c.deviceId]?.cableEntry !== p.devices[c.toDeviceId]?.cableEntry,
          ) && <small>{t('entry.conflict')}</small>}
        </div>
      )}
      <p>
        {t('model3.help')} {t('model3.plan')}{' '}
        {model.missing > 0 && t('model3.missing', { n: model.missing })}
      </p>
    </>
  );
}

function PanelHeight({ id, value }: { id: Id; value: number | null }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(new FormData(e.currentTarget).get('height'));
        if (Number.isFinite(n) && n >= 0) dispatch(updateDevice({ id, heightMm: n }));
      }}
    >
      <FormNumber name="height" label={t('model3.center')} required min={0} defaultValue={value} />
      <button type="submit">{t('model3.apply')}</button>
    </form>
  );
}

function Pin({
  position,
  center,
  offset,
  pins,
  id,
}: {
  position: XYZ;
  center: XYZ;
  offset: number;
  pins: Map<Id, HTMLButtonElement>;
  id: Id;
}) {
  const point = useMemo(() => new Vector3(), []);
  useFrame(({ camera, size }) => {
    const el = pins.get(id);
    if (!el) return;
    point
      .set(position[0] + center[0], position[1] + offset + center[1], position[2] + center[2])
      .project(camera);
    el.style.visibility = Math.abs(point.z) <= 1 ? 'visible' : 'hidden';
    el.style.transform =
      'translate(' +
      ((1 + point.x) * size.width) / 2 +
      'px,' +
      ((1 - point.y) * size.height) / 2 +
      'px) translate(-50%,calc(-100% - 6px))';
  });
  return null;
}
