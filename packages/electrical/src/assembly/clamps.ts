import type { EarthRuleOrigin } from '@ed/core';
import { type EarthJoint, earthingNetwork, protectionNames } from '@ed/services';
import { type ClampRole, type ClampShape, clampDrawing, hatchLines } from '../earth-clamp-drawing';
import type { DrawingStroke, DrawingTranslate } from '../panel/drawing';
import type { Canvas } from './canvas';
import { type Context, type Step, num } from './parts';
import { czDate } from './radon';

const LOOK: Record<ClampRole, { stroke: DrawingStroke; fill?: DrawingStroke; hatch?: 1 | -1 }> = {
  base: { stroke: 'frame', fill: 'mask', hatch: 1 },
  over: { stroke: 'frame', fill: 'mask', hatch: -1 },
  bare: { stroke: 'frame', fill: 'mask', hatch: -1 },
  insulated: { stroke: 'frame', fill: 'shadeDark' },
  unset: { stroke: 'frame', fill: 'mask' },
  contact: { stroke: 'frame', fill: 'mask' },
  sleeve: { stroke: 'wire' },
  guard: { stroke: 'wire' },
  clamp: { stroke: 'bus' },
  missing: { stroke: 'route' },
  loose: { stroke: 'n' },
  protect: { stroke: 'pe' },
};

/** Věty o svorkách jednoho spoje, stejné na listu, v aplikaci i v tabulce. */
export function clampFacts(j: EarthJoint, tr: DrawingTranslate): string[] {
  const c = j.clamps;
  if (!c.planned) return [];
  return [
    c.missing.length
      ? tr('earthwork.clamps.some', { n: c.fitted, of: c.planned, list: c.missing.join(', ') })
      : tr('earthwork.clamps.all', { n: c.fitted }),
    ...c.out.map((x) => tr(`earthwork.clamps.out.${x.side}`, { mark: x.mark, mm: num(x.byMm, 1) })),
    ...c.overlaps.map((x) =>
      tr('earthwork.clamps.overlap', { a: x.a, b: x.b, mm: num(x.byMm, 1) }),
    ),
    ...c.wide.map((x) =>
      tr('earthwork.clamps.wide', {
        ...{ name: x.material, mm: num(x.widthMm, 1) },
        ...{ max: num(x.maxMm, 1), by: num(x.byMm, 1) },
      }),
    ),
    ...c.outside.map((x) =>
      tr(x.want ? `earthwork.clamps.outside.${x.what}` : 'earthwork.clamps.outside.none', {
        ...{ name: x.material, mm: num(x.haveMm, 1) },
        min: x.want?.min == null ? '–' : num(x.want.min, 1),
        max: x.want?.max == null ? '–' : num(x.want.max, 1),
      }),
    ),
    ...(c.fits ? [tr('earthwork.clamps.fits')] : []),
    ...c.unknown.map((k) => tr(`earthwork.clamps.unknown.${k}`)),
  ];
}
/** Výsledky pravidel po položkách; norma je vždy zvlášť. */
export function ruleFacts(j: EarthJoint, tr: DrawingTranslate): string[] {
  const { results, conflict, norm, idle } = j.rules;
  const origin = (k: EarthRuleOrigin) => tr(`earthwork.rules.origins.${k}`);
  return [
    ...results.map((x) => {
      const values = { who: origin(x.origin), want: num(x.want, 1), have: num(x.have ?? 0, 1) };
      const text =
        x.state === 'unknown'
          ? tr(`earthwork.rules.unknown.${x.param}`, values)
          : tr(`earthwork.rules.result.${x.param}`, values);
      return `${text} · ${tr(`earthwork.rules.state.${x.state}`)}${
        x.level === 'must' ? '' : ` (${tr(`earthwork.rules.levels.${x.level}`)})`
      }`;
    }),
    ...(conflict.length
      ? [
          tr('earthwork.rules.conflict', {
            list: conflict.map((x) => `${origin(x.origin)} ${num(x.value)} ks`).join(', '),
          }),
        ]
      : []),
    ...idle.map((x) =>
      tr('earthwork.rules.idle', {
        name: x.name,
        list: x.gaps.map((k) => tr(`earthwork.rules.gap.${k}`)).join(', '),
      }),
    ),
    tr(`earthwork.rules.norm.${norm}`),
  ];
}

/** Zvětšený detail spojů. Spoje se stejnou geometrií mají jeden list se společným seznamem. */
export function clampSteps({ p, t, tr, marks }: Pick<Context, 'p' | 't' | 'tr' | 'marks'>): Step[] {
  const groups = new Map<string, EarthJoint[]>();
  for (const j of earthingNetwork(p).joints) {
    if (!j.detail) continue;
    const d = clampDrawing(p, j.nodeId)!;
    const key = JSON.stringify([
      j.kind,
      j.detail.id,
      d.shapes,
      d.dims,
      d.schematic,
      ruleFacts(j, tr),
    ]);
    groups.set(key, [...(groups.get(key) ?? []), j]);
  }
  const rules = p.earthwork?.rules ?? [];
  return [...groups.values()].map((list, i): Step => {
    const [j] = list as [EarthJoint];
    const d = clampDrawing(p, j.nodeId)!;
    // půdorys pod nárysem, mezi nimi místo na kóty
    const below = d.front.y1 + 75 - d.top.y0;
    const at = (s: ClampShape) =>
      s.view === 'top' ? { ...s, y0: s.y0 + below, y1: s.y1 + below } : s;
    const names = list.map((x) => marks.joint(x.nodeId)).join(', ');
    const { clamp, protection } = j.detail!;
    const used = new Set(j.rules.results.map((x) => x.ruleId));
    return {
      id: `earthing-joint-${i + 1}`,
      title: t('title.clamps', { marks: names, kind: tr(`earthwork.kind.${j.kind}`) }),
      open: [...new Set(j.issues.map((k) => tr(`earthwork.issue.${k}`)))],
      drawing: {
        extent: { x0: d.x0, x1: d.x1, y0: d.front.y0, y1: d.top.y1 + below },
        ...{ minScale: 1, maxScale: 5, plan: false },
        draw: (c: Canvas) => {
          for (const s of d.shapes.map(at)) {
            const look = LOOK[s.role];
            const pts = [
              { x: s.x0, y: s.y0 },
              { x: s.x1, y: s.y0 },
              { x: s.x1, y: s.y1 },
              { x: s.x0, y: s.y1 },
            ];
            c.polygon(pts, look.stroke, look.fill);
            if (look.hatch) for (const v of hatchLines(s, look.hatch, 12)) c.line(v, 'hidden');
          }
          const y = d.front.y1;
          for (const x of d.dims)
            c.dim({ x: x.x0, y }, { x: x.x1, y }, `${x.wrong ? '⚠ ' : ''}${num(x.mm, 1)}`, {
              x: x.x0,
              y: y - 100,
            });
          for (const s of d.shapes.map(at)) {
            const mid = { x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 };
            if (s.mark && s.id.includes('clamp:')) c.label(mid, s.mark, { bold: true });
            else if (s.view === 'front' && s.role === 'base')
              c.label({ x: s.x0 + 25, y: mid.y }, s.text ?? '');
            else if (s.view === 'front' && s.role === 'over')
              c.label({ x: Math.min(s.x1, d.x1) - 20, y: mid.y }, s.text ?? '');
            else if (s.view === 'front' && s.mm !== undefined && s.role !== 'protect')
              c.label(
                mid,
                [s.text, tr(`earthwork.clamps.role.${s.role}`), `${num(s.mm)} mm`]
                  .filter(Boolean)
                  .join(' · '),
              );
          }
        },
      },
      legend: [
        { text: tr('earthwork.clamps.role.clamp'), stroke: 'bus' },
        ...(j.clamps.missing.length
          ? [{ text: tr('earthwork.clamps.role.missing'), stroke: 'route' as const }]
          : []),
        ...(protection.kind === 'product'
          ? [
              {
                text: `${tr('earthwork.clamps.role.protect')}: ${protectionNames(j.detail)}`,
                stroke: 'pe' as const,
              },
            ]
          : []),
      ],
      notes: [
        t('note.clamps'),
        ...d.schematic.map((k) => tr(`earthwork.clamps.schematic.${k}`)),
        ...clampFacts(j, tr),
        ...ruleFacts(j, tr),
      ],
      tables: [
        {
          title: t('table.clamps'),
          cols: [
            { title: t('col.mark'), width: 14 },
            { title: t('col.clamp'), width: 40 },
            { title: t('col.axisFrom'), width: 22, right: true },
            { title: t('col.fromStart'), width: 22, right: true },
            { title: t('col.toEnd'), width: 22, right: true },
            { title: t('col.state'), width: 24 },
          ],
          rows: list.flatMap((x) =>
            x.clamps.bodies.map((v) => [
              `${marks.joint(x.nodeId)}-${v.mark}`,
              [clamp!.name, clamp!.code].filter(Boolean).join(' '),
              ...[v.axisMm, v.startMm, v.endMm].map((k) => (k === null ? '–' : num(k, 1))),
              tr(`earthwork.clamps.${v.fitted ? 'on' : 'off'}`),
            ]),
          ),
        },
        ...(used.size
          ? [
              {
                title: t('table.rules'),
                cols: [
                  { title: t('col.origin'), width: 24 },
                  { title: t('col.name'), width: 40 },
                  { title: t('col.source'), width: 80 },
                ],
                rows: rules
                  .filter((r) => used.has(r.id))
                  .map((r) => [
                    tr(`earthwork.rules.origins.${r.origin}`),
                    r.name,
                    ruleSource(r, tr) || tr('earthwork.rules.noSource'),
                  ]),
              },
            ]
          : []),
      ],
    };
  });
}
/** Podklad pravidla v jedné větě. */
export const ruleSource = (
  { source: s }: NonNullable<Context['p']['earthwork']>['rules'][number],
  tr: DrawingTranslate,
): string =>
  [
    [s.document, s.edition, s.changes].filter(Boolean).join(', '),
    s.article && tr('earthwork.rules.article', { v: s.article }),
    s.scope,
    (s.author || s.verifiedOn) &&
      tr('earthwork.rules.verified', { who: s.author || '?', on: czDate(s.verifiedOn) || '?' }),
  ]
    .filter(Boolean)
    .join(' · ');
