import type { CatalogItem } from '@ed/catalog';
import type { Assembly, Device, Id, Point, Project } from '@ed/core';
import { type FrameSlot, type Pose, alongOf, resolveDevice, resolvePlacement } from '@ed/geometry';
import type Konva from 'konva';
import { Circle, Group, Rect, Text } from 'react-konva';
import { labelRows } from './label-layout';
import { CzechSymbol, isRecessed, symbolDepthMm, symbolOf } from './symbols';

/** Velikost značky v mm (značky se kreslí v měřítku půdorysu). */
export const SYMBOL_MM = 240;
const INK = '#1d2939';
const PENDING = '#dc6803';
const SELECTED = '#175cd3';
const INVALID = '#d92d20';

/**
 * Zjednodušená značka podle kategorie (vlastní kresba ve stylu IEC 60617, M2 Q3).
 * Lokální rámec: +x míří od líce do místnosti, (0,0) je na líci; volné prvky se kreslí kolem středu.
 */
export function DeviceSymbol(props: {
  item: CatalogItem | null;
  rotationDeg: number;
  centered: boolean;
  color: string;
  strokeWidth: number;
}) {
  const S = SYMBOL_MM;
  const c = props.centered ? 0 : S * 0.45;
  const stroke = { stroke: props.color, strokeWidth: props.strokeWidth, listening: false };
  // české značky z legendy výkresu; ostatní (KNX, okenní kontakt…) zjednodušeně podle kategorie
  const czech = symbolOf(props.item);
  if (czech) {
    return (
      <CzechSymbol
        id={czech}
        rotationDeg={props.rotationDeg}
        size={S}
        centered={props.centered}
        color={props.color}
        strokeWidth={props.strokeWidth}
      />
    );
  }
  switch (props.item?.category ?? null) {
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

/**
 * Místo popisku prvku relativně k jeho poloze: za značkou ve směru do místnosti (podle skutečné
 * hloubky značky); u svislého rámečku vedle, protože tam pokračují značky.
 */
export function labelAnchor(view: DeviceView): Point {
  const { pose, item } = view;
  const S = SYMBOL_MM;
  const rad = (pose.rotationDeg * Math.PI) / 180;
  const side = view.frame?.assembly.orientation === 'vertical' ? alongOf(pose.rotationDeg) : null;
  const sym = symbolOf(item);
  const depth = sym ? symbolDepthMm(sym, S) : S;
  if (pose.wallId === null) return { x: 0, y: depth / 2 + S * 0.3 };
  if (side)
    return { x: Math.cos(rad) * S * 0.5 + side.x * S, y: Math.sin(rad) * S * 0.5 + side.y * S };
  return { x: Math.cos(rad) * (depth + S * 0.35), y: Math.sin(rad) * (depth + S * 0.35) };
}

/** Střed značky v souřadnicích podlaží (konec čáry propojení). */
export function symbolCenter(view: DeviceView): Point {
  const { pose } = view;
  if (pose.wallId === null) return { x: pose.x, y: pose.y };
  const rad = (pose.rotationDeg * Math.PI) / 180;
  // vestavěná značka (rozvaděč pod omítku) má střed ve stěně
  const k = isRecessed(symbolOf(view.item)) ? -SYMBOL_MM * 0.23 : SYMBOL_MM * 0.45;
  return { x: pose.x + Math.cos(rad) * k, y: pose.y + Math.sin(rad) * k };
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
/** Průhlednost prvků jiné profese ve filtru. */
export const MUTED_OPACITY = 0.25;

export function AssemblyFrame(props: {
  assembly: Assembly;
  base: Pose;
  selected: boolean;
  draggable: boolean;
  px: (n: number) => number;
  /** Popisek rámečku (počet míst, u vodorovného i výška). */
  label: string;
  onClick: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  onDragEnd: (local: Point, shift: boolean) => void;
  onSnap?: (point: Point, shift: boolean) => Point;
  ghost?: boolean;
  /** Rámeček jen s prvky jiné profese než ve filtru (v2 S1 Q61): ztlumený, nejde vybrat. */
  muted?: boolean;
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
      opacity={props.ghost ? 0.5 : props.muted ? MUTED_OPACITY : 1}
      listening={!props.ghost && !props.muted}
      draggable={props.draggable}
      onClick={props.onClick}
      onDragMove={(e) => {
        if (props.onSnap) e.target.position(props.onSnap(e.target.position(), e.evt.shiftKey));
      }}
      onDragEnd={(e) => {
        const node = e.target;
        props.onDragEnd({ x: node.x(), y: node.y() }, e.evt.shiftKey);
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
  context?: (ev: Konva.KonvaEventObject<MouseEvent>) => void;
  view: DeviceView;
  selected: boolean;
  px: (n: number) => number;
  showLabel: boolean;
  heightText: string | null;
  draggable: boolean;
  onClick: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  /** Konec tažení; altKey = bez slučování do rámečku. */
  onDragEnd: (local: Point, altKey: boolean, shift: boolean) => void;
  onSnap?: (point: Point, shift: boolean) => Point;
  ghost?: boolean;
  /** Náhled na místě, kam prvek nejde vložit (nástěnný prvek mimo stěnu). */
  invalid?: boolean;
  /** Prvek jiné profese než ve filtru (v2 S1 Q61): ztlumený, nejde vybrat ani přesunout. */
  muted?: boolean;
}) {
  const { device, pose, item } = props.view;
  const centered = pose.wallId === null;
  const color = props.invalid
    ? INVALID
    : props.selected
      ? SELECTED
      : device.review === 'pending'
        ? PENDING
        : INK;
  const S = SYMBOL_MM;
  const rows = labelRows(props.view, props.px);
  const recessed = !centered && isRecessed(symbolOf(item));
  return (
    <Group
      x={pose.x}
      y={pose.y}
      opacity={props.ghost ? (props.invalid ? 0.8 : 0.6) : props.muted ? MUTED_OPACITY : 1}
      draggable={props.draggable && !props.muted}
      listening={!props.ghost && !props.muted}
      onClick={props.onClick}
      onMouseDown={(ev) => {
        if (props.context && ev.evt.button === 2) ev.cancelBubble = true;
      }}
      onContextMenu={(ev) => props.context?.(ev)}
      onDragMove={(e) => {
        if (props.onSnap) e.target.position(props.onSnap(e.target.position(), e.evt.shiftKey));
      }}
      onDragEnd={(e) => {
        const node = e.target;
        props.onDragEnd({ x: node.x(), y: node.y() }, e.evt.altKey, e.evt.shiftKey);
        // poloha se vrátí z modelu (příkaz ji přepočte, nebo zůstane při odmítnutí)
        node.position({ x: pose.x, y: pose.y });
      }}
      data-testid="device"
    >
      <Group rotation={pose.rotationDeg}>
        {/* zásah pro klik: celý obdélník značky */}
        <Rect
          x={centered ? -S * 0.5 : recessed ? -S * 0.5 : -S * 0.05}
          y={-S * 0.5}
          width={centered ? S : recessed ? S * 0.55 : S * 1.05}
          height={S}
          fill={props.selected ? 'rgba(23,92,211,0.12)' : 'transparent'}
        />
        <DeviceSymbol
          item={item}
          rotationDeg={pose.rotationDeg}
          centered={centered}
          color={color}
          strokeWidth={Math.max(props.px(1.5), 15)}
        />
      </Group>
      {props.showLabel && props.heightText && (
        <Text
          x={rows.x - S * 1.5}
          y={rows.height.y}
          width={S * 3}
          align="center"
          text={props.heightText}
          fontSize={rows.height.fontSize}
          fill={props.view.heightMm === null ? PENDING : '#475467'}
          listening={false}
        />
      )}
    </Group>
  );
}
