import type { Id, Project } from '@ed/core';
import {
  type FoundationTakeoff,
  type Vec2,
  distance,
  floorWalls,
  lerp,
  wallOutlines,
} from '@ed/geometry';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useFoundationNav } from '../foundationNav';

const path = (points: readonly Vec2[]) => points.map((q) => `${q.x},${q.y}`).join(' ');
const COLORS = {
  strip: '#b9aea4',
  blocks: '#a9bfcc',
  other: '#e6e3df',
  slab: '#dfe3e8',
  selected: '#f2b8d6',
};

/** Půdorys základů nad stěnami nejnižšího podlaží: výběr pasu a stěn pro nový pas. */
export function FoundationPlan(props: {
  project: Project;
  takeoff: FoundationTakeoff;
  /** Kudy vede řez. */
  cut: [Vec2, Vec2] | null;
  zoom: number | null;
}) {
  const { t } = useTranslation();
  const { project: p, takeoff, cut, zoom } = props;
  const { step, stripId, wallId, picking } = useFoundationNav();
  const walls = useMemo(() => {
    const axes = takeoff.floorId ? floorWalls(p, takeoff.floorId) : [];
    const outlines = wallOutlines(axes);
    return axes.flatMap((a) => {
      const outline = outlines.get(a.id);
      return outline ? [{ ...a, outline }] : [];
    });
  }, [p, takeoff.floorId]);
  const wires = useMemo(
    () =>
      step !== 'earthing'
        ? []
        : Object.values(p.routeEdges).flatMap((e) => {
            if (p.routes[e.routeId]?.discipline !== 'earthing') return [];
            const [a, b] = [p.routeNodes[e.a], p.routeNodes[e.b]];
            return a && b && a.floorId === takeoff.floorId ? [{ id: e.id, a, b }] : [];
          }),
    [p, step, takeoff.floorId],
  );
  const all = [
    ...walls.flatMap((w) => w.outline),
    ...takeoff.pieces.flatMap((x) => x.polygon),
    ...takeoff.polygons.flat(),
    ...wires.flatMap((w) => [w.a, w.b]),
  ];
  if (!all.length) return <p className="foundation-table">{t('foundation.noWalls')}</p>;
  const [xs, ys] = [all.map((q) => q.x), all.map((q) => q.y)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = Math.max(x1 - x0, y1 - y0) * 0.08 + 300;
  const [w, h] = [x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
  const font = Math.max(w, h) / 48;
  const names = new Map(p.foundation?.strips.map((s) => [s.id, s]));
  const toggle = (id: Id) =>
    useFoundationNav.setState({
      picking: picking!.includes(id) ? picking!.filter((v) => v !== id) : [...picking!, id],
    });
  return (
    <svg
      viewBox={`${x0 - pad} ${y0 - pad} ${w} ${h}`}
      style={zoom ? { width: PLAN_PX * zoom } : { width: '100%', height: '100%' }}
      role="img"
      aria-label={t('foundation.mode.plan')}
      data-testid="foundation-plan"
      onClick={() => !picking && useFoundationNav.setState({ stripId: null, wallId: null })}
    >
      {takeoff.polygons.map((polygon, i) => (
        <polygon
          key={i}
          points={path(polygon)}
          fill={COLORS.slab}
          stroke="#667085"
          strokeWidth={font / 12}
          opacity={['slab', 'mesh', 'gravel'].includes(step) ? 1 : 0.5}
        />
      ))}
      {takeoff.pieces.map((x) => {
        const strip = names.get(x.stripId)!;
        const active = step === (strip.blocks ? 'blocks' : 'strips');
        const chosen = x.stripId === stripId;
        return (
          <polygon
            key={`${x.stripId}:${x.sourceId}`}
            points={path(x.polygon)}
            fill={
              chosen
                ? COLORS.selected
                : COLORS[active ? (strip.blocks ? 'blocks' : 'strip') : 'other']
            }
            stroke={chosen && x.wallId === wallId ? '#b1006c' : '#4b5f73'}
            strokeWidth={chosen && x.wallId === wallId ? font / 5 : font / 16}
            className={picking ? undefined : 'foundation-hit'}
            pointerEvents={picking || !active ? 'none' : undefined}
            data-testid="plan-footing"
            data-nopan=""
            onClick={(e) => {
              e.stopPropagation();
              useFoundationNav.setState({ stripId: x.stripId, wallId: x.wallId });
            }}
          >
            <title>{strip.name}</title>
          </polygon>
        );
      })}
      {walls.map((v) => {
        const on = picking?.includes(v.id);
        return (
          <polygon
            key={v.id}
            points={path(v.outline)}
            fill={on ? '#0f766e' : picking ? '#cbd5e1' : 'none'}
            fillOpacity={0.75}
            stroke={on ? '#0f766e' : '#94a3b8'}
            strokeWidth={font / 16}
            strokeDasharray={picking ? undefined : `${font / 3} ${font / 4}`}
            pointerEvents={picking ? undefined : 'none'}
            className={picking ? 'foundation-hit' : undefined}
            data-testid="plan-wall"
            data-picked={on ? 'true' : undefined}
            data-nopan=""
            onClick={(e) => {
              e.stopPropagation();
              toggle(v.id);
            }}
          >
            <title>{t(`wallType.${p.walls[v.id]!.type}`)}</title>
          </polygon>
        );
      })}
      {wires.map((e) => (
        <line
          key={e.id}
          x1={e.a.x}
          y1={e.a.y}
          x2={e.b.x}
          y2={e.b.y}
          stroke="#15803d"
          strokeWidth={font / 4}
        />
      ))}
      {walls
        .filter((v) =>
          picking ? picking.includes(v.id) : names.get(stripId!)?.wallIds.includes(v.id),
        )
        .map((v) => {
          const mid = lerp(v.a, v.b, 0.5);
          return (
            <text
              key={v.id}
              x={mid.x}
              y={mid.y + font / 3}
              fontSize={font}
              textAnchor="middle"
              pointerEvents="none"
              stroke="#fff"
              strokeWidth={font / 5}
              paintOrder="stroke"
            >
              {(distance(v.a, v.b) / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} m
            </text>
          );
        })}
      {cut && !picking && (
        <g stroke="#b1006c" fill="#b1006c" pointerEvents="none" data-testid="plan-cut">
          <line
            x1={cut[0].x}
            y1={cut[0].y}
            x2={cut[1].x}
            y2={cut[1].y}
            strokeWidth={font / 10}
            strokeDasharray={`${font} ${font / 3} ${font / 6} ${font / 3}`}
          />
          {cut.map((q, i) => (
            <text
              key={i}
              x={Math.min(x1 + pad - font, Math.max(x0 - pad + font / 3, q.x + font / 3))}
              y={Math.min(y1 + pad - font / 3, Math.max(y0 - pad + font, q.y))}
              fontSize={font}
              stroke="none"
            >
              A
            </text>
          ))}
        </g>
      )}
    </svg>
  );
}
/** Šířka výkresu při 100 %, px. */
export const PLAN_PX = 900;
