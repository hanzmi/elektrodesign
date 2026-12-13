import { CableEntry } from './CableEntry';
import { useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Canvas, useThree } from '@react-three/fiber';
import { Line, OrbitControls, Edges } from '@react-three/drei';
import { Shape, DoubleSide } from 'three';
import type { Id, PathPoint, Opening } from '@ed/core';
import {
  floorWalls,
  detectRooms,
  resolveDevice,
  wallElevation,
  elevationWiring,
} from '@ed/geometry';
import { useProjectStore } from '../store';
import { useCatalog } from '../catalog';
import { useCables } from './routing';
import './building3d.css';

type XYZ = [number, number, number];
const xyz = (p: PathPoint): XYZ => [p.x, p.zMm, p.y];
const colors = { devices: '#0061b0', wires: '#df490b', routes: '#00857b' };
function Fit({ radius }: { radius: number }) {
  const { width, height } = useThree((s) => s.size);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const distance = radius * 2.85 * Math.max(1, height / Math.max(1, width));
    camera.position.set(1.12, 1.95, 1.72).setLength(distance);
    camera.lookAt(0, 0, 0);
    invalidate();
  }, [camera, invalidate, radius, width, height]);
  return (
    <OrbitControls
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
function blocks(length: number, h: number, openings: Opening[]) {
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
    let low = 0;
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
function supported() {
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
}
export default function Model({ initial }: { initial: Id }) {
  const { t } = useTranslation();
  const [ok] = useState(supported);
  const p = useProjectStore((s) => s.project);
  const [id, choose] = useState(initial);
  return (
    <>
      <div className="model-floor">
        <select
          aria-label={t('model3.floor')}
          value={id}
          onChange={(e) => choose(e.target.value as Id)}
        >
          {p.floorOrder.map((i) => (
            <option key={i} value={i}>
              {p.floors[i]?.name}
            </option>
          ))}
        </select>
      </div>
      {ok ? <Floor key={id} id={id} /> : <p role="alert">{t('model3.error')}</p>}
    </>
  );
}
function Floor({ id }: { id: Id }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { list } = useCables();
  const { byCode } = useCatalog();
  const [hidden, hide] = useState<Id[]>([]);
  const [reset, setReset] = useState(0);
  const [selected, pick] = useState<Id | null>(null);
  const [flags, toggle] = useState({
    roof: false,
    ghost: true,
    devices: true,
    wires: true,
    routes: true,
  });
  const model = useMemo(() => {
    const height = p.floors[id]!.clearHeightMm;
    const axes = floorWalls(p, id);
    const slabs = detectRooms(axes).outlines.map((poly) => {
      const shape = new Shape();
      poly.forEach(({ x, y }, i) => (i ? shape.lineTo(x, -y) : shape.moveTo(x, -y)));
      shape.closePath();
      return shape;
    });
    const walls = axes.map(({ id: key, a, b, thicknessMm }) => {
      const w = p.walls[key]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const openings = Object.values(p.openings).filter((o) => o.wallId === key);
      const planned = (['right', 'left'] as const).flatMap((side) => {
        const view = wallElevation(p, w, side);
        return elevationWiring(p, w, side, view, list)
          .lines.filter((l) => l.planned)
          .map((l) => {
            const x = side === 'right' ? l.x : length - l.x,
              z = (side === 'right' ? 1 : -1) * (thicknessMm / 2 - (l.depthMm ?? 20));
            return [
              [x, l.z, z],
              [x, l.z2, z],
            ] as XYZ[];
          });
      });
      return {
        a,
        key,
        thicknessMm,
        planned,
        angle: -Math.atan2(b.y - a.y, b.x - a.x),
        blocks: blocks(length, w.heightMm, openings),
      };
    });
    const all = Object.values(p.devices).filter((d) => d.floorId === id);
    const devices = all.flatMap((d) => {
      const v = resolveDevice(p, d);
      if (!v) return [];
      const z =
        v.heightMm ?? (d.mounting === 'ceiling' ? height : d.mounting === 'floor' ? 0 : null);
      if (z === null) return [];
      return [
        {
          id: d.id,
          name: [d.label, byCode.get(d.catalogCode)?.name ?? d.catalogCode]
            .filter(Boolean)
            .join(' · '),
          pos: [v.pose.x, z, v.pose.y] as XYZ,
        },
      ];
    });
    const lines: { points: XYZ[]; kind: 'wires' | 'routes' }[] = [];
    function segment(a: PathPoint, b: PathPoint, kind: 'wires' | 'routes') {
      if (a.floorId === id && b.floorId === id && (a.x !== b.x || a.y !== b.y || a.zMm !== b.zMm))
        lines.push({ points: [xyz(a), xyz(b)], kind });
    }
    for (const edge of Object.values(p.routeEdges)) {
      const a = p.routeNodes[edge.a],
        b = p.routeNodes[edge.b];
      if (a && b) segment(a, b, 'routes');
    }
    for (const c of list)
      if (c.status !== 'noRoute')
        c.points.slice(1).forEach((b, i) => segment(c.points[i]!, b, 'wires'));
    const points = [
      ...axes.flatMap((w) => [w.a, w.b]),
      ...devices.map((d) => ({ x: d.pos[0], y: d.pos[2] })),
      ...lines.flatMap((l) => l.points.map((v) => ({ x: v[0], y: v[2] }))),
    ];
    if (!points.length) return null;
    const xs = points.map((a) => a.x),
      ys = points.map((a) => a.y);
    const x = Math.min(...xs),
      y = Math.min(...ys),
      dx = Math.max(...xs) - x,
      dy = Math.max(...ys) - y;
    const h = Math.max(height, ...axes.map((w) => p.walls[w.id]!.heightMm));
    return {
      walls,
      slabs,
      devices,
      lines,
      missing: all.length - devices.length,
      height,
      center: [-x - dx / 2, -h / 2, -y - dy / 2] as XYZ,
      radius: Math.hypot(dx, dy, h) / 2,
    };
  }, [p, id, list, byCode]);
  if (!model) return <p>{t('model3.empty')}</p>;
  const { radius: r } = model;
  const active = model.devices.find((d) => d.id === selected);
  return (
    <>
      <div className="model-tools">
        {(Object.keys(flags) as (keyof typeof flags)[]).map((k) => (
          <label
            key={k}
            style={{ color: k in colors ? colors[k as keyof typeof colors] : undefined }}
          >
            <input
              type="checkbox"
              checked={flags[k]}
              onChange={() => toggle({ ...flags, [k]: !flags[k] })}
            />
            {t('model3.' + k)}
          </label>
        ))}
        <button disabled={!hidden.length} onClick={() => hide([])}>
          {t('model3.restore', { n: hidden.length })}
        </button>
        <button
          onClick={() => {
            setReset(reset + 1);
            hide([]);
            pick(null);
            toggle({ roof: false, ghost: true, devices: true, wires: true, routes: true });
          }}
        >
          {t('model3.reset')}
        </button>
      </div>
      <div className="model-viewport">
        <Canvas
          frameloop="demand"
          dpr={[1, 1.5]}
          camera={{ position: [r * 1.12, r * 1.95, r * 1.72], fov: 44, near: 1, far: r * 15 }}
          gl={{ antialias: true }}
        >
          <Fit key={reset} radius={r} />
          <hemisphereLight args={['#ffffff', '#c2ceda', 1.8]} />
          <directionalLight position={[4, 9, 5]} intensity={1.9} />
          <group position={model.center}>
            {model.slabs.map((s, i) => (
              <group key={i}>
                <mesh rotation-x={-Math.PI / 2} position-y={-2}>
                  <shapeGeometry args={[s]} />
                  <meshStandardMaterial color="#e5d7c1" side={DoubleSide} />
                </mesh>
                {flags.roof && (
                  <mesh rotation-x={-Math.PI / 2} position-y={model.height + 2}>
                    <shapeGeometry args={[s]} />
                    <meshStandardMaterial color="#edf1f5" side={DoubleSide} />
                  </mesh>
                )}
              </group>
            ))}
            {model.walls.map((w) => (
              <group key={w.key} position={[w.a.x, 0, w.a.y]} rotation-y={w.angle}>
                {!hidden.includes(w.key) &&
                  w.blocks.map((b, i) => (
                    <mesh
                      key={i}
                      position={[b.x, b.y, 0]}
                      onClick={(e) => {
                        if (
                          flags.ghost &&
                          e.intersections.some((hit) => hit.object.name === 'device')
                        )
                          return;
                        e.stopPropagation();
                        if (e.delta < 4) hide([...hidden, w.key]);
                      }}
                    >
                      <boxGeometry args={[b.w, b.h, w.thicknessMm]} />
                      <meshStandardMaterial
                        color="#b4c6d4"
                        transparent={flags.ghost}
                        depthWrite={!flags.ghost}
                        opacity={flags.ghost ? 0.32 : 1}
                      />
                      <Edges color="#607992" transparent opacity={0.55} />
                    </mesh>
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
                    lineWidth={kind === 'routes' ? 6 : 3}
                    renderOrder={kind === 'routes' ? 1 : 2}
                  />
                ),
            )}
            {flags.devices &&
              model.devices.map((d) => (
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
              ))}
          </group>
        </Canvas>
        {active && flags.devices && (
          <div className="model-detail">
            {active.name} · {Math.round(active.pos[1])} mm
            {p.devices[active.id]?.mounting === 'wall' && (
              <label>
                {t('entry.title')} <CableEntry device={p.devices[active.id]!} />
              </label>
            )}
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
      </div>
      <p>
        {t('model3.help')} {t('model3.plan')}{' '}
        {model.missing > 0 && t('model3.missing', { n: model.missing })}
      </p>
    </>
  );
}
