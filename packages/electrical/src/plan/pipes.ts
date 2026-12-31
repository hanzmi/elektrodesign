import {
  type Id,
  type PipeStroke,
  type Project,
  type RouteDiscipline,
  type ServiceUnit,
  type UnitKind,
  effectiveRouteNodes,
  isPipe,
  pipeStroke,
} from '@ed/core';
import { type Vec2, pointInPolygon } from '@ed/geometry';
import { floorHeating, isSourceUnit, serviceReport, unitTrade } from '@ed/services';
import type { DrawingItem, DrawingTranslate, FloorLayer } from '../panel/drawing';
import type { FloorTrade } from './floor-trades';

/**
 * Rozvody TZB a uzemnění ve výkresu podlaží: potrubí, stoupačky a zařízení na papíře, požadavky na
 * popisky a řádky legendy. Kreslí jen to, co je v modelu; chybějící průměr ani průtok nedoplňuje.
 */

type PipeTrade = Exclude<FloorTrade, 'electrical' | 'lowVoltage' | 'all'>;
type PipeLayer = Extract<
  FloorLayer,
  'water' | 'waste' | 'heating' | 'ventilation' | 'gas' | 'earthing'
>;
const TRADE_OF: Record<PipeLayer, PipeTrade> = {
  water: 'water',
  waste: 'water',
  heating: 'heating',
  gas: 'heating',
  ventilation: 'ventilation',
  earthing: 'earthing',
};

/** Kreslí se trasa této profese ve výkresu s tímto obsahem? */
export function routeInDrawing(discipline: RouteDiscipline, trade: FloorTrade): boolean {
  if (trade === 'all') return true;
  if (isPipe(discipline)) return TRADE_OF[discipline as PipeLayer] === trade;
  return trade === 'electrical' || (trade === 'lowVoltage' && discipline !== 'electrical');
}
export const unitInDrawing = (kind: UnitKind, trade: FloorTrade) =>
  trade === 'all' || TRADE_OF[unitTrade(kind)] === trade;

/** Je na podlaží co kreslit z rozvodů TZB? U elektra a koordinačního výkresu vždy. */
export function floorHasTrade(p: Project, floorId: Id, trade: FloorTrade = 'electrical'): boolean {
  if (trade === 'electrical' || trade === 'lowVoltage' || trade === 'all') return true;
  return (
    Object.values(p.units).some((u) => u.floorId === floorId && unitInDrawing(u.kind, trade)) ||
    (trade === 'heating' &&
      Object.values(p.rooms).some((r) => r.floorId === floorId && !!r.heat?.floor)) ||
    Object.values(p.routeEdges).some(
      (e) =>
        routeInDrawing(p.routes[e.routeId]?.discipline ?? 'all', trade) &&
        (p.routeNodes[e.a]?.floorId === floorId || p.routeNodes[e.b]?.floorId === floorId),
    )
  );
}

type Pt = [number, number];
/** Popisek, kterému se hledá volné místo: podél úseku, nebo kolem značky o poloměru `r`. */
export type LabelRequest = { layer: FloorLayer; lines: string[] } & (
  { along: [Pt, Pt] } | { around: Pt; r: number }
);
export interface PipeLegend {
  strokes: Set<PipeStroke>;
  units: Set<UnitKind>;
  riser: boolean;
}
export interface PipePlan {
  items: DrawingItem[];
  labels: LabelRequest[];
  legend: PipeLegend;
  /** Dovětek popisu místnosti s podlahovým vytápěním. */
  rooms: Map<Id, string>;
}

const TEXT = 1.8;
const ROW = 2.2;
/** Poloměr značky zařízení na papíře, mm. */
export const UNIT_R = 2.3;
const cz = (v: number, digits: number) =>
  v.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const round = (v: number) => Math.round(v * 1000) / 1000;

export function unitShape(
  kind: UnitKind,
  [x, y]: Pt,
  short: string,
  layer: FloorLayer = unitTrade(kind),
): DrawingItem[] {
  const r = UNIT_R;
  const outline = isSourceUnit(kind)
    ? ({ kind: 'rect', x: round(x - r), y: round(y - r), w: 2 * r, h: 2 * r } as const)
    : ({ kind: 'circle', x, y, r } as const);
  return [
    { ...outline, stroke: 'mask', fill: true, layer },
    { ...outline, stroke: 'frame', layer },
    {
      kind: 'text',
      x,
      y: round(y + 0.65),
      text: short,
      size: TEXT,
      angle: 0,
      anchor: 'middle',
      layer,
    },
  ];
}

export function riserShape([x, y]: Pt, stroke: PipeStroke, layer: FloorLayer): DrawingItem[] {
  const k = 1.06;
  return [
    { kind: 'circle', x, y, r: 1.5, stroke, layer },
    {
      kind: 'line',
      pts: [
        [round(x - k), round(y + k)],
        [round(x + k), round(y - k)],
      ],
      stroke,
      layer,
    },
  ];
}

/** Návrhové průtoky vyústek a jednotky. */
function flowLines(u: ServiceUnit, tr: DrawingTranslate): string[] {
  if (unitTrade(u.kind) !== 'ventilation') return [];
  return u.ports.flatMap((x) =>
    x.flow === null ? [] : [tr('floorDrawing.airFlow', { flow: cz(x.flow, 0) })],
  );
}

export function planPipes(
  p: Project,
  floorId: Id,
  trade: FloorTrade,
  toPaper: (q: Vec2) => Pt,
  tr: DrawingTranslate,
): PipePlan {
  const out: PipePlan = {
    items: [],
    labels: [],
    legend: { strokes: new Set(), units: new Set(), riser: false },
    rooms: new Map(),
  };
  if (trade === 'electrical' || trade === 'lowVoltage') return out;
  const nodes = effectiveRouteNodes(p);
  const flows = new Map(serviceReport(p).edges.map((e) => [e.edgeId, e.flow]));
  // popisek nese nejdelší úsek trasy se stejným průměrem, spádem a průtokem
  const longest = new Map<string, { mm: number; request: LabelRequest }>();

  for (const e of Object.values(p.routeEdges)) {
    const route = p.routes[e.routeId];
    const a = nodes[e.a];
    const b = nodes[e.b];
    const stroke = route && pipeStroke(route);
    if (!route || !stroke || !a || !b || !routeInDrawing(route.discipline, trade)) continue;
    if (a.floorId !== floorId && b.floorId !== floorId) continue;
    const layer = route.discipline as PipeLayer;
    const name = [
      tr(`floorDrawing.pipe.${stroke}`),
      route.diameterMm && `Ø${cz(route.diameterMm, 1)}`,
      route.discipline === 'earthing' && route.material,
    ]
      .filter(Boolean)
      .join(' ');

    if (e.laying === 'riser' || a.floorId !== b.floorId) {
      const [here, there] = a.floorId === floorId ? [a, b] : [b, a];
      const at = toPaper(here);
      out.legend.riser = true;
      out.legend.strokes.add(stroke);
      out.items.push(...riserShape(at, stroke, layer));
      const floor = there.floorId === floorId ? undefined : p.floors[there.floorId]?.name;
      out.labels.push({
        layer,
        around: at,
        r: 1.5,
        lines: [name, ...(floor ? [tr('floorDrawing.riserTo', { floor })] : [])],
      });
      continue;
    }

    const mm = Math.hypot(a.x - b.x, a.y - b.y);
    if (mm < 1) continue;
    const from = toPaper(a);
    const to = toPaper(b);
    out.legend.strokes.add(stroke);
    out.items.push({ kind: 'line', pts: [from, to], stroke, layer });

    const parts = [name];
    if (route.discipline === 'waste' && Math.abs(a.zMm - b.zMm) > 1e-6) {
      parts.push(tr('floorDrawing.slope', { slope: cz((Math.abs(a.zMm - b.zMm) / mm) * 100, 1) }));
      const arrow = arrowAt(a.zMm > b.zMm ? [from, to] : [to, from]);
      if (arrow)
        out.items.push({ kind: 'line', pts: arrow, stroke, closed: true, fill: true, layer });
    }
    const flow = route.discipline === 'ventilation' ? (flows.get(e.id) ?? null) : null;
    if (flow !== null) parts.push(tr('floorDrawing.airFlow', { flow: cz(flow, 0) }));
    const text = parts.join(' · ');
    const key = `${route.id}|${text}`;
    if (mm > (longest.get(key)?.mm ?? 0))
      longest.set(key, { mm, request: { layer, along: [from, to], lines: [text] } });
  }

  for (const u of Object.values(p.units)) {
    if (u.floorId !== floorId || !unitInDrawing(u.kind, trade)) continue;
    const at = toPaper(u);
    out.legend.units.add(u.kind);
    out.items.push(...unitShape(u.kind, at, tr(`services.short.${u.kind}`)));
    const lines = [
      ...(u.name ? [u.name] : []),
      ...(u.radiator ? [u.radiator] : []),
      ...flowLines(u, tr),
    ];
    if (lines.length) out.labels.push({ layer: unitTrade(u.kind), around: at, r: UNIT_R, lines });
  }
  // nejdřív značky, ty popisek ztratit nesmějí; pak úseky od nejdelšího
  out.labels.push(...[...longest.values()].sort((x, y) => y.mm - x.mm).map((x) => x.request));

  if (trade === 'heating' || trade === 'all') {
    const { rooms, loops } = floorHeating(p);
    for (const r of rooms) {
      const count = loops.filter((l) => l.roomId === r.roomId).length;
      out.rooms.set(
        r.roomId,
        [
          tr('floorDrawing.floorHeat', { spacing: r.spacingMm }),
          ...(count ? [tr('floorDrawing.floorLoops', { n: count })] : []),
        ].join(', '),
      );
    }
  }
  return out;
}

/** Šipka uprostřed úseku ve směru `from` → `to`; na úseku kratším než 6 mm není. */
function arrowAt([from, to]: [Pt, Pt]): Pt[] | null {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (len < 6) return null;
  const u = [(to[0] - from[0]) / len, (to[1] - from[1]) / len] as const;
  const m = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as const;
  const at = (s: number, n: number): Pt => [
    round(m[0] + u[0] * s - u[1] * n),
    round(m[1] + u[1] * s + u[0] * n),
  ];
  return [at(1.3, 0), at(-1.3, 0.9), at(-1.3, -0.9)];
}

// ---------------------------------------------------------------- umístění popisků

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** Odhad šířky textu; výkres písmo neměří. */
const widthOf = (s: string, size: number) => s.length * size * 0.56;

function textBox(i: Extract<DrawingItem, { kind: 'text' }>): Box {
  const w = widthOf(i.text, i.size);
  const s = i.anchor === 'start' ? 0 : i.anchor === 'end' ? -w : -w / 2;
  const up = i.size * 0.8;
  const down = i.size * 0.2;
  return i.angle === 0
    ? { x0: i.x + s, x1: i.x + s + w, y0: i.y - up, y1: i.y + down }
    : { x0: i.x - up, x1: i.x + down, y0: i.y - s - w, y1: i.y - s };
}

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Prochází úsečka obdélníkem? (Liang–Barsky) */
function crosses([ax, ay]: Pt, [bx, by]: Pt, k: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  for (const [d, lo, hi] of [
    [bx - ax, k.x0 - ax, k.x1 - ax],
    [by - ay, k.y0 - ay, k.y1 - ay],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (lo > 0 || hi < 0) return false;
      continue;
    }
    t0 = Math.max(t0, Math.min(lo / d, hi / d));
    t1 = Math.min(t1, Math.max(lo / d, hi / d));
  }
  return t0 < t1;
}

/**
 * Rozmístí popisky tak, aby neležely na textech, značkách a stěnách, a pokud to jde, ani na čarách. Popisek
 * úseku, který by zakryl jiný text, se vynechá; popisek značky zůstane na nejlepším místě.
 */
export function placeLabels(requests: readonly LabelRequest[], drawn: readonly DrawingItem[]) {
  const solid: Box[] = [];
  const lines: [Pt, Pt][] = [];
  const dark: Vec2[][] = [];
  for (const i of drawn) {
    if (i.kind !== 'text' && i.stroke === 'mask') continue;
    if (i.kind === 'text') solid.push(textBox(i));
    else if (i.kind === 'circle')
      solid.push({ x0: i.x - i.r, y0: i.y - i.r, x1: i.x + i.r, y1: i.y + i.r });
    else if (i.kind === 'rect') solid.push({ x0: i.x, y0: i.y, x1: i.x + i.w, y1: i.y + i.h });
    else {
      i.pts.slice(1).forEach((q, k) => lines.push([i.pts[k]!, q]));
      if (i.closed && i.pts.length > 2) lines.push([i.pts.at(-1)!, i.pts[0]!]);
      if (i.stroke === 'wall') dark.push(i.pts.map(([x, y]) => ({ x, y })));
    }
  }
  const out: Extract<DrawingItem, { kind: 'text' }>[] = [];
  for (const q of requests) {
    let best: { cost: number; hit: boolean; texts: typeof out } | null = null;
    for (const [order, texts] of candidates(q).entries()) {
      const boxes = texts.map(textBox);
      const hits = boxes.reduce(
        (n, b) =>
          n +
          solid.filter((o) => overlaps(b, o)).length +
          dark.filter((wall) =>
            [0, 1, 2, 3, 4, 5, 6].some((k) =>
              pointInPolygon(
                { x: b.x0 + ((b.x1 - b.x0) * k) / 6, y: b.y0 + ((b.y1 - b.y0) * k) / 6 },
                wall,
              ),
            ),
          ).length,
        0,
      );
      const cuts = boxes.reduce((n, b) => n + lines.filter(([a, c]) => crosses(a, c, b)).length, 0);
      const cost = hits * 1000 + cuts * 10 + order * 0.1;
      if (!best || cost < best.cost) best = { cost, hit: hits > 0, texts };
      if (hits + cuts === 0) break;
    }
    if (!best || (best.hit && 'along' in q)) continue;
    out.push(...best.texts);
    solid.push(...best.texts.map(textBox));
  }
  return out;
}

function candidates(q: LabelRequest) {
  const text = (
    x: number,
    y: number,
    s: string,
    anchor: 'start' | 'middle' | 'end',
    angle: 0 | -90 = 0,
  ) =>
    ({
      kind: 'text',
      x: round(x),
      y: round(y),
      text: s,
      size: TEXT,
      angle,
      anchor,
      layer: q.layer,
    }) as const;
  if ('around' in q) {
    const [x, y] = q.around;
    const n = q.lines.length;
    const rows = (at: number, dx: number, anchor: 'start' | 'middle' | 'end') =>
      q.lines.map((s, i) => text(x + dx, at + i * ROW, s, anchor));
    const mid = y + 0.6 - ((n - 1) * ROW) / 2;
    const far = q.r + 3;
    return [
      rows(y + q.r + ROW, 0, 'middle'),
      rows(y - q.r - 0.8 - (n - 1) * ROW, 0, 'middle'),
      rows(mid, q.r + 0.8, 'start'),
      rows(mid, -q.r - 0.8, 'end'),
      rows(y + q.r + 1.4, q.r, 'start'),
      rows(y + q.r + 1.4, -q.r, 'end'),
      rows(y - q.r - 0.4 - (n - 1) * ROW, q.r, 'start'),
      rows(y - q.r - 0.4 - (n - 1) * ROW, -q.r, 'end'),
      rows(y + far + ROW, 0, 'middle'),
      rows(y - far - 0.8 - (n - 1) * ROW, 0, 'middle'),
      rows(mid, far, 'start'),
      rows(mid, -far, 'end'),
    ];
  }
  const [[ax, ay], [bx, by]] = q.along;
  const upright = Math.abs(by - ay) > Math.abs(bx - ax);
  const gap = 0.9;
  // u svazku souběžných trubek se popisky skládají nad sebe vně svazku, k čáře je váže zkratka
  return [0, 1, 2].flatMap((row) =>
    [0.5, 0.3, 0.7, 0.15, 0.85].flatMap((t) => {
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      return [-gap - row * ROW, gap + TEXT * 0.75 + row * ROW].map((d) => [
        upright
          ? text(x + d, y, q.lines[0]!, 'middle', -90)
          : text(x, y + d, q.lines[0]!, 'middle'),
      ]);
    }),
  );
}

/** Média a profese v pořadí legendy. */
export const PIPE_ORDER: readonly PipeStroke[] = [
  'cold',
  'hot',
  'circulation',
  'irrigation',
  'water',
  'sewage',
  'heating',
  'gas',
  'supplyAir',
  'extractAir',
  'outdoorAir',
  'exhaustAir',
  'ventilation',
  'electrode',
  'airTermination',
  'downConductor',
  'bonding',
  'earthing',
];
