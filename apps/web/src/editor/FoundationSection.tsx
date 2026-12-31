import type { Id, Project } from '@ed/core';
import {
  type BuildingModel,
  type SectionRect,
  type Vec2,
  buildingSection,
  distance,
} from '@ed/geometry';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { showFoundationField, useFoundationNav } from '../foundationNav';
import { SOLID_COLORS } from './BuildingSection';

const BASE = ['footing', 'baseSlab', 'baseLayer'];
const mm = (v: number) => Math.round(v).toLocaleString('cs-CZ');
/** Výšková kóta v metrech nad ±0. */
const level = (v: number) =>
  (Math.round(v) < 0 ? '−' : Math.round(v) > 0 ? '+' : '±') +
  Math.abs(v / 1000).toLocaleString('cs-CZ', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });

/** Kótovaný svislý řez základy; klepnutí na kótu otevře její pole v panelu. */
export function FoundationSection(props: {
  project: Project;
  model: BuildingModel;
  cut: [Vec2, Vec2];
}) {
  const { t } = useTranslation();
  const { project: p, model, cut } = props;
  const stripId = useFoundationNav((s) => s.stripId);
  const all = useMemo(() => buildingSection(model, ...cut), [model, cut]);
  const base = all.filter((r) => BASE.includes(r.solid.kind));
  if (!base.length) return <p>{t('foundation.emptySection')}</p>;
  const f = p.foundation!;
  const strips = new Map(f.strips.map((s) => [s.id, s]));
  const stripOf = (r: SectionRect) => r.solid.id.split(':')[0] as Id;

  const width = distance(...cut);
  const levels = [
    ...base.flatMap((r) => [r.solid.z0, r.solid.z1]),
    0,
    ...(f.groundMm === null ? [] : [f.groundMm]),
  ];
  const low = Math.min(...levels);
  const high = Math.max(...levels);
  const font = Math.max(width / 42, (high - low) / 16);
  const [z0, z1] = [low - 4 * font, high + 3 * font];
  const left = 11 * font;
  const total = width + left + 11 * font;
  const y = (z: number) => z1 - z;

  // stejný pas rozdělený na díly je v řezu jeden obdélník
  const footings: { stripId: Id; from: number; to: number; z0: number; z1: number }[] = [];
  for (const r of base.filter((x) => x.solid.kind === 'footing').sort((a, b) => a.from - b.from)) {
    const id = stripOf(r);
    const old = footings.find((x) => x.stripId === id && r.from <= x.to + 1);
    if (old) old.to = Math.max(old.to, r.to);
    else
      footings.push({
        stripId: id,
        from: r.from,
        to: r.to,
        z0: r.solid.z0,
        z1: r.solid.z1,
      });
  }
  // kóty má vybraný pas v místě nejblíž středu řezu, bez výběru jeden pas od každého zadání
  const shown = new Map<Id, (typeof footings)[number]>();
  for (const x of footings) {
    if (stripId && strips.has(stripId) && x.stripId !== stripId) continue;
    const off = (v: typeof x) => Math.abs((v.from + v.to) / 2 - width / 2);
    const old = shown.get(x.stripId);
    if (!old || off(x) < off(old)) shown.set(x.stripId, x);
  }

  const dim = (
    field: string,
    text: string,
    label: string,
    at: { x: number; y: number; anchor?: 'start' | 'middle' | 'end' },
    line: [number, number, number, number] | null,
    go: Parameters<typeof showFoundationField>[1],
  ) => (
    <g
      key={field + (go?.stripId ?? '') + at.y}
      className="foundation-dim"
      role="button"
      tabIndex={0}
      aria-label={`${label}: ${text}`}
      data-testid={`dim-${field}`}
      onClick={(e) => {
        e.stopPropagation();
        showFoundationField(field, go);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        showFoundationField(field, go);
      }}
    >
      {line && <line x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]} strokeWidth={font / 12} />}
      <rect
        x={at.x - (at.anchor === 'middle' ? 4 * font : at.anchor === 'end' ? 8 * font : 0)}
        y={at.y - font}
        width={8 * font}
        height={1.4 * font}
        fill="transparent"
      />
      <text x={at.x} y={at.y} fontSize={font} textAnchor={at.anchor ?? 'start'}>
        {text}
      </text>
      <title>{label}</title>
    </g>
  );
  const plates = [
    ...(f.slab ? [{ kind: 'baseSlab', field: 'slab-thickness', step: 'slab' as const }] : []),
    ...(f.layers.length
      ? [{ kind: 'baseLayer', field: 'foundation-layers', step: 'gravel' as const }]
      : []),
  ].flatMap(({ kind, ...x }) => {
    const seen = new Set<number>();
    return base
      .filter((r) => r.solid.kind === kind && !seen.has(r.solid.z1) && seen.add(r.solid.z1))
      .map((r) => ({ ...x, solid: r.solid }));
  });
  return (
    <svg
      viewBox={`0 0 ${total} ${z1 - z0}`}
      role="group"
      aria-label={t('foundation.mode.section')}
      data-testid="foundation-section"
      onClick={() => useFoundationNav.setState({ stripId: null, wallId: null })}
    >
      <defs>
        <clipPath id="foundation-cut">
          <rect x={left} y={0} width={width} height={z1 - z0} />
        </clipPath>
      </defs>
      <g clipPath="url(#foundation-cut)">
        {all.map((r) => {
          const footing = r.solid.kind === 'footing';
          const mine = footing && stripOf(r) === stripId;
          return (
            <rect
              key={r.solid.id + r.from}
              x={left + r.from}
              y={y(r.solid.z1)}
              width={r.to - r.from}
              height={r.solid.z1 - r.solid.z0}
              fill={mine ? '#f2b8d6' : SOLID_COLORS[r.solid.kind]}
              fillOpacity={BASE.includes(r.solid.kind) ? 1 : 0.35}
              stroke={mine ? '#b1006c' : '#4b5f73'}
              strokeOpacity={BASE.includes(r.solid.kind) ? 1 : 0.35}
              strokeWidth={font / 14}
              className={footing ? 'foundation-hit' : undefined}
              data-testid={`cut-${r.solid.kind}`}
              onClick={(e) => {
                if (!footing) return;
                e.stopPropagation();
                const id = stripOf(r);
                useFoundationNav.setState({
                  stripId: id,
                  wallId: r.solid.sourceId,
                  step: strips.get(id)?.blocks ? 'blocks' : 'strips',
                });
              }}
            >
              <title>{r.solid.name || t(`space.kind.${r.solid.kind}`)}</title>
            </rect>
          );
        })}
      </g>
      <line
        x1={left - font}
        x2={left + width + font}
        y1={y(0)}
        y2={y(0)}
        stroke="#0061b0"
        strokeWidth={font / 14}
        strokeDasharray={`${font} ${font / 2}`}
      />
      <text x={left + width + 1.2 * font} y={y(0) - font / 3} fontSize={font} fill="#0061b0">
        ±0,000
      </text>
      {f.groundMm !== null &&
        dim(
          'foundation-ground',
          level(f.groundMm),
          t('foundation.field.groundMm'),
          { x: left + width + 1.2 * font, y: y(f.groundMm) + font },
          [left - font, y(f.groundMm), left + width + font, y(f.groundMm)],
          { step: 'strips', stripId: null },
        )}
      {plates.map(({ field, step, solid }) =>
        dim(
          field,
          `${mm(solid.z1 - solid.z0)} mm`,
          solid.name || t('foundation.slab'),
          { x: left - 1.5 * font, y: y((solid.z0 + solid.z1) / 2) + font / 3, anchor: 'end' },
          [left - font, y(solid.z1), left - font, y(solid.z0)],
          { step, stripId: null },
        ),
      )}
      {[...shown.values()].flatMap((x) => {
        const strip = strips.get(x.stripId)!;
        const go = {
          step: strip.blocks ? ('blocks' as const) : ('strips' as const),
          stripId: x.stripId,
        };
        const [a, b] = [left + x.from, left + x.to];
        return [
          dim(
            'strip-heightMm',
            `${mm(strip.heightMm)} mm`,
            `${strip.name}: ${t('foundation.field.heightMm')}`,
            { x: b + font, y: y((x.z0 + x.z1) / 2) + font / 3 },
            [b + font / 2, y(x.z1), b + font / 2, y(x.z0)],
            go,
          ),
          dim(
            'strip-widthMm',
            `${mm(strip.widthMm)} mm`,
            `${strip.name}: ${t('foundation.field.widthMm')}`,
            { x: (a + b) / 2, y: y(x.z0) + 2 * font, anchor: 'middle' },
            [a, y(x.z0) + font / 2, b, y(x.z0) + font / 2],
            go,
          ),
          dim(
            'strip-top',
            level(x.z1),
            `${strip.name}: ${t('foundation.field.topMm')}`,
            { x: a - font / 2, y: y(x.z1) + font, anchor: 'end' },
            [a - 4 * font, y(x.z1), a, y(x.z1)],
            go,
          ),
          dim(
            'strip-bottom',
            level(x.z0),
            `${strip.name}: ${t('foundation.field.bottomMm')}`,
            { x: a - font / 2, y: y(x.z0) - font / 3, anchor: 'end' },
            [a - 4 * font, y(x.z0), a, y(x.z0)],
            go,
          ),
        ];
      })}
    </svg>
  );
}
