import type { CatalogItem } from '@ed/catalog';
import type { Device, Id, Point, Project } from '@ed/core';
import { type Pose, resolveDevice } from '@ed/geometry';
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
  pose: Pose;
  heightMm: number | null;
  item: CatalogItem | null;
}

/** Prvky podlaží s dopočtenou polohou. */
export function floorDeviceViews(
  project: Project,
  floorId: Id,
  byCode: Map<string, CatalogItem>,
): DeviceView[] {
  return Object.values(project.devices)
    .filter((d) => d.floorId === floorId)
    .flatMap((device) => {
      const r = resolveDevice(project, device);
      return r
        ? [
            {
              device,
              pose: r.pose,
              heightMm: r.heightMm,
              item: byCode.get(device.catalogCode) ?? null,
            },
          ]
        : [];
    });
}

export function DeviceShape(props: {
  view: DeviceView;
  selected: boolean;
  px: (n: number) => number;
  showLabel: boolean;
  heightText: string | null;
  draggable: boolean;
  onClick: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  onDragEnd: (local: Point) => void;
  ghost?: boolean;
}) {
  const { device, pose, item } = props.view;
  const centered = pose.wallId === null;
  const color = props.selected ? SELECTED : device.review === 'pending' ? PENDING : INK;
  const S = SYMBOL_MM;
  const rad = (pose.rotationDeg * Math.PI) / 180;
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
        props.onDragEnd({ x: node.x(), y: node.y() });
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
          // popisek za značkou ve směru do místnosti (u volných prvků pod ní)
          x={centered ? -S * 0.5 : Math.cos(rad) * S * 1.25 - S * 0.5}
          y={centered ? S * 0.55 : Math.sin(rad) * S * 1.25 - S * 0.2}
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
