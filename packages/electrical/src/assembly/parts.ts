import type { Id, PipePassage, Point, Project } from '@ed/core';
import {
  type LaidBlock,
  applyPlacement,
  blockFill,
  blockLayout,
  boxPolygon,
  cutsOf,
  foundationBlocks,
  foundationMeshes,
  foundationOrders,
  foundationPlan,
  foundationRebar,
  foundationTakeoff,
  meshToPlan,
  pieceBox,
  pipeAssemblies,
  pipeBill,
  pipeCentre,
  pipeClashes,
  pipeProfiles,
  radonReport,
  supplyOf,
} from '@ed/geometry';
import { type EarthPoint, earthingNetwork, protectionNames } from '@ed/services';
import { earthMaterials, earthingCut } from '../earthing-cut';
import { earthLeads } from '../earthing-leads';
import { type FoundationMarks, foundationMarks, rebarPlaces } from '../foundation-marks';
import { foundationReport } from '../foundation-report';
import type { DrawingTranslate } from '../panel/drawing';
import type { FoundationPart } from '../project-bom';
import type { Canvas, Rect } from './canvas';
import type { SheetGroup } from './groups';
import { clampSteps } from './clamps';
import { radonSteps } from './radon';
import type { AssemblyPart, AssemblyTable } from './sheets';

export interface AssemblyFilter {
  /** null = všechny části. */
  groups: readonly SheetGroup[] | null;
  /** Číslo etapy, 'none' = části bez etapy, null = vše. */
  stage: number | 'none' | null;
}
export interface AssemblyStep extends AssemblyPart {
  group: SheetGroup;
}

export type Step = Omit<AssemblyStep, 'group'>;

const KIND: Record<FoundationPart['kind'], SheetGroup | null> = {
  strip: 'strips',
  rebar: 'bars',
  blocks: 'blocks',
  layer: 'layers',
  slab: 'slab',
  mesh: 'mesh',
  earthing: 'earthing',
  excavation: null,
  pipe: 'pipes',
};
export const extentOf = (points: readonly Point[]): Rect => {
  let r: Rect = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const { x, y } of points)
    r = {
      ...{ x0: Math.min(r.x0, x), y0: Math.min(r.y0, y) },
      ...{ x1: Math.max(r.x1, x), y1: Math.max(r.y1, y) },
    };
  return r;
};
const centerOf = (points: readonly Point[]): Point => {
  const r = extentOf(points);
  return { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
};
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const num = (v: number, digits = 0) =>
  v.toLocaleString('cs-CZ', { maximumFractionDigits: digits }).replace('-', '−');
const box = (x0: number, z0: number, x1: number, z1: number): Point[] => [
  { x: x0, y: -z0 },
  { x: x1, y: -z0 },
  { x: x1, y: -z1 },
  { x: x0, y: -z1 },
];
const levelText = (z: number) => `${z > 0 ? '+' : z < 0 ? '−' : '±'}${num(Math.abs(z), 1)}`;
/** Etapa i u nezadané, aby řazení i výběr byly stejné všude. */
const inStage = (f: AssemblyFilter, stage: number | null) =>
  f.stage === null || (stage ?? 'none') === f.stage;

export interface Context {
  p: Project;
  f: AssemblyFilter;
  tr: DrawingTranslate;
  t: (key: string, v?: Record<string, unknown>) => string;
  marks: FoundationMarks;
  plan: ReturnType<typeof foundationPlan>;
  open: (group: SheetGroup) => string[];
  stageOf: (n: number | null) => string;
  /** Obrysy pasů slabě pod jinou částí. */
  ghost: (c: Canvas) => void;
}

/** Obrysy celku do přehledu výřezu. */
export function assemblyOutline(p: Project): Point[][] {
  const plan = foundationPlan(p);
  const strips = plan.pieces.map((x) => x.polygon);
  if (strips.length) return strips;
  if (plan.polygons.length) return plan.polygons;
  return plan.blockWalls.flatMap((x) => x.polygons);
}

/** Montážní podklady po částech v pořadí stavby. Kreslí jen to, co spočítaly plány. */
export function assemblyParts(
  p: Project,
  filter: AssemblyFilter,
  tr: DrawingTranslate,
): AssemblyStep[] {
  const plan = foundationPlan(p);
  const rows = foundationReport(p).rows;
  const outline = plan.pieces.map((x) => x.polygon);
  const ctx: Context = {
    ...{ p, f: filter, tr, plan, marks: foundationMarks(p) },
    t: (key, v) => tr(`foundation.assembly.${key}`, v),
    open: (group) => [
      ...new Set(
        rows
          .filter(({ line }) =>
            line.sources.some((s) => s.part && KIND[s.part.kind] === group && s.qty > 0),
          )
          .flatMap((x) => x.gaps)
          .filter((g) => g !== 'price')
          .map((g) => tr(`foundation.report.gap.${g}`)),
      ),
    ],
    stageOf: (n) => (n === null ? '–' : String(n)),
    ghost: (c) => {
      for (const poly of outline) c.polygon(poly, 'hidden');
    },
  };
  const build: Record<SheetGroup, (c: Context) => Step[]> = {
    ...{ strips, bars, blocks, layers, slab, mesh, earthing, pipes },
  };
  // pořadí na stavbě: zemnič do výkopu, pasy, výztuž, tvárnice, potrubí, štěrk, síť a deska
  const order: SheetGroup[] = [
    ...(['earthing', 'strips', 'bars', 'blocks', 'pipes', 'layers', 'mesh', 'slab'] as const),
  ];
  return order
    .filter((g) => !filter.groups || filter.groups.includes(g))
    .flatMap((group) => build[group](ctx).map((x) => ({ ...x, group })));
}

function strips({ p, f, t, plan, marks, open, stageOf }: Context): Step[] {
  const all = foundationTakeoff(p).strips.flatMap(({ strip, runs }) =>
    runs.map((run) => ({ strip, run, mark: marks.run(strip.id, run.id) })),
  );
  const own = all.filter((x) => inStage(f, x.run.stage));
  if (!own.length) return [];
  const key = (stripId: Id, runId: Id) => `${stripId}/${runId}`;
  const picked = new Set(own.map((x) => key(x.strip.id, x.run.id)));
  const pieces = plan.pieces.map((x) => ({ ...x, on: picked.has(key(x.stripId, x.runId)) }));
  const lines = plan.runs.filter((x) => picked.has(key(x.stripId, x.id)));
  const points = pieces.filter((x) => x.on).flatMap((x) => x.polygon);
  const middle = centerOf(points);
  const walls = foundationTakeoff(p).blockWalls;
  // stejný průřez jednou, s výčtem úseků
  const sections = new Map<string, typeof own>();
  for (const x of own) {
    const { widthMm, topMm, bottomMm } = x.run;
    const wall = walls.find(
      ({ wall: { place } }) =>
        place.kind === 'strip' && place.stripId === x.strip.id && place.runId === x.run.id,
    );
    const id = [widthMm, topMm, bottomMm, x.strip.concrete, wall?.topMm, wall?.sides?.left].join();
    sections.set(id, [...(sections.get(id) ?? []), x]);
  }
  const cuts = [...sections.values()];
  const table: AssemblyTable = {
    title: t('table.runs'),
    cols: [
      { title: t('col.mark'), width: 10 },
      { title: t('col.name'), width: 24 },
      { title: t('col.stage'), width: 9 },
      { title: t('col.axis'), width: 13, right: true },
      { title: t('col.size'), width: 16, right: true },
      { title: t('col.bottom'), width: 13, right: true },
      { title: t('col.top'), width: 13, right: true },
      { title: t('col.concrete'), width: 14 },
      { title: t('col.volume'), width: 13, right: true },
      { title: t('col.formwork'), width: 13, right: true },
    ],
    rows: own.map(({ strip, run, mark }) => [
      ...[mark, strip.name, stageOf(run.stage), num(run.axisM * 1000, 1)],
      ...[`${num(run.widthMm)} × ${num(run.heightMm)}`, levelText(run.bottomMm)],
      ...[levelText(run.topMm), strip.concrete || '–'],
      strip.blocks ? '–' : num(run.volumeM3, 3),
      run.formworkM2 === null ? '–' : num(run.formworkM2, 2),
    ]),
  };
  const out: Step[] = [
    {
      id: 'strips',
      title: t('title.strips'),
      open: open('strips'),
      drawing: {
        extent: extentOf(points),
        maxScale: 100,
        plan: true,
        draw: (c) => {
          for (const x of pieces)
            c.polygon(x.polygon, x.on ? 'frame' : 'hidden', x.on ? 'shade' : undefined);
          for (const x of lines) c.line([x.a, x.b], 'hidden');
          for (const x of lines)
            c.label(mid(x.a, x.b), marks.run(x.stripId, x.id), { bold: true, size: 2.8 });
          for (const x of lines) c.dim(x.a, x.b, num(x.axisM * 1000, 1), middle);
        },
      },
      legend: [
        { text: t('legend.strip'), stroke: 'frame', fill: 'shade' },
        { text: t('legend.axis'), stroke: 'hidden' },
      ],
      notes: [t('note.strips')],
      tables: [table],
    },
  ];
  // příčné řezy vedle sebe
  const gap = 1600;
  const spots = cuts.map((x, i) => ({ list: x, x: i * (gap + 1200), run: x[0]!.run }));
  const drawn = spots.map(({ list, x, run }, i) => {
    const wall = walls.find(
      ({ wall: { place } }) =>
        place.kind === 'strip' && place.stripId === run.stripId && place.runId === run.id,
    );
    const left = x - run.widthMm / 2;
    return {
      name: String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : ''),
      ...{ list, run, wall },
      foot: box(left, run.bottomMm, left + run.widthMm, run.topMm),
      block:
        wall &&
        box(
          left + (wall.sides?.left ?? 0),
          wall.firstMm,
          left + (wall.sides?.left ?? 0) + wall.type.widthMm,
          wall.topMm,
        ),
    };
  });
  out.push({
    id: 'strips-sections',
    title: t('title.sections'),
    open: [],
    drawing: {
      extent: extentOf(drawn.flatMap((x) => [...x.foot, ...(x.block ?? [])])),
      maxScale: 25,
      plan: false,
      draw: (c) => {
        for (const x of drawn) {
          c.polygon(x.foot, 'frame', 'shade');
          if (x.block) c.polygon(x.block, 'frame', 'shadeDark');
          const [a, b, d] = [x.foot[0]!, x.foot[1]!, x.foot[2]!];
          const inner = centerOf(x.foot);
          c.label(inner, x.name, { bold: true, size: 3.5 });
          c.dim(a, b, num(x.run.widthMm), inner);
          c.dim(b, d, num(x.run.heightMm), inner);
          if (x.block) {
            const [e, g, h] = [x.block[0]!, x.block[1]!, x.block[2]!];
            c.dim(g, h, num(-h.y + g.y), centerOf(x.block));
            c.label(mid({ x: e.x, y: h.y }, h), levelText(-h.y));
          }
          c.label(a, levelText(x.run.bottomMm));
          c.label({ x: a.x, y: d.y }, levelText(x.run.topMm));
        }
      },
    },
    legend: [
      { text: t('legend.strip'), stroke: 'frame', fill: 'shade' },
      ...(drawn.some((x) => x.block)
        ? [{ text: t('legend.blockWall'), stroke: 'frame' as const, fill: 'shadeDark' as const }]
        : []),
    ],
    notes: [t('note.sections')],
    tables: [
      {
        title: t('table.sections'),
        cols: [
          { title: t('col.section'), width: 10 },
          { title: t('col.runs'), width: 60 },
          { title: t('col.size'), width: 18, right: true },
          { title: t('col.bottom'), width: 14, right: true },
          { title: t('col.top'), width: 14, right: true },
        ],
        rows: drawn.map((x) => [
          ...[x.name, x.list.map((v) => v.mark).join(', ')],
          ...[`${num(x.run.widthMm)} × ${num(x.run.heightMm)}`, levelText(x.run.bottomMm)],
          levelText(x.run.topMm),
        ]),
      },
    ],
  });
  // podélný profil jen u pasu se stupni
  for (const { strip, runs } of foundationTakeoff(p).strips) {
    const list = runs.filter((x) => inStage(f, x.stage));
    if (new Set(list.map((x) => `${x.topMm}/${x.bottomMm}`)).size < 2) continue;
    let x = 0;
    const parts = list.map((run) => {
      const from = x;
      x += run.axisM * 1000;
      return { run, poly: box(from, run.bottomMm, x, run.topMm) };
    });
    out.push({
      id: `strips-profile-${strip.id}`,
      title: t('title.profile', { mark: marks.strip(strip.id), name: strip.name }),
      open: [],
      drawing: {
        extent: extentOf(parts.flatMap((v) => v.poly)),
        maxScale: 100,
        plan: false,
        marks: plan.runs.filter((v) => v.stripId === strip.id).map(({ a, b }) => ({ a, b })),
        draw: (c) => {
          for (const { run, poly } of parts) {
            const inner = centerOf(poly);
            c.polygon(poly, 'frame', 'shade');
            c.label(inner, marks.run(strip.id, run.id), { bold: true });
            c.dim(poly[0]!, poly[1]!, num(run.axisM * 1000, 1), inner);
            c.label(mid(poly[2]!, poly[3]!), levelText(run.topMm));
            c.label(mid(poly[0]!, poly[1]!), levelText(run.bottomMm));
          }
        },
      },
      legend: [{ text: t('legend.strip'), stroke: 'frame', fill: 'shade' }],
      notes: [t('note.profile')],
      tables: [],
    });
  }
  return out;
}

function bars({ p, f, t, tr, plan, marks, open, stageOf, ghost }: Context): Step[] {
  const { items, cuts, issues } = foundationRebar(p);
  const own = items.filter((x) => inStage(f, x.group.stage));
  if (!own.length) return [];
  const place = (floorId: Id, v: Point) => applyPlacement(v, p.floors[floorId]!.placement);
  const drawn = own.map((x) => ({
    mark: x.group.mark,
    lines: x.lines.map((l) => ({ a: place(l.floorId, l.a), b: place(l.floorId, l.b) })),
    points: x.points.map((v) => place(v.floorId, v)),
  }));
  const points = [
    ...plan.pieces.flatMap((x) => x.polygon),
    ...plan.blockWalls.flatMap((x) => x.polygons.flat()),
  ];
  const where = rebarPlaces(p, marks);
  const ids = new Set(own.map((x) => x.group.id));
  const found = issues
    .filter((x) => ids.has(x.groupId))
    .map(
      (x) =>
        `${own.find((v) => v.group.id === x.groupId)!.group.mark}: ${tr(`foundation.rebar.issue.${x.code}`, { n: x.n ?? 0 })}`,
    );
  return [
    {
      id: 'bars',
      title: t('title.bars'),
      open: [...new Set([...open('bars'), ...found])],
      drawing: points.length
        ? {
            extent: extentOf(points),
            maxScale: 100,
            plan: true,
            draw: (c: Canvas) => {
              ghost(c);
              for (const w of plan.blockWalls)
                for (const poly of w.polygons) c.polygon(poly, 'hidden');
              for (const x of drawn) for (const l of x.lines) c.line([l.a, l.b], 'bus');
              for (const x of drawn) for (const v of x.points) c.dot(v, 0.7, 'wire', true);
              for (const x of drawn) {
                const longest = [...x.lines].sort(
                  (a, b) =>
                    Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) -
                    Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y),
                )[0];
                const at = longest
                  ? mid(longest.a, longest.b)
                  : x.points[Math.floor(x.points.length / 3)];
                if (at) c.label(at, t('barMark', { mark: x.mark }), { bold: true, size: 2.8 });
              }
            },
          }
        : null,
      legend: [
        { text: t('legend.along'), stroke: 'bus' as const },
        { text: t('legend.across'), stroke: 'wire' as const, dot: true },
      ],
      notes: [t('note.bars')],
      tables: [
        {
          title: t('table.bars'),
          cols: [
            { title: t('col.mark'), width: 9 },
            { title: t('col.name'), width: 20 },
            { title: t('col.steel'), width: 16 },
            { title: t('col.shape'), width: 24 },
            { title: t('col.where'), width: 16 },
            { title: t('col.stage'), width: 9 },
            { title: t('col.count'), width: 9, right: true },
            { title: t('col.developed'), width: 13, right: true },
            { title: t('col.weight'), width: 12, right: true },
            { title: t('col.cover'), width: 9, right: true },
          ],
          rows: own.flatMap((x) =>
            x.pieces.map((c) => [
              ...[x.group.mark, x.group.name, `${x.type.name} ⌀${x.type.diameterMm}`],
              [
                tr(`foundation.rebar.shapes.${x.group.shape?.kind ?? 'straight'}`),
                x.group.shape?.legsMm.map((v) => num(v)).join(' + '),
              ]
                .filter(Boolean)
                .join(' '),
              ...[where.get(x.group.id)!.join(', '), stageOf(x.group.stage), num(c.count)],
              num(c.mm, 1),
              x.type.kgPerM === null ? '–' : num((c.count * c.mm * x.type.kgPerM) / 1000, 2),
              x.group.coverMm === null ? '–' : num(x.group.coverMm),
            ]),
          ),
        },
        {
          title: t('table.barCuts'),
          cols: [
            { title: t('col.count'), width: 10, right: true },
            { title: t('col.steel'), width: 20 },
            { title: t('col.stage'), width: 10 },
            { title: t('col.barLength'), width: 16, right: true },
            { title: t('col.pieces'), width: 70 },
            { title: t('col.rest'), width: 14, right: true },
          ],
          rows: cuts
            .filter((x) => inStage(f, x.stage))
            .flatMap((x) => {
              // stejně řezané tyče na jednom řádku
              const same = new Map<string, { n: number; row: string[] }>();
              for (const b of x.plan.bins) {
                if (!b.pieces.length) continue;
                const list = b.pieces.map((v) => `${v.id}: ${num(v.mm, 1)}`).join(' + ');
                const stock = b.stock === 'offcut' ? ` ${t('fromStock')}` : '';
                const row = [
                  ...[`${x.type.name} ⌀${x.type.diameterMm}`, stageOf(x.stage)],
                  ...[num(b.mm, 1) + stock, list, num(b.leftMm, 1)],
                ];
                const old = same.get(row.join('|'));
                same.set(row.join('|'), { n: (old?.n ?? 0) + 1, row });
              }
              return [...same.values()].map(({ n, row }) => [`${n}×`, ...row]);
            }),
        },
      ],
    },
  ];
}

function blocks({ p, f, t, tr, plan, marks, open, stageOf, ghost }: Context): Step[] {
  const layout = blockLayout(p);
  const mine = layout.pieces.filter((x) => inStage(f, x.stage));
  if (!mine.length) return [];
  const place = (x: LaidBlock) => {
    const { floorId } = layout.lines.find((l) => l.id === x.lineId)!;
    return x.polygon.map((v) => applyPlacement(v, p.floors[floorId]!.placement));
  };
  const short = (x: LaidBlock) => marks.block(x).split('-').at(-1)!;
  const label = (x: LaidBlock) =>
    x.cut
      ? `${short(x)} · ${num(x.lengthMm)}`
      : x.kind === 'normal'
        ? short(x)
        : `${short(x)} · ${x.code || tr(`foundation.blocks.short.${x.kind}`)}`;
  const legend = [
    { text: t('legend.block'), stroke: 'wire' as const, fill: 'mask' as const },
    { text: t('legend.cut'), stroke: 'wire' as const, fill: 'shadeDark' as const },
    { text: t('legend.direction'), stroke: 'bus' as const },
  ];
  const found = [
    ...layout.issues.map(
      (x) =>
        `${marks.wall(x.wallId)}: ${tr(`foundation.blocks.lay.issue.${x.code}`, {
          mm: num(x.mm ?? 0, 1),
          need: num(x.needMm ?? 0, 1),
          row: x.row,
          context: x.code === 'bond' && x.needMm === undefined ? 'same' : '',
        })}`,
    ),
  ];
  const gaps = [...new Set([...open('blocks'), ...found])];
  const levels = [...new Set(layout.pieces.map((x) => Math.round(x.z0)))].sort((a, b) => a - b);
  const outline = plan.blockWalls.flatMap((x) => x.polygons.flat());
  const extent = extentOf(outline);
  const middle = centerOf(outline);
  const rows = levels.flatMap((z, i) => {
    const row = mine.filter((x) => Math.round(x.z0) === z);
    if (!row.length) return [];
    const walls = [...new Set(row.map((x) => x.wallId))];
    const stages = [...new Set(row.map((x) => x.stage))];
    return [
      {
        id: `blocks-row-${i + 1}`,
        title: t('title.row', {
          n: i + 1,
          of: levels.length,
          from: levelText(z),
          to: levelText(row[0]!.z1),
        }),
        open: i ? [] : gaps,
        drawing: {
          ...{ extent, maxScale: 75, plan: true },
          draw: (c: Canvas) => {
            ghost(c);
            for (const x of row) {
              const poly = place(x);
              c.polygon(poly, x.detail ? 'frame' : 'wire', x.cut ? 'shadeDark' : 'mask');
            }
            for (const l of layout.lines) {
              if (!row.some((x) => x.lineId === l.id)) continue;
              const { placement } = p.floors[l.floorId]!;
              const [a, b] = [applyPlacement(l.a, placement), applyPlacement(l.b, placement)];
              const dir = { x: b.x - a.x, y: b.y - a.y };
              const len = Math.hypot(dir.x, dir.y) || 1;
              // šipka směru kladení uvnitř stavby vedle začátku běhu
              const side = (middle.x - a.x) * -dir.y + (middle.y - a.y) * dir.x > 0 ? 1 : -1;
              const off = l.widthMm / 2 + 3 * c.scale;
              const from = l.widthMm * 2;
              c.arrow(
                {
                  x: a.x + (dir.x * from) / len - (dir.y * side * off) / len,
                  y: a.y + (dir.y * from) / len + (dir.x * side * off) / len,
                },
                dir,
                9,
                'bus',
              );
            }
            // dořezy a zvláštní kusy mají v popiscích přednost, celé kusy ustoupí i kótám
            const write = (x: LaidBlock) => {
              const poly = place(x);
              c.label(centerOf(poly), label(x), {
                ...{ inside: poly, size: 2.2, optional: plain(x) },
                name: `${marks.block(x)}: ${num(x.lengthMm)} mm`,
              });
            };
            row.filter((x) => !plain(x)).forEach(write);
            for (const w of plan.blockWalls)
              if (walls.includes(w.id))
                c.dim(w.a, w.b, `${marks.wall(w.id)} · ${num(dist(w.a, w.b))}`, middle);
            row.filter(plain).forEach(write);
          },
        },
        legend,
        notes: [t('note.row'), t('note.rowStage', { list: stages.map(stageOf).join(', ') })],
        tables: [
          {
            title: t('table.row', { n: i + 1 }),
            cols: [
              { title: t('col.wall'), width: 10 },
              { title: t('col.type'), width: 30 },
              { title: t('col.full'), width: 14, right: true },
              { title: t('col.cuts'), width: 70 },
              { title: t('col.stage'), width: 12 },
            ],
            rows: walls.map((id) => {
              const own = row.filter((x) => x.wallId === id);
              return [
                marks.wall(id),
                p.foundation!.blockTypes.find((x) => x.id === own[0]!.typeId)?.name ?? '',
                num(own.filter((x) => !x.cut).length),
                own
                  .filter((x) => !plain(x))
                  .map(label)
                  .join(', ') || '–',
                [...new Set(own.map((x) => stageOf(x.stage)))].join(', '),
              ];
            }),
          },
        ],
      },
    ];
  });
  // pohledy na stěny pod sebou, každý ve své délce od začátku běhu
  let down = 0;
  const lines = layout.lines.flatMap((l) => {
    const own = mine.filter((x) => x.lineId === l.id);
    if (!own.length) return [];
    const top = Math.max(...own.map((x) => x.z1));
    const start = Math.min(...own.map((x) => x.x0));
    const at = own.map((x) => ({
      x,
      poly: box(x.x0 - start, x.z0 - top - down, x.x1 - start, x.z1 - top - down),
    }));
    const shift = top + down;
    down += top - Math.min(...own.map((x) => x.z0)) + VIEW_GAP;
    const { placement } = p.floors[l.floorId]!;
    return [
      {
        ...{ at, all: extentOf(at.flatMap((v) => v.poly)), shift },
        name: l.wallIds.map(marks.wall).join(', '),
        rows: [...new Map(own.map((x) => [x.row, x])).values()],
        mark: { a: applyPlacement(l.a, placement), b: applyPlacement(l.b, placement) },
      },
    ];
  });
  const view = {
    id: 'blocks-views',
    title: t('title.views'),
    open: [],
    drawing: {
      extent: extentOf(lines.flatMap((l) => l.at.flatMap((v) => v.poly))),
      ...{ maxScale: 75, plan: false },
      marks: lines.map((l) => l.mark),
      draw: (c: Canvas) => {
        for (const { at, all, rows: up, name, shift } of lines) {
          for (const { x, poly } of at)
            c.polygon(poly, x.detail ? 'frame' : 'wire', x.cut ? 'shadeDark' : 'mask');
          const write = ({ x, poly }: (typeof at)[number]) =>
            c.label(centerOf(poly), label(x), {
              ...{ inside: poly, size: 2.2, optional: plain(x) },
              name: `${marks.block(x)}: ${num(x.lengthMm)} mm`,
            });
          at.filter((v) => !plain(v.x)).forEach(write);
          const inner = { x: (all.x0 + all.x1) / 2, y: (all.y0 + all.y1) / 2 };
          c.dim({ x: all.x0, y: all.y1 }, { x: all.x1, y: all.y1 }, num(all.x1 - all.x0), inner);
          for (const x of up)
            c.dim(
              { x: all.x1, y: shift - x.z0 },
              { x: all.x1, y: shift - x.z1 },
              `R${x.row} · ${num(x.z1 - x.z0)}`,
              inner,
            );
          c.arrow({ x: all.x0, y: all.y0 - 3 * c.scale }, { x: 1, y: 0 }, 12, 'bus');
          c.label({ x: all.x0 + 20 * c.scale, y: all.y0 - 3 * c.scale }, name, {
            ...{ bold: true, size: 3 },
          });
          at.filter((v) => plain(v.x)).forEach(write);
        }
      },
    },
    legend,
    notes: [t('note.view')],
    tables: [],
  };
  const laid = new Map(layout.pieces.map((x) => [x.id, x]));
  const typeName = (id: Id) => p.foundation!.blockTypes.find((x) => x.id === id)?.name ?? '';
  const fill = blockFill(p);
  const results = foundationBlocks(p).walls;
  const summary = {
    id: 'blocks-cuts',
    title: t('title.blockCuts'),
    ...{ open: [], drawing: null, legend: [], notes: [] },
    tables: [
      {
        title: t('table.walls'),
        cols: [
          { title: t('col.wall'), width: 10 },
          { title: t('col.type'), width: 30 },
          { title: t('col.axis'), width: 14, right: true },
          { title: t('col.rows'), width: 10, right: true },
          { title: t('col.bottom'), width: 14, right: true },
          { title: t('col.top'), width: 14, right: true },
          { title: t('col.concrete'), width: 14 },
          { title: t('col.fill'), width: 14, right: true },
        ],
        rows: results
          .filter((x) => mine.some((v) => v.wallId === x.wall.id))
          .map((x) => {
            const g = fill.parts.filter((v) => v.wallId === x.wall.id && inStage(f, v.stage!));
            const missing = g.some((v) => v.missing);
            return [
              ...[marks.wall(x.wall.id), x.type.name, num(x.lengthMm, 1), num(x.rows.length)],
              x.shape ? levelText(x.shape.firstMm) : '–',
              x.shape ? levelText(x.shape.topMm) : '–',
              x.wall.concrete || '–',
              missing ? '–' : num(g.reduce((n, v) => n + v.litres, 0) / 1000, 3),
            ];
          }),
      },
      {
        title: t('table.blockCuts'),
        cols: [
          { title: t('col.no'), width: 10 },
          { title: t('col.type'), width: 30 },
          { title: t('col.stage'), width: 10 },
          { title: t('col.pieces'), width: 80 },
          { title: t('col.rest'), width: 16, right: true },
        ],
        rows: layout.sources
          .filter((x) => inStage(f, x.stage))
          .map((x) => [
            ...[String(x.n), typeName(x.typeId), stageOf(x.stage)],
            x.pieces
              .map((id) => `${marks.block(laid.get(id)!)}: ${num(laid.get(id)!.lengthMm, 1)}`)
              .join(' + '),
            num(x.leftMm, 1),
          ]),
      },
    ],
  };
  return [...rows, view, summary];
}
/** Mezera mezi pohledy na stěny pro kóty a směr kladení. */
const VIEW_GAP = 1500;
const plain = (x: LaidBlock) => !x.cut && x.kind === 'normal';
const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

function layers({ p, f, t, plan, open, ghost }: Context): Step[] {
  const list = inStage(f, null) ? foundationTakeoff(p).layers : [];
  const base = foundationTakeoff(p).floorId;
  return list.map((l, i) => {
    const polygons = l.polygons.map((poly) =>
      poly.map((v) => applyPlacement(v, p.floors[base!]!.placement)),
    );
    const points = polygons.flat();
    const supply = p.foundation!.layers[i]?.supply;
    const s = supply && supplyOf(l.volumeM3, supply);
    return {
      id: `layer-${i + 1}`,
      title: t('title.layer', { n: list.length - i, name: l.name }),
      open: i ? [] : open('layers'),
      drawing: points.length
        ? {
            extent: extentOf([...points, ...plan.pieces.flatMap((x) => x.polygon)]),
            ...{ maxScale: 100, plan: true },
            draw: (c: Canvas) => {
              for (const poly of polygons) c.polygon(poly, 'frame', 'shade');
              ghost(c);
              for (const poly of polygons) outlineDims(c, poly);
              c.label(centerOf(points), `${levelText(l.z0)} / ${levelText(l.z1)}`, {
                ...{ bold: true, size: 3 },
              });
            },
          }
        : null,
      legend: [
        { text: l.name, stroke: 'frame' as const, fill: 'shade' as const },
        { text: t('legend.strips'), stroke: 'hidden' as const },
      ],
      notes: [
        t('note.layer', {
          ...{ mm: num(l.thicknessMm), from: levelText(l.z0), to: levelText(l.z1) },
          m3: num(l.volumeM3, 3),
        }),
        ...(s && s.orderT !== null ? [t('note.supply', { t: num(s.orderT, 2) })] : []),
      ],
      tables: [],
    };
  });
}
/** Kóty stran delších než desetina největšího rozměru; u šikmého obrysu i vodorovně psané. */
function outlineDims(c: Canvas, poly: readonly Point[]) {
  const r = extentOf(poly);
  const middle = { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
  const size = Math.max(r.x1 - r.x0, r.y1 - r.y0);
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    if (dist(a, b) >= size / 10) c.dim(a, b, num(dist(a, b)), middle);
  });
}

function slab({ p, f, t, tr, plan, marks, open }: Context): Step[] {
  const x = foundationTakeoff(p).slab;
  if (!x || !p.foundation?.slab || !inStage(f, null)) return [];
  const { thicknessMm, concrete } = p.foundation.slab;
  const points = plan.polygons.flat();
  const { parts, orders } = foundationOrders(p);
  const ordered = (key: string) => orders.find((o) => o.parts.some((v) => v.key === key))?.order;
  return [
    {
      id: 'slab',
      title: t('title.slab'),
      open: open('slab'),
      drawing: points.length
        ? {
            extent: extentOf(points),
            ...{ maxScale: 100, plan: true },
            draw: (c: Canvas) => {
              for (const poly of plan.polygons) c.polygon(poly, 'frame', 'shade');
              for (const v of plan.features)
                c.polygon(v.polygon, 'wire', v.kind === 'opening' ? 'mask' : 'shadeDark');
              for (const poly of plan.polygons) outlineDims(c, poly);
              for (const v of plan.features) {
                const r = extentOf(v.polygon);
                const depth = p.foundation!.features.find((y) => y.id === v.id)?.depthMm;
                const name = v.name || tr(`foundation.feature.${v.kind}`);
                c.label(
                  centerOf(v.polygon),
                  `${name} ${num(r.x1 - r.x0)} × ${num(r.y1 - r.y0)}${depth ? `, ${num(depth)}` : ''}`,
                  // tvar musí zůstat vidět
                  { inside: v.polygon },
                );
              }
              c.label(centerOf(points), `${num(thicknessMm)} mm · ${levelText(x.z1)}`, {
                ...{ bold: true, size: 3 },
              });
            },
          }
        : null,
      legend: [
        {
          text: t('legend.slab', { mix: concrete || '–' }),
          stroke: 'frame' as const,
          fill: 'shade' as const,
        },
        ...(plan.features.length
          ? [{ text: t('legend.feature'), stroke: 'wire' as const, fill: 'shadeDark' as const }]
          : []),
      ],
      notes: [
        t('note.slab', {
          ...{ m2: num(x.areaM2, 2), m3: num(x.concreteM3, 3) },
          ...{ from: levelText(x.z0), to: levelText(x.z1) },
        }),
      ],
      tables: [
        {
          title: t('table.pours'),
          cols: [
            { title: t('col.part'), width: 40 },
            { title: t('col.stage'), width: 10 },
            { title: t('col.concrete'), width: 18 },
            { title: t('col.volume'), width: 14, right: true },
            { title: t('col.order'), width: 30 },
            { title: t('col.date'), width: 16 },
          ],
          rows: parts.map((v) => {
            const order = ordered(v.key);
            return [
              v.stripId
                ? `${marks.strip(v.stripId)} ${v.name}`
                : tr(v.kind === 'slab' ? 'foundation.orders.slab' : 'foundation.orders.blocks'),
              v.stage === null ? '–' : String(v.stage),
              v.concrete || '–',
              v.volumeM3 === null ? '–' : num(v.volumeM3, 3),
              order?.name ?? '–',
              order?.date ?? '',
            ];
          }),
        },
      ],
    },
  ];
}

function mesh({ p, f, t, marks }: Context): Step[] {
  if (!inStage(f, null)) return [];
  const base = foundationTakeoff(p).floorId;
  if (!base) return [];
  const { placement } = p.floors[base]!;
  return foundationMeshes(p).flatMap((x) => {
    const mark = marks.mesh(x.layer.id);
    const world = (v: Point) => applyPlacement(meshToPlan(v, x.layer), placement);
    const area = x.shapes.map((s) => s.map(world));
    const title = t('title.mesh', { mark, name: x.layer.name });
    const points = area.flat();
    const sheet = x.sheet;
    // po změně desky se stará pokládka netiskne, ukáže se jen plocha a důvod
    if (!x.done || !sheet)
      return [
        {
          id: `mesh-${x.layer.id}`,
          title,
          open: [t('meshOpen')],
          drawing: points.length
            ? {
                extent: extentOf(points),
                ...{ maxScale: 100, plan: true },
                draw: (c: Canvas) => {
                  for (const poly of area) c.polygon(poly, 'hidden');
                  c.label(centerOf(points), t('meshNone'), { bold: true, size: 3.5 });
                },
              }
            : null,
          ...{ legend: [], notes: [t('meshOpen')], tables: [] },
        },
      ];
    const { pieces } = x.layer;
    const laid = pieces.map((v, i) => ({
      v,
      no: String(i + 1),
      poly: boxPolygon(pieceBox(v)).map(world),
    }));
    const tiles = [...new Map(pieces.map((v) => [v.sheet, v.stock]))].sort((a, b) => a[0] - b[0]);
    const sizeOf = (stock: number | null) =>
      stock === null ? sheet : (sheet.stock[stock] ?? sheet);
    const gap = 700;
    // výkres řezů: jen tabule, ze kterých se řeže
    const cut = tiles.filter(([n, stock]) => {
      const own = pieces.filter((v) => v.sheet === n);
      const s = sizeOf(stock);
      return own.length > 1 || own.some((v) => v.l < s.lengthMm - 0.01 || v.w < s.widthMm - 0.01);
    });
    const perRow = Math.max(1, Math.ceil(Math.sqrt(cut.length)));
    const maps = cut.map(([n, stock], i) => {
      const s = sizeOf(stock);
      const at = {
        x: (i % perRow) * (sheet.lengthMm + gap),
        y: Math.floor(i / perRow) * (sheet.widthMm + gap),
      };
      return { n, at, s, own: laid.filter(({ v }) => v.sheet === n) };
    });
    const rect = (at: Point, w: number, h: number): Point[] => [
      at,
      { x: at.x + w, y: at.y },
      { x: at.x + w, y: at.y + h },
      { x: at.x, y: at.y + h },
    ];
    const out: Step[] = [
      {
        id: `mesh-${x.layer.id}`,
        title,
        open: [] as string[],
        drawing: {
          extent: extentOf([...points, ...laid.flatMap((v) => v.poly)]),
          ...{ maxScale: 100, plan: true },
          draw: (c: Canvas) => {
            for (const poly of area) c.polygon(poly, 'hidden');
            for (const v of laid) c.polygon(v.poly, 'frame');
            // přesah je pás, kde leží dva díly na sobě
            for (const poly of area) outlineDims(c, poly);
            for (const v of laid)
              c.label(centerOf(v.poly), `${v.no} · T${v.v.sheet}`, { bold: true, size: 2.8 });
          },
        },
        legend: [
          { text: t('legend.meshPiece'), stroke: 'frame' as const },
          { text: t('legend.meshArea'), stroke: 'hidden' as const },
        ],
        notes: [
          t('note.mesh', {
            ...{ name: sheet.name, sheets: x.check!.sheets, stock: x.check!.stock },
            cuts: cutsOf(x, pieces),
          }),
          ...(x.laps
            ? [
                t('note.laps', {
                  ...{ l: num(x.laps.l.edgeMm), w: num(x.laps.w.edgeMm) },
                }),
              ]
            : []),
          t(`note.${x.layer.position}`),
        ],
        tables: [
          {
            title: t('table.mesh'),
            cols: [
              { title: t('col.piece'), width: 12 },
              { title: t('col.tile'), width: 14 },
              { title: t('col.lengthMm'), width: 16, right: true },
              { title: t('col.widthMm'), width: 16, right: true },
              { title: t('col.turned'), width: 16 },
              { title: t('col.notch'), width: 18, right: true },
              { title: t('col.x'), width: 14, right: true },
              { title: t('col.y'), width: 14, right: true },
            ],
            rows: laid.map(({ v, no, poly }, i) => {
              const notch = x.check!.notches.find((k) => k.piece === i);
              const at = extentOf(poly);
              return [
                ...[`${mark}-${no}`, `${mark}-T${v.sheet}`, num(v.l, 1), num(v.w, 1)],
                t(v.rotated ? 'yes' : 'no'),
                notch ? `${num(notch.areaM2, 3)} m²` : '–',
                ...[num(at.x0), num(at.y0)],
              ];
            }),
          },
        ],
      },
    ];
    if (maps.length)
      out.push({
        id: `mesh-cuts-${x.layer.id}`,
        title: t('title.meshCuts', { mark }),
        open: [],
        drawing: {
          extent: extentOf(maps.flatMap((v) => rect(v.at, v.s.lengthMm, v.s.widthMm))),
          ...{ maxScale: 100, plan: false },
          draw: (c: Canvas) => {
            for (const { n, at, s, own } of maps) {
              const all = rect(at, s.lengthMm, s.widthMm);
              c.polygon(all, 'frame', 'shadeDark');
              for (const { v } of own)
                c.polygon(rect({ x: at.x + v.sx, y: at.y + v.sy }, v.l, v.w), 'wire', 'mask');
              c.label(at, `T${n}`, { bold: true, size: 2.8 });
              for (const { v, no } of own) {
                const poly = rect({ x: at.x + v.sx, y: at.y + v.sy }, v.l, v.w);
                c.label(centerOf(poly), `${no} · ${num(v.l)} × ${num(v.w)}`, { inside: poly });
              }
            }
          },
        },
        legend: [
          { text: t('legend.meshCut'), stroke: 'wire' as const, fill: 'mask' as const },
          { text: t('legend.meshRest'), stroke: 'frame' as const, fill: 'shadeDark' as const },
        ],
        notes: [t('note.meshCuts')],
        tables: [],
      });
    return out;
  });
}

function earthing({ p, f, t, tr, marks, open, ghost, plan }: Context): Step[] {
  const net = earthingNetwork(p);
  if (!net.edges.length || !inStage(f, null)) return [];
  const world = (v: EarthPoint) => applyPlacement(v, p.floors[v.floorId]!.placement);
  const cuts = earthMaterials(p).map((material) => ({
    ...{ material, z: marks.conductor(material), cut: earthingCut(p, material) },
  }));
  const pieces = cuts.flatMap(({ z, cut }) =>
    cut.pieces.map((v) => ({ ...v, mark: `${z}-${v.no}`, path: v.points.map(world) })),
  );
  const leads = earthLeads(p);
  const joints = net.joints.map((j) => ({ ...j, mark: marks.joint(j.nodeId), xy: world(j.at) }));
  const points = [...pieces.flatMap((x) => x.path), ...plan.pieces.flatMap((x) => x.polygon)];
  const found = [
    ...new Set([
      ...open('earthing'),
      ...joints.flatMap((j) => j.issues.map((c) => `${j.mark}: ${tr(`earthwork.issue.${c}`)}`)),
      ...leads.flatMap((v) =>
        v.issues.map((c) => `${marks.lead(v.lead.id)}: ${tr(`earthwork.lead.issue.${c}`)}`),
      ),
    ]),
  ];
  const clampText = (j: (typeof joints)[number]) =>
    !j.detail
      ? '–'
      : j.detail.clamp
        ? `${j.clamps.missing.length ? `${j.clamps.fitted}/${j.clamps.planned}` : j.clamps.fitted}× ${[j.detail.clamp.name, j.detail.clamp.code].filter(Boolean).join(' ')}`
        : tr('earthwork.noClamp');
  const guard = (j: (typeof joints)[number]) =>
    j.detail?.protection.kind === 'product'
      ? protectionNames(j.detail)
      : tr(`earthwork.protection.${j.detail?.protection.kind ?? 'unset'}`);
  const main = {
    id: 'earthing',
    title: t('title.earthing'),
    open: found,
    drawing: {
      extent: extentOf(points),
      ...{ maxScale: 100, plan: true },
      draw: (c: Canvas) => {
        ghost(c);
        for (const x of pieces) c.line(x.path, 'electrode');
        for (const j of joints) c.dot(j.xy, 1.1, 'frame', true);
        for (const v of leads) if (v.end) c.dot(world(v.end), 1.8, 'frame');
        for (const j of joints) c.label(j.xy, j.mark, { bold: true });
        for (const v of leads)
          if (v.end)
            c.label(world(v.end), `${marks.lead(v.lead.id)} ${levelText(v.end.zMm)}`, {
              bold: true,
            });
        for (const x of pieces) {
          const long = x.path
            .slice(1)
            .map((b, i) => ({ a: x.path[i]!, b }))
            .sort((a, b) => dist(b.a, b.b) - dist(a.a, a.b))[0];
          if (long && dist(long.a, long.b) > 1)
            c.label(mid(long.a, long.b), `${x.mark} · ${num(x.mm / 1000, 2)} m`);
        }
      },
    },
    legend: [
      { text: t('legend.electrode'), stroke: 'electrode' as const },
      { text: t('legend.joint'), stroke: 'frame' as const, dot: true },
      { text: t('legend.strips'), stroke: 'hidden' as const },
    ],
    notes: [t('note.earthing')],
    tables: [
      {
        title: t('table.joints'),
        cols: [
          { title: t('col.mark'), width: 9 },
          { title: t('col.joint'), width: 20 },
          { title: t('col.clamp'), width: 30 },
          { title: t('col.protection'), width: 26 },
          { title: t('col.x'), width: 12, right: true },
          { title: t('col.y'), width: 12, right: true },
          { title: t('col.z'), width: 12, right: true },
        ],
        rows: joints.map((j) => [
          ...[j.mark, tr(`earthwork.kind.${j.kind}`), clampText(j), guard(j)],
          ...[num(j.xy.x), num(j.xy.y), levelText(Math.round(j.at.zMm))],
        ]),
      },
      {
        title: t('table.leads'),
        cols: [
          { title: t('col.mark'), width: 9 },
          { title: t('col.name'), width: 24 },
          { title: t('col.purpose'), width: 24 },
          { title: t('col.conductor'), width: 34 },
          { title: t('col.lengthM'), width: 12, right: true },
          { title: t('col.x'), width: 12, right: true },
          { title: t('col.y'), width: 12, right: true },
          { title: t('col.z'), width: 12, right: true },
        ],
        rows: leads.map((v) => [
          ...[marks.lead(v.lead.id), v.lead.name, tr(`earthwork.lead.purposes.${v.lead.purpose}`)],
          v.sections
            .map((s) =>
              [
                s.material ?? '–',
                s.finish && tr(`earthwork.lead.kinds.${s.finish}`),
                `${num(s.mm / 1000, 2)} m`,
              ]
                .filter(Boolean)
                .join(' '),
            )
            .join('; '),
          num(v.mm / 1000, 2),
          ...(v.end
            ? [num(world(v.end).x), num(world(v.end).y), levelText(Math.round(v.end.zMm))]
            : ['–', '–', '–']),
        ]),
      },
    ],
  };
  const lists = {
    id: 'earthing-cuts',
    title: t('title.earthCuts'),
    ...{ open: [], drawing: null, legend: [], notes: [t('note.earthCuts')] },
    tables: [
      {
        title: t('table.rolls'),
        cols: [
          { title: t('col.roll'), width: 14 },
          { title: t('col.conductor'), width: 26 },
          { title: t('col.item'), width: 26 },
          { title: t('col.lengthM'), width: 14, right: true },
          { title: t('col.pieces'), width: 60 },
          { title: t('col.restM'), width: 14, right: true },
        ],
        rows: cuts.flatMap(({ cut, z, material }) =>
          cut.bins.map((b) => [
            ...[`${z}-R${b.no}`, material],
            b.item.name || tr(`earthwork.cut.kinds.${b.item.kind}`),
            num(b.mm / 1000, 3),
            b.pieces
              .map((n) => {
                const v = cut.pieces.find((k) => k.no === n)!;
                const lap = v.lapMm
                  ? ` (${tr('earthwork.cut.pieceLap', { v: num(v.lapMm) })})`
                  : '';
                return `${z}-${n}: ${num(v.mm / 1000, 3)} m${lap}`;
              })
              .join(' + '),
            num(b.restMm / 1000, 3),
          ]),
        ),
      },
    ],
  };
  const check = (name: string) => ['', name, ''];
  const covering = {
    id: 'earthing-check',
    title: t('title.covering'),
    ...{ open: [], drawing: null, legend: [], notes: [t('note.covering')] },
    tables: [
      {
        title: t('table.covering'),
        cols: [
          { title: '', width: 5, box: true },
          { title: t('col.check'), width: 70 },
          { title: t('col.note'), width: 50 },
        ],
        rows: [
          ...joints.map((j) =>
            check(
              t('check.joint', {
                ...{ mark: j.mark, kind: tr(`earthwork.kind.${j.kind}`) },
                ...{ clamp: clampText(j), guard: guard(j) },
              }),
            ),
          ),
          ...leads.map((v) =>
            check(
              t('check.lead', {
                ...{ mark: marks.lead(v.lead.id), name: v.lead.name },
                z: v.end ? levelText(Math.round(v.end.zMm)) : '–',
              }),
            ),
          ),
          ...cuts
            .filter((x) => x.cut.pieces.length)
            .map((x) =>
              check(t('check.pieces', { mark: x.z, n: x.cut.pieces.length, name: x.material })),
            ),
          check(t('check.photo')),
          check(t('check.diary')),
        ],
      },
    ],
  };
  return [
    main,
    ...clampSteps({ p, t, tr, marks }),
    ...(cuts.some((x) => x.cut.bins.length) ? [lists] : []),
    covering,
  ];
}

/** Potrubí ze skutečných dílů: půdorys se značkami, profily, díly, nářez a kontrola. */
function pipes({ p, f, t, tr, open, ghost, plan }: Context): Step[] {
  if (!inStage(f, null)) return [];
  const clashes = pipeClashes(p);
  const runs = pipeAssemblies(p).flatMap((a): Step[] => {
    if (!a.parts.length) return [];
    const { run, mark } = a;
    const title = { mark, name: run.name };
    const world = (v: readonly number[]) =>
      applyPlacement({ x: v[0]!, y: v[1]! }, p.floors[run.floorId]!.placement);
    const axes = a.parts.map((x) => {
      // osa jde od konců do středu dílu; u kolena a odbočky je zlom v průsečíku os
      const own = x.ends[x.part.own]!;
      const middle = pipeCentre(x);
      return { x, centre: world(middle), ends: x.ends.map((e) => world(e.at)), at: world(own.at) };
    });
    const own = clashes.filter((x) => x.runId === run.id);
    const bill = pipeBill(p, run.id);
    const product = (v: { name: string; code: string }) =>
      [v.name, v.code].filter(Boolean).join(' · ');
    const found = [
      ...new Set([
        ...open('pipes'),
        ...a.issues.map((x) =>
          [
            a.parts.find((v) => v.part.id === x.partId)?.mark,
            tr(`pipework.issue.${x.code}`, issueValues(x)),
          ]
            .filter(Boolean)
            .join(': '),
        ),
        ...own
          .filter((x) => !x.passage)
          .map((x) => `${x.mark}: ${tr(`pipework.clash.${x.kind}`, { name: x.other })}`),
      ]),
    ];
    const level = (e: (typeof a.parts)[number]['ends'][number]) =>
      e.invertMm === null ? '–' : levelText(Math.round(e.invertMm));
    const main: Step = {
      id: `pipes-${mark}`,
      title: t('title.pipes', title),
      open: found,
      drawing: {
        extent: extentOf(axes.flatMap((x) => [x.centre, ...x.ends])),
        ...{ maxScale: 50, plan: true },
        draw: (c: Canvas) => {
          ghost(c);
          for (const x of axes) for (const e of x.ends) c.line([e, x.centre], 'bus');
          for (const x of axes) c.dot(x.at, 0.8, 'frame', true);
          for (const x of axes) c.label(x.centre, x.x.mark, { bold: true, size: 2.5 });
        },
      },
      legend: [
        { text: t('legend.pipe'), stroke: 'bus' },
        { text: t('legend.pipeJoint'), stroke: 'frame', dot: true },
        ...(plan.pieces.length ? [{ text: t('legend.strips'), stroke: 'hidden' as const }] : []),
      ],
      notes: [t('note.pipes')],
      tables: [
        {
          title: t('table.pipes'),
          cols: [
            { title: t('col.mark'), width: 13 },
            { title: t('col.product'), width: 46 },
            { title: t('col.pipeLength'), width: 16, right: true },
            { title: t('col.trim'), width: 15, right: true },
            { title: t('col.slope'), width: 13, right: true },
            { title: t('col.invertFrom'), width: 17, right: true },
            { title: t('col.invertTo'), width: 17, right: true },
            { title: t('col.roll'), width: 15, right: true },
            { title: t('col.after'), width: 13 },
          ],
          rows: a.parts.map((x) => {
            const from = x.ends[x.part.own]!;
            const to = x.ends.find((e) => e !== from) ?? from;
            const { trimMm, plainMm, rollDeg, on } = x.part;
            return [
              ...[x.mark, product(x.product)],
              x.lengthMm === null ? '–' : num(x.lengthMm, 1),
              plainMm !== null ? t('plainPiece') : trimMm ? num(trimMm, 1) : '–',
              x.slopePct === null ? '–' : num(x.slopePct, 2),
              ...[level(from), level(to), `${num(rollDeg, 1)}°`],
              a.parts.find((v) => v.part.id === on?.partId)?.mark ?? '–',
            ];
          }),
        },
      ],
    };
    const profiles = pipeProfiles(a).map((line, i): Step => {
      const top = (z: number, bore: number | null) => z + (bore ?? 0);
      // svislé měřítko je zvětšené, aby byl spád vidět
      const zs = line.pieces.flatMap((x) => [x.z0, top(x.z0, x.bore0), x.z1, top(x.z1, x.bore1)]);
      const [low, high] = [Math.min(...zs), Math.max(...zs)];
      const long = Math.max(...line.pieces.map((x) => x.s1), 1);
      const k = Math.max(1, Math.min(10, Math.floor(long / 4 / Math.max(1, high - low))));
      const pt = (s: number, z: number): Point => ({ x: s, y: -(z - low) * k });
      const inner = pt(long / 2, (low + high) / 2);
      return {
        id: `pipes-${mark}-profile-${i + 1}`,
        title: line.from
          ? t('title.pipeBranch', { mark: line.from.mark })
          : t('title.pipeProfile', title),
        open: [],
        drawing: {
          extent: extentOf([pt(0, low), pt(long, high)]),
          ...{ maxScale: 50, plan: false },
          draw: (c: Canvas) => {
            for (const x of line.pieces) {
              c.line([pt(x.s0, x.z0), pt(x.s1, x.z1)], 'bus');
              if (x.bore0 !== null && x.bore1 !== null)
                c.line([pt(x.s0, top(x.z0, x.bore0)), pt(x.s1, top(x.z1, x.bore1))], 'wire');
            }
            // úrovně podlaží, kterými stoupačka prochází
            for (const v of run.use === 'radon' ? radonReport(p).levels : []) {
              if (v.zMm < low || v.zMm > high) continue;
              c.line([pt(0, v.zMm), pt(long, v.zMm)], 'hidden');
              c.label(pt(0, v.zMm), `${v.name} ${levelText(v.zMm)}`);
            }
            for (const x of line.pieces) c.dot(pt(x.s0, x.z0), 0.6, 'frame', true);
            for (const x of line.pieces)
              c.label(pt((x.s0 + x.s1) / 2, (x.z0 + x.z1) / 2 + (x.bore0 ?? 0) / 2), x.mark, {
                ...{ bold: true, size: 2.5 },
              });
            const [first, last] = [line.pieces[0]!, line.pieces.at(-1)!];
            c.label(pt(first.s0, first.z0), levelText(Math.round(first.z0)));
            c.label(pt(last.s1, last.z1), levelText(Math.round(last.z1)));
            if (last.s1 > 1) c.dim(pt(0, low), pt(last.s1, low), num(last.s1), inner);
          },
        },
        legend: [
          { text: t('legend.invert'), stroke: 'bus' },
          { text: t('legend.crown'), stroke: 'wire' },
        ],
        notes: [t('note.pipeProfile', { k })],
        tables: [],
      };
    });
    const cuts: AssemblyTable = {
      title: t('table.pipeCuts'),
      cols: [
        { title: t('col.no'), width: 10 },
        { title: t('col.product'), width: 46 },
        { title: t('col.lengthMm'), width: 18, right: true },
        { title: t('col.pieces'), width: 60 },
        { title: t('col.rest'), width: 18, right: true },
      ],
      rows: bill.cuts.map((x, i) => [
        String(i + 1),
        product(x.product) + (x.source === 'stock' ? ` ${t('fromStock')}` : ''),
        x.lengthMm === null ? '–' : num(x.lengthMm, 1),
        x.uses.map((u) => `${u.mark}: ${num(u.lengthMm, 1)}`).join(' + '),
        x.leftMm === null ? '–' : num(x.leftMm, 1),
      ]),
    };
    const buy: AssemblyTable = {
      title: t('table.pipeBuy'),
      cols: [
        { title: t('col.count'), width: 12, right: true },
        { title: t('col.product'), width: 60 },
        { title: t('col.where'), width: 90 },
      ],
      rows: [
        ...bill.rows.map((x) => [
          num(x.count),
          product(x.product),
          x.parts.map((v) => v.mark).join(', '),
        ]),
        ...bill.seals.map((x) => [
          num(x.count),
          t('seal', { name: x.name }),
          x.parts.map((v) => v.mark).join(', '),
        ]),
      ],
    };
    const check: AssemblyTable = {
      title: t('table.covering'),
      cols: [
        { title: '', width: 5, box: true },
        { title: t('col.check'), width: 70 },
        { title: t('col.note'), width: 50 },
      ],
      rows: [
        ['', t('check.pipeJoints', { n: a.parts.length }), ''],
        ...own
          .filter((x) => x.kind === 'strip' || x.kind === 'slab')
          .map((x) => [
            '',
            t('check.passage', {
              mark: x.mark,
              where: tr(`pipework.clash.${x.kind}`, { name: x.other }),
            }),
            passageText(x.passage),
          ]),
        ['', t('check.pipePhoto'), ''],
        ['', t('check.diary'), ''],
      ],
    };
    return [
      main,
      ...profiles,
      {
        id: `pipes-${mark}-cuts`,
        title: t('title.pipeCuts', title),
        ...{ open: [], drawing: null, legend: [], notes: [t('note.pipeCuts')] },
        tables: [...(cuts.rows.length ? [cuts] : []), buy, check],
      },
    ];
  });
  return [...runs, ...radonSteps({ p, t, tr, ghost })];
}
/** Řešení, utěsnění a návaznost na izolaci z jednoho prostupu. */
export const passageText = (x: PipePassage | null) =>
  x ? [x.solution, x.seal, x.barrier].filter(Boolean).join(' · ') : '';

const issueValues = (x: { value?: number; limit?: number }) => ({
  value: num(x.value ?? 0, 2),
  limit: num(x.limit ?? 0, 2),
});
