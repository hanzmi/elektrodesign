import type { Point } from '@ed/core';
import { sheetColor } from './FoundationMeshMap';

export interface EarthCutDrawing {
  /** Díly v souřadnicích stavby; barvu mají podle role nebo tyče. */
  pieces: { no: number; bin: number | null; label: string; points: Point[] }[];
  selected: number | null;
}

const half = (points: readonly Point[]) => {
  const len = points.slice(1).map((b, i) => Math.hypot(b.x - points[i]!.x, b.y - points[i]!.y));
  let left = len.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < len.length; i++) {
    if (left <= len[i]! && len[i]! > 0) {
      const [a, b] = [points[i]!, points[i + 1]!];
      const t = left / len[i]!;
      const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, deg };
    }
    left -= len[i]!;
  }
  return { ...points[0]!, deg: 0 };
};

/** Očíslované díly se šipkou od začátku ke konci a délkou. */
export function EarthCutShapes({ value, px }: { value: EarthCutDrawing; px: number }) {
  return (
    <g data-testid="earth-cut-drawing" pointerEvents="none">
      {value.pieces.map((x) => {
        const color = x.bin === null ? '#c62020' : sheetColor(x.bin);
        const on = value.selected === x.no;
        const [a, m] = [x.points[0]!, half(x.points)];
        return (
          <g key={x.no}>
            <polyline
              points={x.points.map((v) => `${v.x},${v.y}`).join(' ')}
              fill="none"
              stroke={color}
              strokeWidth={px * (on ? 8 : 4)}
              strokeOpacity={on ? 1 : 0.75}
            />
            <circle cx={a.x} cy={a.y} r={px * 5} fill="white" stroke={color} strokeWidth={px * 2} />
            <path
              d="M -6 -6 L 6 0 L -6 6 Z"
              fill={color}
              transform={`translate(${m.x} ${m.y}) scale(${px * 1.4}) rotate(${m.deg})`}
            />
            <text
              x={m.x}
              y={m.y - px * 16}
              textAnchor="middle"
              fontSize={px * 12}
              fontWeight="600"
              fill="#16232f"
              stroke="white"
              strokeWidth={px * 3}
              paintOrder="stroke"
            >
              {x.label}
            </text>
          </g>
        );
      })}
    </g>
  );
}
