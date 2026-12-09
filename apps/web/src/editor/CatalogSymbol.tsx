import type { CatalogItem } from '@ed/catalog';
import { type ReactNode, memo } from 'react';
import { Group, Layer, Line, Stage } from 'react-konva';
import { DeviceSymbol, SYMBOL_MM } from './DeviceLayer';
import { isRecessed, symbolDepthMm, symbolOf } from './symbols';

const PX = 48;
const INK = '#1d2939';
const WALL = '#98a2b3';

/**
 * Náhled značky v dlaždici katalogu – stejná značka jako ve výkresu. Nástěnný prvek je
 * nakreslený na kousku stěny (stěna dole, značka míří do místnosti nahoru), stropní a volné
 * prvky samostatně na střed.
 */
export const CatalogSymbol = memo(function CatalogSymbol(props: { item: CatalogItem }) {
  const { item } = props;
  const S = SYMBOL_MM;
  const onWall = item.mounting === 'wall';
  const sym = symbolOf(item);
  const depth = sym ? symbolDepthMm(sym, S) : S * 0.6;
  const recessed = isRecessed(sym);
  const wall = S * 0.35;
  // velikost obsahu v mm, aby se celá značka (i stěna) vešla do čtverce
  const h = onWall ? Math.max(depth, S * 0.6) + wall : S * 1.4;
  const w = S * 1.5;
  const scale = (PX - 6) / Math.max(h, w);
  // nástěnná: líc stěny na spodní hraně obsahu, značka nahoru (natočení −90°)
  const baseY = onWall ? PX / 2 + (h * scale) / 2 - wall * scale : PX / 2;
  return (
    <Stage width={PX} height={PX} listening={false}>
      <Layer listening={false}>
        {onWall && (
          <Line
            points={[PX * 0.08, baseY + (wall * scale) / 2, PX * 0.92, baseY + (wall * scale) / 2]}
            stroke={WALL}
            strokeWidth={wall * scale}
            listening={false}
          />
        )}
        <DeviceSymbolAt
          item={item}
          x={PX / 2}
          y={recessed ? baseY + wall * scale : baseY}
          scale={scale}
          centered={!onWall}
        />
      </Layer>
    </Stage>
  );
});

function DeviceSymbolAt(props: {
  item: CatalogItem;
  x: number;
  y: number;
  scale: number;
  centered: boolean;
}) {
  return (
    <GroupAt x={props.x} y={props.y} scale={props.scale} rotation={props.centered ? 0 : -90}>
      <DeviceSymbol
        item={props.item}
        rotationDeg={props.centered ? 0 : -90}
        centered={props.centered}
        color={INK}
        strokeWidth={1.6 / props.scale}
      />
    </GroupAt>
  );
}

function GroupAt(props: {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  children: ReactNode;
}) {
  return (
    <Group
      x={props.x}
      y={props.y}
      scaleX={props.scale}
      scaleY={props.scale}
      rotation={props.rotation}
      listening={false}
    >
      {props.children}
    </Group>
  );
}
