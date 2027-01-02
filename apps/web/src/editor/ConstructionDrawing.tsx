import type { Construction, ConstructionLayer } from '@ed/core';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { LookPatterns, lookFill } from './layer-looks';

type Shown = ConstructionLayer & { n: number; size: number };
const num = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });

/**
 * Tloušťky v kresbě: poměr drží, jen tenké vrstvy mají nejmenší viditelnou šířku. Čísla vrstev
 * odpovídají pořadí v tabulce.
 */
function shown(c: Construction, total: number): Shown[] {
  const rows = c.layers.map((l, i) => ({ ...l, n: i + 1 })).filter((l) => l.thicknessMm > 0);
  const mm = rows.reduce((s, l) => s + l.thicknessMm, 0) || 1;
  return rows.map((l) => ({ ...l, size: Math.max(5, (l.thicknessMm / mm) * total) }));
}
/** Čísla vedle sebe, aby se u tenkých vrstev nepřekrývala. */
function spread(centres: number[], gap: number): number[] {
  const out: number[] = [];
  for (const c of centres) out.push(Math.max(c, (out.at(-1) ?? -Infinity) + gap));
  return out;
}

/** Řez skladbou: stěna ve svislém řezu zleva zevnitř, ostatní shora dolů. */
export function ConstructionSection({ construction: c }: { construction: Construction }) {
  const { t } = useTranslation();
  const prefix = useId().replaceAll(':', '');
  const wall = c.kind === 'wall';
  const list = shown(c, 230);
  // strop a střecha jsou zadané od podhledu nahoru, kreslí se shora
  const rows = c.kind === 'ceiling' || c.kind === 'roof' ? [...list].reverse() : list;
  const total = rows.reduce((s, l) => s + l.size, 0);
  let at = 0;
  const placed = rows.map((l) => ({ ...l, at: (at += l.size) - l.size }));
  const marks = spread(
    placed.map((l) => l.at + l.size / 2),
    17,
  );
  const length = Math.max(total, (marks.at(-1) ?? 0) + 10);
  const [x0, y0, depth] = wall ? [60, 14, 150] : [14, 24, 190];
  const ends = wall
    ? [t('construction.inside'), t('construction.outside')]
    : c.kind === 'floor'
      ? [t('construction.surface'), '']
      : [t('construction.top'), t('construction.inside')];
  return (
    <svg
      viewBox={wall ? `0 0 ${length + 130} 215` : `0 0 265 ${length + 50}`}
      role="img"
      aria-label={t('construction.section')}
      data-testid="construction-section"
    >
      <LookPatterns prefix={prefix} size={12} />
      {placed.map((l, i) => {
        const mark = marks[i]!;
        const middle = l.at + l.size / 2;
        return (
          <g key={l.n}>
            <rect
              {...(wall
                ? { x: x0 + l.at, y: y0, width: l.size, height: depth }
                : { x: x0, y: y0 + l.at, width: depth, height: l.size })}
              fill={lookFill(prefix, l.look)}
              stroke="#33475b"
              strokeWidth={0.8}
            >
              <title>{`${l.n}. ${l.name} · ${num(l.thicknessMm)} mm`}</title>
            </rect>
            <path
              d={
                wall
                  ? `M${x0 + middle} ${y0 + depth}L${x0 + mark} ${y0 + depth + 16}`
                  : `M${x0 + depth} ${y0 + middle}L${x0 + depth + 16} ${y0 + mark}`
              }
              stroke="#33475b"
              strokeWidth={0.8}
            />
            <text
              {...(wall
                ? { x: x0 + mark, y: y0 + depth + 28, textAnchor: 'middle' }
                : { x: x0 + depth + 20, y: y0 + mark + 4 })}
              fontSize={12}
            >
              {l.n}
            </text>
          </g>
        );
      })}
      <g fontSize={11} fill="#4d636f">
        {wall ? (
          <>
            <text x={x0 - 6} y={y0 + 12} textAnchor="end">
              {ends[0]}
            </text>
            <text x={x0 + total + 6} y={y0 + 12}>
              {ends[1]}
            </text>
          </>
        ) : (
          <>
            <text x={x0} y={y0 - 8}>
              {ends[0]}
            </text>
            <text x={x0} y={y0 + total + 16}>
              {ends[1]}
            </text>
          </>
        )}
      </g>
    </svg>
  );
}

type P3 = [number, number, number];
/** Prostorový pohled s odkrytými vrstvami: každá další je o kus kratší, aby byla vidět ta pod ní. */
export function ConstructionLayers3D({ construction: c }: { construction: Construction }) {
  const { t } = useTranslation();
  const prefix = useId().replaceAll(':', '');
  const wall = c.kind === 'wall';
  const list = shown(c, 120);
  // kreslí se od nejvzdálenější vrstvy: stěna zevnitř, vodorovné konstrukce odspodu
  const rows = c.kind === 'floor' ? [...list].reverse() : list;
  const step = Math.min(34, 230 / Math.max(1, rows.length));
  const length = 70 + step * rows.length;
  const size = 130;
  // šikmé promítání: druhá osa jde u stěny k pozorovateli, u podlahy od něj
  const at = ([x, y, z]: P3): [number, number] =>
    wall ? [x - y * 0.55, -z + y * 0.4] : [x + y * 0.55, -z - y * 0.35];
  let from = 0;
  const faces = rows.flatMap((l, i) => {
    const [a, b] = [from, (from += l.size)];
    const right = length - i * step;
    const box = (x: number, s: number, d: number): P3 => (wall ? [x, d, s] : [x, s, d]);
    const quad = (points: P3[]) => points.map((q) => at(q));
    const front = wall
      ? [box(0, 0, b), box(right, 0, b), box(right, size, b), box(0, size, b)]
      : [box(0, 0, a), box(right, 0, a), box(right, 0, b), box(0, 0, b)];
    const top = wall
      ? [box(0, size, a), box(right, size, a), box(right, size, b), box(0, size, b)]
      : [box(0, 0, b), box(right, 0, b), box(right, size, b), box(0, size, b)];
    const side = [box(right, 0, a), box(right, size, a), box(right, size, b), box(right, 0, b)];
    return [
      { l, shade: 0.16, points: quad(side) },
      { l, shade: wall ? 0 : 0.08, points: quad(front) },
      { l, shade: wall ? 0.06 : 0, points: quad(top) },
    ];
  });
  const all = faces.flatMap((f) => f.points);
  const [xs, ys] = [all.map((q) => q[0]), all.map((q) => q[1])];
  const [x, y] = [Math.min(...xs) - 6, Math.min(...ys) - 6];
  const view = [x, y, Math.max(...xs) - x + 6, Math.max(...ys) - y + 6];
  const path = (q: [number, number][]) => q.map((v) => v.join()).join(' ');
  return (
    <svg
      viewBox={all.length ? view.join(' ') : '0 0 1 1'}
      role="img"
      aria-label={t('construction.view3d')}
      data-testid="construction-3d"
    >
      <LookPatterns prefix={prefix} size={12} />
      {faces.map(({ l, shade, points }, i) => (
        <g key={i} strokeLinejoin="round">
          <polygon
            points={path(points)}
            fill={lookFill(prefix, l.look)}
            stroke="#33475b"
            strokeWidth={0.8}
          />
          {shade > 0 && <polygon points={path(points)} fill="#082d3b" fillOpacity={shade} />}
          <title>{`${l.n}. ${l.name} · ${num(l.thicknessMm)} mm`}</title>
        </g>
      ))}
    </svg>
  );
}
