import type { Project } from '@ed/core';
import { applyPlacement, pipeAssemblies, pipeCentre, radonReport } from '@ed/geometry';
import type { DrawingTranslate } from '../panel/drawing';
import type { Canvas } from './canvas';
import { type Context, type Step, extentOf, num, passageText } from './parts';

/** Odvětrání podloží: pole propustné vrstvy, cesty ven, prostupy a doklady. */
export function radonSteps({ p, t, tr, ghost }: Pick<Context, 'p' | 't' | 'tr' | 'ghost'>): Step[] {
  const all = pipeAssemblies(p).filter((a) => a.run.use === 'radon' && a.parts.length);
  if (!p.radon && !all.length) return [];
  const r = radonReport(p);
  const place = r.floorId ? p.floors[r.floorId]!.placement : null;
  const spots = r.regions.map((x) => ({
    x,
    centre: place ? applyPlacement(x.at, place) : x.at,
    name: r.fields.find((f) => f.field.id === x.fieldId)?.field.name ?? tr('radon.unnamed'),
    traps: x.traps.map((v) =>
      [
        { x: v.l0, y: v.v0 },
        { x: v.r0, y: v.v0 },
        { x: v.r1, y: v.v1 },
        { x: v.l1, y: v.v1 },
      ].map((k) => (place ? applyPlacement(k, place) : k)),
    ),
  }));
  const pipes = all.flatMap((a) =>
    a.parts.map((x) => {
      const world = (v: readonly number[]) =>
        applyPlacement({ x: v[0]!, y: v[1]! }, p.floors[a.run.floorId]!.placement);
      const drain = x.product.family === 'drain';
      return { x, drain, centre: world(pipeCentre(x)), ends: x.ends.map((e) => world(e.at)) };
    }),
  );
  const points = [
    ...spots.flatMap((x) => x.traps.flat()),
    ...pipes.flatMap((x) => [x.centre, ...x.ends]),
  ];
  const issue = (x: (typeof r.issues)[number]) => tr(`radon.issue.${x.code}`, radonValues(x, tr));
  return [
    {
      id: 'radon',
      title: t('title.radon'),
      open: [...new Set(r.issues.map(issue))],
      drawing: points.length
        ? {
            extent: extentOf(points),
            ...{ maxScale: 50, plan: true },
            draw: (c: Canvas) => {
              ghost(c);
              for (const x of spots) for (const v of x.traps) c.polygon(v, 'frame');
              for (const x of pipes)
                for (const e of x.ends) c.line([e, x.centre], x.drain ? 'wire' : 'bus');
              for (const x of pipes) c.label(x.centre, x.x.mark, { size: 2.2 });
              for (const x of spots) c.label(x.centre, x.name, { bold: true, size: 2.8 });
            },
          }
        : null,
      legend: [
        { text: t('legend.radonField'), stroke: 'frame' },
        { text: tr('pipework.family.drain'), stroke: 'wire' },
        { text: t('legend.radonSolid'), stroke: 'bus' },
      ],
      notes: [t('note.radon')],
      tables: [
        {
          title: t('table.radonFields', { n: r.connected, of: r.total }),
          cols: [
            { title: t('col.name'), width: 40 },
            { title: t('col.radonArea'), width: 20, right: true },
            { title: t('col.radonState'), width: 55 },
            { title: t('col.pieces'), width: 45 },
          ],
          rows: r.fields.map((x) => [
            x.field.name,
            x.areaM2 === null ? '–' : num(x.areaM2, 2),
            tr(`radon.state.${x.state}`),
            x.collectors.map((id) => r.collectors.find((c) => c.partId === id)!.mark).join(', ') ||
              '–',
          ]),
        },
        {
          title: t('table.radonBasis'),
          cols: [
            { title: t('col.item'), width: 60 },
            { title: t('col.note'), width: 100 },
          ],
          rows: radonBasisRows(p, r, tr),
        },
        {
          title: t('table.covering'),
          cols: [
            { title: '', width: 5, box: true },
            { title: t('col.check'), width: 70 },
            { title: t('col.note'), width: 70 },
          ],
          rows: [
            ...r.passages.map((x) => [
              '',
              t('check.passage', {
                mark: x.marks.join(' + '),
                where: tr(`pipework.clash.${x.clash.kind}`, { name: x.clash.other }),
              }),
              passageText(x.clash.passage),
            ]),
            ['', t('check.radonPhoto'), ''],
            ['', t('check.diary'), ''],
          ],
        },
      ],
    },
  ];
}
/** Datum v české podobě; prázdné zůstane prázdné. */
export const czDate = (iso: string) => iso && iso.split('-').reverse().map(Number).join('. ');
/** Hodnoty do vět nálezů odvětrání; společné s obrazovkou a MCP. */
export const radonValues = (
  x: { name: string; value?: number; limit?: number; gaps?: string[] },
  tr: DrawingTranslate,
) => ({
  name: ['aboveRoof', 'window', 'intake'].includes(x.name)
    ? tr(`radon.distance.${x.name}`)
    : /^\d{4}-\d\d-\d\d$/.test(x.name)
      ? czDate(x.name)
      : x.name,
  value: num(x.value ?? 0, 2),
  limit: num(x.limit ?? 0),
  gaps: (x.gaps ?? []).map((k) => tr(`radon.gap.${k}`)).join(', '),
});
/** Co je o soustavě doloženo: způsob ochrany, podklady, délky, ventilátor a doklady. */
export function radonBasisRows(
  p: Project,
  r: ReturnType<typeof radonReport>,
  tr: DrawingTranslate,
): [string, string][] {
  const v = p.radon;
  const none = tr('radon.unset');
  const text = (...x: (string | number | false | null | undefined)[]) =>
    x.filter(Boolean).join(' · ') || none;
  const { lengths, proof, records } = r;
  const fan = v?.fan;
  return [
    [tr('radon.mode'), v?.mode ? tr(`radon.modes.${v.mode}`) : none],
    [tr('radon.survey'), text(v && czDate(v.survey.date), v?.survey.author, v?.survey.source)],
    [tr('radon.design'), text(v?.design)],
    [
      tr('radon.lengths'),
      tr('radon.lengthsText', {
        drain: num(lengths.drainMm / 1000, 2),
        solid: num(lengths.solidMm / 1000, 2),
      }),
    ],
    [tr('radon.condensate'), text(v?.condensate)],
    ...(v?.mode === 'active'
      ? [
          [
            tr('radon.fan'),
            text(
              fan?.airflowM3h && `${num(fan.airflowM3h, 1)} m³/h`,
              fan?.pressurePa && `${num(fan.pressurePa, 1)} Pa`,
              fan?.source,
              fan?.deviceId && p.devices[fan.deviceId]?.label,
            ),
          ] as [string, string],
        ]
      : []),
    ...r.distances.map((x): [string, string] => [
      tr(`radon.distance.${x.kind}`),
      tr(x.ok === null ? 'radon.distanceOpen' : 'radon.distanceIs', {
        value: num(x.actualMm ?? 0),
        limit: num(x.minMm),
        source: [x.source, x.edition, x.scope].filter(Boolean).join(', '),
      }),
    ]),
    [tr('radon.effect'), tr(`radon.effects.${proof.effect}`)],
    ...records.map(({ record: x, mark, state }): [string, string] => [
      [tr(`radon.record.${x.kind}`), mark].filter(Boolean).join(' '),
      text(
        czDate(x.date),
        x.person,
        x.value !== null && `${num(x.value, 2)} ${x.unit}`,
        x.note,
        state !== 'valid' && tr(`radon.recordState.${state}`),
      ),
    ]),
  ];
}
