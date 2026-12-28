import type { Id } from '@ed/core';
import { type PlanPlace, placeAt } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';

/** Zjednodušený půdorys: klepnutí určí bod, místnost i nejbližší stěnu. */
export function MiniPlan({
  floorId,
  place,
  onPick,
}: {
  floorId: Id;
  place: Partial<PlanPlace> | { [K in keyof PlanPlace]?: PlanPlace[K] | null };
  onPick: (place: PlanPlace) => void;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const walls = Object.values(p.walls).filter((w) => w.floorId === floorId);
  if (!walls.length) return <small>{t('photo.noPlan')}</small>;
  const ends = walls.flatMap((w) => [p.wallNodes[w.startNode]!, p.wallNodes[w.endNode]!]);
  const pad = 500;
  const x = Math.min(...ends.map((n) => n.x)) - pad;
  const y = Math.min(...ends.map((n) => n.y)) - pad;
  const width = Math.max(...ends.map((n) => n.x)) + pad - x;
  const height = Math.max(...ends.map((n) => n.y)) + pad - y;
  return (
    <svg
      className="mini-plan"
      role="img"
      aria-label={t('photo.plan')}
      viewBox={`${x} ${y} ${width} ${height}`}
      onClick={(e) => {
        const m = e.currentTarget.getScreenCTM();
        if (!m) return;
        const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
        onPick(placeAt(p, floorId, { x: at.x, y: at.y }));
      }}
    >
      <rect x={x} y={y} width={width} height={height} fill="#fff" />
      {walls.map((w) => {
        const a = p.wallNodes[w.startNode]!;
        const b = p.wallNodes[w.endNode]!;
        return (
          <line
            key={w.id}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={w.id === place.wallId ? '#c2410c' : '#48677b'}
            strokeWidth={w.thicknessMm}
          />
        );
      })}
      {place.point && (
        <circle cx={place.point.x} cy={place.point.y} r={width / 60} fill="#c2410c" />
      )}
    </svg>
  );
}
