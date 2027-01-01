import type { FloorPlacement, Id, Point } from '@ed/core';
import {
  type MeshLayerResult,
  type MeshPlace,
  boxPolygon,
  meshToPlan,
  pieceBox,
} from '@ed/geometry';
import { localToWorld } from './view';

const COLORS = ['#1672c5', '#c65302', '#00867a', '#7855ad', '#98600a', '#b3264a'];
/** Díly ze stejné tabule mají stejnou barvu v půdorysu i v nářezu. */
export const sheetColor = (sheet: number) => COLORS[(sheet - 1) % COLORS.length]!;

export interface MeshDrawing {
  /** Vrstva pod čarou: jen obrysy. */
  others: MeshLayerResult[];
  layer: MeshLayerResult;
  pieces: readonly MeshPlace[];
  /** Vybraný díl, zvýrazněná tabule a ukázané místo nálezu. */
  piece: number | null;
  sheet: number | null;
  mark: Point | null;
  placement: FloorPlacement;
  onPiece: (index: number | null) => void;
  /** Vybraný díl jde táhnout; chybí = jen náhled návrhu. */
  onMove?: (index: number, to: { u: number; v: number }) => void;
}
/** Kam se díl právě táhne, v osách vrstvy. */
export type MeshDrag = { index: number; u: number; v: number };

export function MeshShapes({
  value,
  px,
  drag,
}: {
  value: MeshDrawing;
  px: number;
  drag: MeshDrag | null;
}) {
  const { layer, placement } = value;
  const pieces = value.pieces.map((x, i) =>
    drag?.index === i ? { ...x, u: drag.u, v: drag.v } : x,
  );
  const path = (poly: readonly Point[], of: MeshLayerResult) =>
    poly
      .map((v) => localToWorld(meshToPlan(v, of.layer), placement))
      .map((v) => `${v.x},${v.y}`)
      .join(' ');
  return (
    <g data-testid="mesh-drawing">
      {layer.shapes.map((x, i) => (
        <polygon
          key={i}
          points={path(x, layer)}
          fill="none"
          stroke="#33465d"
          strokeWidth={px}
          strokeDasharray={`${px * 4} ${px * 3}`}
          pointerEvents="none"
        />
      ))}
      {layer.layer.jointAreas?.map((x, i) => (
        <polygon
          key={`joint-${i}`}
          points={x
            .map((v) => localToWorld(v, placement))
            .map((v) => `${v.x},${v.y}`)
            .join(' ')}
          data-testid="mesh-joint-area"
          fill="#00867a1f"
          stroke="#00867a"
          strokeWidth={px}
          strokeDasharray={`${px * 2} ${px * 3}`}
          pointerEvents="none"
        />
      ))}
      {value.others.map((o) =>
        o.layer.pieces.map((x) => (
          <polygon
            key={x.id}
            points={path(boxPolygon(pieceBox(x)), o)}
            fill="none"
            stroke="#8a5bb8"
            strokeWidth={px * 1.5}
            strokeDasharray={`${px * 8} ${px * 4}`}
            pointerEvents="none"
          />
        )),
      )}
      {pieces.map((x, i) => {
        const on = value.piece === i || value.sheet === x.sheet;
        const color = sheetColor(x.sheet);
        const box = pieceBox(x);
        const at = localToWorld(
          meshToPlan({ x: (box.u0 + box.u1) / 2, y: (box.v0 + box.v1) / 2 }, layer.layer),
          placement,
        );
        return (
          <g key={i}>
            <polygon
              points={path(boxPolygon(box), layer)}
              data-piece={i}
              data-testid="mesh-piece"
              fill={color}
              fillOpacity={on ? 0.45 : 0.16}
              stroke={color}
              strokeWidth={px * (on ? 3 : 1.25)}
              {...(value.onMove && value.piece === i && { style: { cursor: 'move' } })}
            />
            {Math.min(x.l, x.w) / px > 22 && (
              <text
                x={at.x}
                y={at.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={px * 12}
                fontWeight="600"
                fill="#16232f"
                stroke="white"
                strokeWidth={px * 3}
                paintOrder="stroke"
                pointerEvents="none"
              >
                {i + 1}
              </text>
            )}
          </g>
        );
      })}
      {value.mark && (
        <circle
          {...(({ x, y }) => ({ cx: x, cy: y }))(localToWorld(value.mark, placement))}
          r={px * 14}
          fill="none"
          stroke="#c62020"
          strokeWidth={px * 3}
          pointerEvents="none"
          data-testid="mesh-mark"
        />
      )}
    </g>
  );
}

/** Stav panelu sítě, který potřebuje i nákres. */
export interface MeshView {
  layerId: Id | null;
  preview: readonly MeshPlace[] | null;
  piece: number | null;
  sheet: number | null;
  mark: Point | null;
  both: boolean;
}
export const NO_MESH_VIEW: MeshView = {
  layerId: null,
  preview: null,
  piece: null,
  sheet: null,
  mark: null,
  both: false,
};
