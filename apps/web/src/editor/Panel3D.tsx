import type { Id } from '@ed/core';
import {
  INCOMING_KEY,
  type PanelScene3d,
  type PanelWiring,
  type Scene3dDevice,
  panelScene,
  sectionX,
  terminalLabels,
} from '@ed/electrical';
// písmo popisků z balíčku (žádné stahování z CDN, česká diakritika)
import fontUrl from '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?url';
import { Edges, Line, OrbitControls, Text } from '@react-three/drei';
import { Canvas, type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as THREE from 'three';
import { exportPanelGlb } from '../export/panel-glb';
import { useProjectStore } from '../store';
import {
  COMB_COLOR,
  DEFAULT_DEVICE_COLOR,
  KIND_COLOR,
  terminalColor,
  wireColor,
} from './panel-colors';

const SELECTED = '#2563eb';
const NO_RAYCAST = () => null;

/**
 * 3D pohled rozvaděče (M7c): skříň, DIN lišty a přístroje podle čelního pohledu, dvířka a svislý
 * řez. Jen k prohlížení a výběru (Q45); výběr je společný s čelním pohledem, schématem
 * a tabulkou. Rozměry přístrojů jsou orientační (Q44). Načítá se líně (three.js je velký).
 */
export function Panel3D(props: {
  panelId: Id;
  selected: Id | null;
  onSelect: (id: Id | null) => void;
  /** Zapojení z čelního pohledu (vodiče, propojky, svorky). */
  wiring: PanelWiring | null;
}) {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const [showWires, setShowWires] = useState(true);
  const scene = useMemo(
    () => panelScene(project, props.panelId, showWires ? props.wiring : null),
    [project, props.panelId, props.wiring, showWires],
  );
  const [doorOpen, setDoorOpen] = useState(true);
  const [cut, setCut] = useState(0);
  const [resetKey, setResetKey] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [ready, setReady] = useState(false);
  const [hits, setHits] = useState('{}');
  /** Přípojnice vybraná klikem: zvýrazní vše, co je na ni připojené. Výběr přístroje ji zruší. */
  const [shownBar, setShownBar] = useState<string | null>(null);
  const bars = useMemo(() => terminalLabels(scene.terminals).filter((l) => l.bar), [scene]);
  const bar = props.selected === null && bars.some((b) => b.key === shownBar) ? shownBar : null;
  const pick = (id: Id | null) => {
    setShownBar(null);
    props.onSelect(id);
  };
  const pickBar = (key: string) => {
    props.onSelect(null);
    setShownBar(bar === key ? null : key);
  };

  return (
    <div className="panel-3d">
      <div className="row panel-3d-actions">
        <label className="check">
          <input
            type="checkbox"
            data-testid="panel3d-door"
            checked={doorOpen}
            onChange={(e) => setDoorOpen(e.target.checked)}
          />
          {t('panel3d.doorOpen')}
        </label>
        <label className="check">
          <input
            type="checkbox"
            data-testid="panel3d-wires"
            checked={showWires}
            onChange={(e) => setShowWires(e.target.checked)}
          />
          {t('panel3d.showWires')}
        </label>
        <label className="panel-3d-cut">
          {t('panel3d.section')}
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(cut * 100)}
            data-testid="panel3d-section"
            aria-valuetext={cut === 0 ? t('panel3d.sectionOff') : `${Math.round(cut * 100)} %`}
            onChange={(e) => setCut(Number(e.target.value) / 100)}
          />
        </label>
        <button data-testid="panel3d-reset" onClick={() => setResetKey((k) => k + 1)}>
          {t('panel3d.resetView')}
        </button>
        <button
          data-testid="panel3d-export-glb"
          disabled={exporting}
          onClick={() => {
            setExporting(true);
            const label = project.panels[props.panelId]?.label ?? '';
            void exportPanelGlb(
              project,
              props.panelId,
              showWires ? props.wiring : null,
              t('panel3d.fileName', { label }),
            ).finally(() => setExporting(false));
          }}
        >
          {t('panel3d.exportGlb')}
        </button>
      </div>
      <div className="panel-3d-body">
        <div
          className="panel-3d-canvas"
          data-testid="panel3d-canvas"
          data-ready={ready ? 'true' : 'false'}
          data-devices={scene.devices.length}
          data-wires={scene.wires.length}
          data-terminals={scene.terminals.length}
          data-busbars={scene.busbars.length}
          data-cores={[...new Set(scene.wires.map((w) => w.core || '?'))].sort().join(',')}
          data-door={doorOpen ? 'open' : 'closed'}
          data-section={cut.toFixed(2)}
          data-hit={hits}
          data-highlighted={scene.wires.filter((w) => isActive(w, props.selected, bar)).length}
          role="img"
          aria-label={t('panel3d.canvasLabel', { count: scene.devices.length })}
        >
          <Canvas
            camera={{ fov: 35, near: 10, far: 20000, position: [0, 0, 1] }}
            gl={{ localClippingEnabled: true, preserveDrawingBuffer: true }}
            onPointerMissed={() => pick(null)}
            onCreated={() => setReady(true)}
          >
            <SceneContent
              scene={scene}
              selected={props.selected}
              onSelect={pick}
              bar={bar}
              onBar={pickBar}
              doorOpen={doorOpen}
              cut={cut}
              resetKey={resetKey}
              onHits={setHits}
            />
          </Canvas>
        </div>
        <ul className="panel-3d-list" aria-label={t('panel3d.listLabel')}>
          {scene.devices.map((d) => (
            <li key={d.id}>
              <button
                data-testid="panel3d-device"
                data-label={d.label}
                aria-pressed={props.selected === d.id}
                className={props.selected === d.id ? 'active' : ''}
                onClick={() => pick(d.id)}
              >
                {d.label || '?'} · {t(`panelDevice.kind.${d.kind}`)}
              </button>
            </li>
          ))}
          {bars.map((b) => (
            <li key={b.key}>
              <button
                data-testid="panel3d-bar"
                data-label={b.text}
                aria-pressed={bar === b.key}
                className={bar === b.key ? 'active' : ''}
                onClick={() => pickBar(b.key)}
              >
                {t('panel3d.bar', { label: b.text })}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className="hint">{t('panel3d.hint')}</p>
    </div>
  );
}

/** Patří vodič k vybranému přístroji nebo přípojnici? */
const isActive = (w: PanelScene3d['wires'][number], selected: Id | null, bar: string | null) =>
  selected !== null ? w.deviceIds.includes(selected) : bar !== null && w.bars.includes(bar);

function SceneContent(props: {
  scene: PanelScene3d;
  selected: Id | null;
  onSelect: (id: Id | null) => void;
  /** Klíč vybrané přípojnice. */
  bar: string | null;
  onBar: (key: string) => void;
  doorOpen: boolean;
  cut: number;
  resetKey: number;
  onHits: (json: string) => void;
}) {
  const { scene: sc } = props;
  const { t } = useTranslation();
  const labels = useMemo(() => terminalLabels(sc.terminals), [sc.terminals]);
  const barKeys = new Set(labels.filter((l) => l.bar).map((l) => l.key));
  const { w, h, d } = sc.enclosure;
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const group = useRef<THREE.Group>(null);
  const lastHits = useRef('');

  // řezná rovina ve světových souřadnicích (skupina je posunutá o -w/2)
  const cutWorld = sectionX(sc, props.cut) - w / 2;
  const planes = useMemo(
    () => (props.cut > 0 ? [new THREE.Plane(new THREE.Vector3(1, 0, 0), -cutWorld)] : []),
    [props.cut, cutWorld],
  );

  // výchozí pohled: zepředu mírně zprava shora, celá skříň v záběru
  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    const half = Math.tan(((35 / 2) * Math.PI) / 180);
    const dist = (Math.max(h, w / aspect, d) / 2 / half) * 1.5 + d;
    camera.position.set(dist * 0.35, dist * 0.2, dist);
    camera.lookAt(0, 0, 0);
    controls.current?.target.set(0, 0, 0);
    controls.current?.update();
  }, [camera, w, h, d, size.width, size.height, props.resetKey]);

  // promítnuté středy čel přístrojů (pro e2e a hit-testing zvenku); mění se jen při pohybu
  useFrame(() => {
    const out: Record<string, [number, number]> = {};
    const v = new THREE.Vector3();
    for (const dev of sc.devices) {
      v.set(dev.x + dev.w / 2 - w / 2, dev.y + dev.h / 2 - h / 2, dev.z + dev.d - d / 2);
      v.project(camera);
      out[dev.id] = [
        Math.round(((v.x + 1) / 2) * size.width),
        Math.round(((1 - v.y) / 2) * size.height),
      ];
    }
    const json = JSON.stringify(out);
    if (json !== lastHits.current) {
      lastHits.current = json;
      props.onHits(json);
    }
  });

  const wall = sc.enclosure.wall;
  return (
    <>
      <ambientLight intensity={1.6} />
      <directionalLight position={[w, h * 2, d * 4]} intensity={1.6} />
      <OrbitControls ref={controls} makeDefault enableDamping={false} />
      <group ref={group} position={[-w / 2, -h / 2, -d / 2]}>
        {/* skříň: zadní stěna a čtyři boky */}
        <Box x={0} y={0} z={0} w={w} h={h} d={wall} color="#e5e7eb" planes={planes} />
        <Box x={0} y={0} z={0} w={wall} h={h} d={d} color="#d1d5db" planes={planes} />
        <Box x={w - wall} y={0} z={0} w={wall} h={h} d={d} color="#d1d5db" planes={planes} />
        <Box x={0} y={0} z={0} w={w} h={wall} d={d} color="#d1d5db" planes={planes} />
        <Box x={0} y={h - wall} z={0} w={w} h={wall} d={d} color="#d1d5db" planes={planes} />
        {sc.rails.map((r) => (
          <Box
            key={r.row}
            x={r.x}
            y={r.y - r.height / 2}
            z={r.z}
            w={r.length}
            h={r.height}
            d={r.depth}
            color="#9ca3af"
            planes={planes}
          />
        ))}
        {sc.devices.map((dev) => (
          <Device
            key={dev.id}
            dev={dev}
            selected={props.selected === dev.id}
            onSelect={props.onSelect}
            planes={planes}
            labelVisible={dev.x + dev.w / 2 - w / 2 >= cutWorld}
          />
        ))}
        {sc.terminalRails.map((r) => (
          <Box
            key={`t${r.row}`}
            x={r.x}
            y={r.y - r.height / 2}
            z={r.z}
            w={r.length}
            h={r.height}
            d={r.depth}
            color="#9ca3af"
            planes={planes}
          />
        ))}
        {sc.terminals.map((tm, i) => (
          <Box
            key={`tm${i}`}
            x={tm.x + 0.4}
            y={tm.y}
            z={tm.z}
            w={tm.w - 0.8}
            h={tm.h}
            d={tm.d}
            color={terminalColor(tm.conductor)}
            planes={planes}
            glow={props.bar === tm.key}
            {...(barKeys.has(tm.key) ? { onClick: () => props.onBar(tm.key) } : {})}
          />
        ))}
        {/* popisky: přívod a přípojnice vodorovně, vývody svisle nad svorkami */}
        {labels.map((l) => {
          const upright = !l.bar && l.key !== INCOMING_KEY;
          return (
            <Text
              key={`tl${l.key}`}
              font={fontUrl}
              position={[l.x, l.y + 2, l.z]}
              rotation={[0, 0, upright ? Math.PI / 2 : 0]}
              fontSize={upright ? 5 : 6}
              color="#0f172a"
              visible={l.x - w / 2 >= cutWorld}
              anchorX={upright ? 'left' : 'center'}
              anchorY={upright ? 'middle' : 'bottom'}
              raycast={NO_RAYCAST}
            >
              {l.key === INCOMING_KEY ? t('sld.supply') : l.text}
            </Text>
          );
        })}
        {sc.busbars.map((b) => (
          <Box
            key={`bb${b.from}`}
            x={b.x}
            y={b.y}
            z={b.z}
            w={b.w}
            h={b.h}
            d={b.d}
            color={COMB_COLOR}
            planes={planes}
          />
        ))}
        {sc.busbars.flatMap((b) =>
          b.teeth.map((q) => (
            <Box
              key={`bt${b.from}${q.deviceId}${q.core}`}
              x={q.x}
              y={q.y}
              z={b.z + 2}
              w={q.w}
              h={q.h}
              d={b.d - 4}
              color={wireColor(q.core)}
              planes={planes}
            />
          )),
        )}
        {sc.wires.map((wr, i) => {
          // jako v čelním pohledu: vodiče vybraného přístroje nebo přípojnice zesílí, ostatní zesvětlají
          const active = isActive(wr, props.selected, props.bar);
          const dim = (props.selected !== null || props.bar !== null) && !active;
          return (
            <Line
              key={`w${i}${dim ? 'd' : ''}`}
              points={wr.points}
              color={wireColor(wr.core)}
              lineWidth={active ? 4 : 2}
              transparent={dim}
              opacity={dim ? 0.2 : 1}
              clippingPlanes={planes}
              raycast={NO_RAYCAST}
            />
          );
        })}
        <Door scene={sc} open={props.doorOpen} planes={planes} />
      </group>
    </>
  );
}

function Box(props: {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  color: string;
  planes: THREE.Plane[];
  glow?: boolean;
  onClick?: () => void;
}) {
  const { onClick } = props;
  return (
    <mesh
      position={[props.x + props.w / 2, props.y + props.h / 2, props.z + props.d / 2]}
      {...(onClick
        ? {
            onClick: (e: ThreeEvent<MouseEvent>) => {
              e.stopPropagation();
              onClick();
            },
          }
        : { raycast: NO_RAYCAST })}
    >
      <boxGeometry args={[props.w, props.h, props.d]} />
      <meshStandardMaterial
        color={props.color}
        emissive={props.glow ? '#ffffff' : '#000000'}
        emissiveIntensity={props.glow ? 0.25 : 0}
        clippingPlanes={props.planes}
      />
    </mesh>
  );
}

function Device(props: {
  dev: Scene3dDevice;
  selected: boolean;
  onSelect: (id: Id) => void;
  planes: THREE.Plane[];
  /** Popisek se skryje, když řez odřízne střed čela (troika text se neořezává). */
  labelVisible: boolean;
}) {
  const { dev } = props;
  const narrow = dev.w < 40;
  return (
    <group position={[dev.x + dev.w / 2, dev.y + dev.h / 2, dev.z + dev.d / 2]}>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          props.onSelect(dev.id);
        }}
      >
        <boxGeometry args={[dev.w - 0.6, dev.h, dev.d]} />
        <meshStandardMaterial
          color={KIND_COLOR[dev.kind] ?? DEFAULT_DEVICE_COLOR}
          emissive={props.selected ? SELECTED : '#000000'}
          emissiveIntensity={props.selected ? 0.35 : 0}
          clippingPlanes={props.planes}
        />
        <Edges color={props.selected ? SELECTED : '#475569'} clippingPlanes={props.planes} />
      </mesh>
      <Text
        font={fontUrl}
        position={[0, 0, dev.d / 2 + 0.6]}
        rotation={[0, 0, narrow ? Math.PI / 2 : 0]}
        fontSize={8}
        maxWidth={narrow ? dev.h - 6 : dev.w - 4}
        color="#0f172a"
        visible={props.labelVisible}
        anchorX="center"
        anchorY="middle"
        raycast={NO_RAYCAST}
      >
        {dev.label || '?'}
      </Text>
    </group>
  );
}

function Door(props: { scene: PanelScene3d; open: boolean; planes: THREE.Plane[] }) {
  const dr = props.scene.door;
  // otevřená dvířka: otočená o 110° kolem svislé osy v levé hraně čela
  const angle = props.open ? -(110 * Math.PI) / 180 : 0;
  return (
    <group position={[dr.hingeX, 0, dr.z]} rotation={[0, angle, 0]}>
      <mesh position={[dr.w / 2, dr.h / 2, dr.thickness / 2]} raycast={NO_RAYCAST}>
        <boxGeometry args={[dr.w, dr.h, dr.thickness]} />
        <meshStandardMaterial
          color="#cbd5e1"
          transparent
          opacity={props.open ? 0.9 : 0.35}
          clippingPlanes={props.planes}
        />
        <Edges color="#64748b" clippingPlanes={props.planes} />
      </mesh>
    </group>
  );
}
