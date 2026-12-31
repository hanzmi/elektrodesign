import type { Project } from '@ed/core';
import type { BomLineSource, FoundationMarks, ReportFact, ReportRow } from '@ed/electrical';
import type { TFunction } from 'i18next';

/** Texty základů společné pro obrazovku, sešit a montážní listy. */
export const fmt = (n: number, digits = 3) =>
  n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Skupiny řádků výkazu; uzemnění jsou řádky mimo stavební. */
export const REPORT_KINDS = [
  'concrete',
  'blocks',
  'rebar',
  'mesh',
  'layer',
  'earthing',
  'pipe',
  'work',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const reportKind = ({ line: { spec } }: ReportRow): ReportKind =>
  spec.group === 'work'
    ? 'work'
    : spec.group === 'pipePart'
      ? 'pipe'
      : spec.group !== 'foundation'
        ? 'earthing'
        : spec.kind === 'sheet'
          ? 'mesh'
          : spec.kind;

export const factText = (f: ReportFact, t: TFunction) =>
  t(
    `foundation.report.fact.${f.key}`,
    Object.fromEntries(
      Object.entries(f.values).map(([k, v]) => [k, typeof v === 'number' ? fmt(v) : v]),
    ),
  );

/** Část základů, ze které množství je, se značkou jako ve výkresu. */
export function partName(
  p: Project,
  { part, label, at }: BomLineSource,
  marks: FoundationMarks,
  t: TFunction,
): string {
  const { kind, id, stage } = part!;
  const f = p.foundation;
  const name =
    id && kind === 'strip'
      ? [marks.strip(id), f?.strips.find((x) => x.id === id)?.name]
      : id && kind === 'blocks'
        ? [marks.wall(id)]
        : kind === 'rebar' || kind === 'pipe'
          ? [label]
          : id && kind === 'mesh'
            ? [marks.mesh(id), f?.meshes.find((x) => x.id === id)?.name]
            : kind === 'earthing' && at.kind === 'routeEdge'
              ? [p.routeEdges[at.id] && p.routes[p.routeEdges[at.id]!.routeId]?.label]
              : [];
  return [
    t(`foundation.report.part.${kind}`),
    ...name,
    stage && t('foundation.orders.stage', { n: stage }),
  ]
    .filter(Boolean)
    .join(' · ');
}
