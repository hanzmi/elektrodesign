import type { Id, Point } from '@ed/core';
import type { FoundationPlan } from '@ed/geometry';

export interface BlockDrawing {
  selected: readonly Id[];
  /** Úseky s nálezem. */
  faulty: ReadonlySet<Id>;
  onPick: (id: Id | null) => void;
}
const points = (poly: readonly Point[]) => poly.map((v) => `${v.x},${v.y}`).join(' ');

/** Bednění nad pasy; mimo svůj panel jen obrysem. */
export function BlockShapes({
  walls,
  value,
  px,
}: {
  walls: FoundationPlan['blockWalls'];
  value: BlockDrawing | null;
  px: number;
}) {
  return (
    <g data-testid="block-walls" {...(!value && { pointerEvents: 'none' })}>
      {walls.flatMap((w, i) =>
        w.polygons.map((poly, k) => {
          const on = value?.selected.includes(w.id);
          const bad = value?.faulty.has(w.id);
          return (
            <polygon
              key={`${i}:${k}`}
              points={points(poly)}
              data-block-id={w.id}
              data-testid="block-wall"
              fill={on ? '#f0a43c' : '#e3c3a5'}
              fillOpacity={value ? 0.9 : 0}
              stroke={bad ? '#c62020' : '#7a4a21'}
              strokeWidth={px * (value ? (bad ? 2.5 : 1.5) : 1)}
              {...(!value && { strokeDasharray: `${px * 5} ${px * 3}` })}
            >
              <title>
                {w.name} · {w.rows}×
              </title>
            </polygon>
          );
        }),
      )}
    </g>
  );
}
