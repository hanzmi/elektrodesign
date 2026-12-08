import type { CatalogItem } from '@ed/catalog';
import type { Assembly, Device, Id, Point, Project } from '@ed/core';
import { type FrameSlot, type Pose, alongOf, resolveDevice, resolvePlacement } from '@ed/geometry';
import type Konva from 'konva';
import { Arc, Circle, Group, Line, Rect, Text } from 'react-konva';

/** Velikost značky v mm (značky se kreslí v měřítku půdorysu). */
export const SYMBOL_MM = 240;
const INK = '#1d2939';
const PENDING = '#dc6803';
const SELECTED = '#175cd3';

/**
 * Zjednodušená značka podle kategorie (vlastní kresba ve stylu IEC 60617, M2 Q3).
 * Lokální rámec: +x míří od líce do místnosti, (0,0) je na líci; volné prvky se kreslí kolem středu.
 */
export function DeviceSymbol(props: {
  category: CatalogItem['category'] | null;
  centered: boolean;
  color: string;
  strokeWidth: number;
}) {
  const S = SYMBOL_MM;
  const c = props.centered ? 0 : S * 0.45;
  const stroke = { stroke: props.color, strokeWidth: props.strokeWidth, listening: false };
  switch (props.category) {
    case 'socket':
    case 'socket400':
      return (
        <>
          <Line points={[0, 0, c - S * 0.3, 0]} {...stroke} />
          <Line points={[c - S * 0.3, -S * 0.3, c - S * 0.3, S * 0.3]} {...stroke} />
          <Arc
            x={c - S * 0.3}
            y={0}
            innerRadius={S * 0.3}
            outerRadius={S * 0.3}
            angle={180}
            rotation={-90}
            {...stroke}
          />
          {props.category === 'socket400' &&
            [-0.15, 0, 0.15].map((k) => (
              <Line key={k} points={[c, S * k, c + S * 0.12, S * k]} {...stroke} />
            ))}
        </>
      );
    case 'switch':
      return (
        <>
          <Circle x={c} y={0} radius={S * 0.15} {...stroke} />
          <Line points={[c + S * 0.1, -S * 0.1, c + S * 0.45, -S * 0.4]} {...stroke} />
        </>
      );
    case 'knxPushbutton':
      return (
        <>
          <Rect x={c - S * 0.3} y={-S * 0.25} width={S * 0.6} height={S * 0.5} {...stroke} />
          <Text
            x={c - S * 0.27}
            y={-S * 0.1}
            text="KNX"
            fontSize={S * 0.2}
            fill={props.color}
            listening={false}
          />
        </>
      );
    case 'luminaire':
      return (
        <>
          <Circle x={c} y={0} radius={S * 0.35} {...stroke} />
          <Line points={[c - S * 0.25, -S * 0.25, c + S * 0.25, S * 0.25]} {...stroke} />
          <Line points={[c - S * 0.25, S * 0.25, c + S * 0.25, -S * 0.25]} {...stroke} />
        </>
      );
    case 'blind':
      return (
        <>
          <Rect x={c - S * 0.25} y={-S * 0.35} width={S * 0.5} height={S * 0.7} {...stroke} />
          <Line
            points={[c - S * 0.12, -S * 0.05, c, -S * 0.22, c + S * 0.12, -S * 0.05]}
            {...stroke}
          />
          <Line
            points={[c - S * 0.12, S * 0.05, c, S * 0.22, c + S * 0.12, S * 0.05]}
            {...stroke}
          />
        </>
      );
    case 'windowContact':
      return (
        <Rect
          x={c - S * 0.15}
          y={-S * 0.15}
          width={S * 0.3}
          height={S * 0.3}
          fill={props.color}
          listening={false}
        />
      );
    case 'knxSensor':
      return (
        <>
          <Circle x={c} y={0} radius={S * 0.3} {...stroke} />
          <Circle x={c} y={0} radius={S * 0.08} fill={props.color} listening={false} />
        </>
      );
    case 'fixedOutlet':
      return (
        <>
          <Line points={[0, 0, c, 0]} {...stroke} />
          <Line points={[c, -S * 0.25, c + S * 0.3, 0, c, S * 0.25]} closed {...stroke} />
        </>
      );
    default:
      return <Rect x={c - S * 0.2} y={-S * 0.2} width={S * 0.4} height={S * 0.4} {...stroke} />;
  }
}

export interface DeviceView {
  device: Device;
  /** Poloha značky v půdorysu (u členů rámečku rozestoupená, aby se značky nepřekrývaly). */
  pose: Pose;
  heightMm: number | null;
  item: CatalogItem | null;
  /** Člen rámečku: rámeček, pořadí, směr rostoucího pořadí. */
  frame: { assembly: Assembly; index: number; axis: Point } | null;
}

/** Rozestup značek v rámečku na výkrese: skutečná rozteč, aspoň šířka značky. */
const displayPitch = (a: Assembly) => Math.max(a.pitchMm, SYMBOL_MM);

/**
 * Prvky podlaží s dopočtenou polohou. Členové vodorovného rámečku se kreslí vedle sebe podél
 * stěny, svislého nad sebou směrem do místnosti (první nejblíž stěně).
 */
export function floorDeviceViews(
  project: Project,
  floorId: Id,
  byCode: Map<string, CatalogItem>,
): DeviceView[] {
  return Object.values(project.devices)
    .filter((d) => d.floorId === floorId)
    .flatMap((device): DeviceView[] => {
      const r = resolveDevice(project, device);
      if (!r) return [];
      const item = byCode.get(device.catalogCode) ?? null;
      const pl = device.placement;
      const a = pl.kind === 'assembly' ? project.assemblies[pl.assemblyId] : undefined;
      if (!a) return [{ device, pose: r.pose, heightMm: r.heightMm, item, frame: null }];
      const base = resolvePlacement(project, a.placement)!;
      const index = a.members.indexOf(device.id);
      const rad = (base.rotationDeg * Math.PI) / 180;
      const facing = { x: Math.cos(rad), y: Math.sin(rad) };
      const along = alongOf(base.rotationDeg);
      const dp = displayPitch(a);
      const axis = a.orientation === 'horizontal' ? along : facing;
      const k = a.orientation === 'horizontal' ? index - (a.members.length - 1) / 2 : index;
      const pose = { ...base, x: base.x + axis.x * k * dp, y: base.y + axis.y * k * dp };
      return [{ device, pose, heightMm: r.heightMm, item, frame: { assembly: a, index, axis } }];
    });
}

/** Místa pro slučování přetažením: prvky na líci stěny `wallId` hledící směrem `rotationDeg`. */
export function frameSlots(
  views: readonly DeviceView[],
  wallId: Id,
  rotationDeg: number,
): FrameSlot[] {
  const sameFace = (r: number) => Math.abs(((r - rotationDeg + 540) % 360) - 180) < 1;
  return views.flatMap((v) => {
    if (v.pose.wallId !== wallId || !sameFace(v.pose.rotationDeg)) return [];
    if (!v.frame && v.device.placement.kind !== 'wall') return [];
    return [
      {
        deviceId: v.device.id,
        assemblyId: v.frame?.assembly.id ?? null,
        index: v.frame?.index ?? 0,
        center: { x: v.pose.x, y: v.pose.y },
        axis: v.frame?.axis ?? alongOf(v.pose.rotationDeg),
      },
    ];
  });
}

/**
 * Obrys rámečku kolem jeho členů s počtem míst („3×“). Tažením za obrys se posouvá celý
 * rámeček, klikem se vybere.
 */
export function AssemblyFrame(props: {
  assembly: Assembly;
  base: Pose;
  selected: boolean;
  draggable: boolean;
  px: (n: number) => number;
  /** Popisek rámečku (počet míst, u vodorovného i výška). */
  label: string;
  onClick: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  onDragEnd: (local: Point) => void;
  ghost?: boolean;
}) {
  const { assembly: a, base } = props;
  const S = SYMBOL_MM;
  const pad = S * 0.18;
  const n = a.members.length;
  const dp = displayPitch(a);
  // lokální rámec skupiny: +x do místnosti, +y = −(zleva doprava)
  const horizontal = a.orientation === 'horizontal';
  const halfAlong = horizontal ? ((n - 1) / 2) * dp + S / 2 : S / 2;
  const depth = horizontal ? S : (n - 1) * dp + S;
  const color = props.selected ? SELECTED : '#667085';
  // popisek za obrysem ve směru do místnosti, nenatočený (čitelný i na svislé stěně)
  const rad = (base.rotationDeg * Math.PI) / 180;
  const lx = depth + pad + S * 0.45;
  const ly = 0;
  const tip = {
    x: lx * Math.cos(rad) - ly * Math.sin(rad),
    y: lx * Math.sin(rad) + ly * Math.cos(rad),
  };
  return (
    <Group
      x={base.x}
      y={base.y}
      opacity={props.ghost ? 0.5 : 1}
      listening={!props.ghost}
      draggable={props.draggable}
      onClick={props.onClick}
      onDragEnd={(e) => {
        const node = e.target;
        props.onDragEnd({ x: node.x(), y: node.y() });
        node.position({ x: base.x, y: base.y });
      }}
      data-testid="assembly-frame"
    >
      <Group rotation={base.rotationDeg}>
        <Rect
          x={-pad * 0.5}
          y={-halfAlong - pad}
          width={depth + pad * 1.5}
          height={2 * (halfAlong + pad)}
          cornerRadius={pad}
          stroke={color}
          strokeWidth={Math.max(props.px(1.5), 12)}
          dash={[pad * 0.6, pad * 0.4]}
          fill={props.selected ? 'rgba(23,92,211,0.06)' : 'rgba(255,255,255,0.01)'}
        />
      </Group>
      <Text
        x={tip.x - S * 1.5}
        y={tip.y - S * 0.2}
        width={S * 3}
        align="center"
        text={props.label}
        fontSize={Math.max(props.px(11), 90)}
        fill={color}
        listening={false}
      />
    </Group>
  );
}

export function DeviceShape(props: {
  view: DeviceView;
  selected: boolean;
  px: (n: number) => number;
  showLabel: boolean;
  heightText: string | null;
  draggable: boolean;
  onClick: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  /** Konec tažení; altKey = bez slučování do rámečku. */
  onDragEnd: (local: Point, altKey: boolean) => void;
  ghost?: boolean;
}) {
  const { device, pose, item } = props.view;
  const centered = pose.wallId === null;
  const color = props.selected ? SELECTED : device.review === 'pending' ? PENDING : INK;
  const S = SYMBOL_MM;
  const rad = (pose.rotationDeg * Math.PI) / 180;
  // popisek za značkou ve směru do místnosti; u svislého rámečku vedle (tam pokračují značky)
  const frame = props.view.frame;
  const side = frame?.assembly.orientation === 'vertical' ? alongOf(pose.rotationDeg) : null;
  const labelAt = centered
    ? { x: 0, y: S * 0.75 }
    : side
      ? { x: Math.cos(rad) * S * 0.5 + side.x * S, y: Math.sin(rad) * S * 0.5 + side.y * S }
      : { x: Math.cos(rad) * S * 1.25, y: Math.sin(rad) * S * 1.25 };
  return (
    <Group
      x={pose.x}
      y={pose.y}
      opacity={props.ghost ? 0.5 : 1}
      draggable={props.draggable}
      listening={!props.ghost}
      onClick={props.onClick}
      onDragEnd={(e) => {
        const node = e.target;
        props.onDragEnd({ x: node.x(), y: node.y() }, e.evt.altKey);
        // poloha se vrátí z modelu (příkaz ji přepočte, nebo zůstane při odmítnutí)
        node.position({ x: pose.x, y: pose.y });
      }}
      data-testid="device"
    >
      <Group rotation={pose.rotationDeg}>
        {/* zásah pro klik: celý obdélník značky */}
        <Rect
          x={centered ? -S * 0.5 : -S * 0.05}
          y={-S * 0.5}
          width={centered ? S : S * 1.05}
          height={S}
          fill={props.selected ? 'rgba(23,92,211,0.12)' : 'transparent'}
        />
        <DeviceSymbol
          category={item?.category ?? null}
          centered={centered}
          color={color}
          strokeWidth={Math.max(props.px(1.5), 15)}
        />
      </Group>
      {props.showLabel && props.heightText && (
        <Text
          x={labelAt.x - S * 0.5}
          y={labelAt.y - S * 0.2}
          width={S}
          align="center"
          text={props.heightText}
          fontSize={Math.max(props.px(11), 90)}
          fill={props.view.heightMm === null ? PENDING : '#475467'}
          listening={false}
        />
      )}
    </Group>
  );
}
