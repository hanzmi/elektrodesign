import type { CatalogItem } from '@ed/catalog';
import { CommandError, isPipe, UNIT_KINDS, type Id, type Opening, type Project } from '@ed/core';
import {
  type Vec2,
  add,
  alongOf,
  floorWalls,
  interiorPoint,
  normalize,
  openingEdges,
  perpLeft,
  resolveFloorRooms,
  resolvePlacement,
  scale as vscale,
  sideNormal,
  sub,
  distance,
  resolveDevice,
  stairTakeoff,
  wallJoints,
  wallOutlines,
} from '@ed/geometry';
import { disciplineOf } from '@ed/lowvoltage';
import type {
  DrawingItem,
  DrawingMeta,
  DrawingStroke,
  DrawingTranslate,
  FloorLayer,
} from '../panel/drawing';
import { defaultHeightMm } from '../placement';
import { labelOrientation, labelRowShift } from './label';
import type { FloorTrade } from './floor-trades';
import {
  PIPE_ORDER,
  placeLabels,
  planPipes,
  riserShape,
  routeInDrawing,
  unitInDrawing,
  unitShape,
} from './pipes';
import { type SymbolId, type SymbolShape, symbolDepthMm, symbolOf, symbolShapes } from './symbols';

/**
 * Výkres podlaží v měřítku (M8b): stěny v řezu, otvory, místnosti, prvky se značkami, štítky
 * obvodů, výšky u výjimek, trasy, legenda použitých značek, grafické měřítko a razítko.
 * Čistá funkce: model (mm) → list v mm papíru (y dolů), stejné položky jako schéma rozvaděče.
 */

export type FloorScale = 50 | 100;
export type FloorFormat = 'A3' | 'A2';
export interface FloorDrawingOptions {
  scale: FloorScale;
  format: FloorFormat;
  /** Obsah výkresu; bez hodnoty elektroinstalace. Stavba zůstává vždy celá. */
  trade?: FloorTrade | undefined;
}

/** Formáty na šířku, mm. */
export const FLOOR_SHEETS: Record<FloorFormat, { width: number; height: number }> = {
  A3: { width: 420, height: 297 },
  A2: { width: 594, height: 420 },
};

/** Co výkres potřebuje z položky katalogu. */
export type FloorItemInfo = Pick<CatalogItem, 'category' | 'mounting'> & {
  symbol?: string | null | undefined;
  defaultHeightMm: number | null;
};

export interface FloorDrawingSheet {
  width: number;
  height: number;
  items: DrawingItem[];
}

/** Kde na listu stojí značka prvku nebo jednotky, mm papíru. */
export interface FloorMark {
  kind: 'device' | 'unit';
  id: Id;
  x: number;
  y: number;
}

export interface FloorDrawing {
  sheet: FloorDrawingSheet;
  marks: FloorMark[];
  /** Obsah se do kreslicí plochy vešel; jinak přetéká a UI nabídne jiné měřítko nebo formát. */
  fits: boolean;
  /** Převod listu zpět do modelu: model = c + (papír − o) · scale (pro DXF). */
  toModel: { ox: number; oy: number; cx: number; cy: number; scale: number };
}

const MARGIN = 10;
/** Pravý sloupec s legendou a razítkem. */
const COLUMN = 95;
/** Rezerva kreslicí plochy nahoře (nadpis) a dole (grafické měřítko). */
const TOP = 16;
const BOTTOM = 16;
/** Velikost značky na papíře, mm (stejná při každém měřítku). */
const SYMBOL = 5;
/** Rezerva kolem obsahu na papíře pro značky a popisky, mm. */
const PAD = 8;
const STAMP_H = 44;

/** Na obrazovce smí být měřítko libovolné, na papíře jen `FloorScale`. */
type AnyScale = Omit<FloorDrawingOptions, 'scale'> & { scale: number };

function drawArea(o: Pick<FloorDrawingOptions, 'format'>) {
  const { width, height } = FLOOR_SHEETS[o.format];
  const x0 = MARGIN + 5;
  const y0 = MARGIN + TOP;
  const x1 = width - MARGIN - COLUMN - 5;
  const y1 = height - MARGIN - BOTTOM;
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/** Body modelu, které musí být na listu (obrysy stěn, prvky, kreslené trasy, místnosti). */
function contentPoints(p: Project, floorId: Id, trade: FloorTrade): Vec2[] {
  const pts: Vec2[] = [];
  const walls = floorWalls(p, floorId);
  for (const o of wallOutlines(walls).values()) pts.push(...o);
  for (const d of Object.values(p.devices)) {
    if (d.floorId !== floorId) continue;
    const r = resolveDevice(p, d);
    if (r) pts.push(r.pose);
  }
  for (const e of Object.values(p.routeEdges))
    if (routeInDrawing(p.routes[e.routeId]?.discipline ?? 'all', trade))
      for (const id of [e.a, e.b]) {
        const n = p.routeNodes[id];
        if (n?.floorId === floorId) pts.push(n);
      }
  for (const u of Object.values(p.units))
    if (u.floorId === floorId && unitInDrawing(u.kind, trade)) pts.push(u);
  for (const r of Object.values(p.rooms))
    if (r.floorId === floorId && r.boundary.kind === 'manual') pts.push(...r.boundary.polygon);
  return pts;
}

function extentOf(pts: readonly Vec2[]) {
  if (pts.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const q of pts) {
    minX = Math.min(minX, q.x);
    minY = Math.min(minY, q.y);
    maxX = Math.max(maxX, q.x);
    maxY = Math.max(maxY, q.y);
  }
  return { minX, minY, maxX, maxY };
}

function fitsArea(ext: ReturnType<typeof extentOf>, o: AnyScale): boolean {
  if (!ext) return true;
  const a = drawArea(o);
  return (
    (ext.maxX - ext.minX) / o.scale + 2 * PAD <= a.w &&
    (ext.maxY - ext.minY) / o.scale + 2 * PAD <= a.h
  );
}

/** Vejde se podlaží na list v daném měřítku a formátu? */
export function floorDrawingFits(p: Project, floorId: Id, o: FloorDrawingOptions): boolean {
  return fitsArea(extentOf(contentPoints(p, floorId, o.trade ?? 'electrical')), o);
}

const r2 = (v: number) => Math.round(v * 1000) / 1000;
const area2 = (m2: number) => m2.toFixed(2).replace('.', ',');

export function floorDrawing(
  p: Project,
  floorId: Id,
  o: AnyScale,
  itemOf: (catalogCode: string) => FloorItemInfo | null,
  circuitLabels: ReadonlyMap<Id, string>,
  tr: DrawingTranslate,
  meta: DrawingMeta,
): FloorDrawing {
  const floor = p.floors[floorId];
  if (!floor) throw new CommandError(`Podlaží ${floorId} neexistuje.`);
  const { width, height } = FLOOR_SHEETS[o.format];
  const area = drawArea(o);
  const trade = o.trade ?? 'electrical';
  const ext = extentOf(contentPoints(p, floorId, trade));
  const fits = fitsArea(ext, o);
  // obsah na střed kreslicí plochy
  const cx = ext ? (ext.minX + ext.maxX) / 2 : 0;
  const cy = ext ? (ext.minY + ext.maxY) / 2 : 0;
  const ox = area.x0 + area.w / 2;
  const oy = area.y0 + area.h / 2;
  const P = (q: Vec2): [number, number] => [
    r2(ox + (q.x - cx) / o.scale),
    r2(oy + (q.y - cy) / o.scale),
  ];

  const title = `floorDrawing.title.${trade}`;
  const pipes = planPipes(p, floorId, trade, P, tr);
  const items: DrawingItem[] = [];
  const marks: FloorMark[] = [];
  /** Položkám od indexu `from` bez vrstvy přiřadí vrstvu. */
  let mark = 0;
  const tag = (layer: FloorLayer) => {
    for (let i = mark; i < items.length; i++) if (!items[i]!.layer) items[i]!.layer = layer;
    mark = items.length;
  };
  const line = (stroke: DrawingStroke, pts: [number, number][], extra = {}) =>
    items.push({ kind: 'line', pts, stroke, ...extra });
  const text = (
    x: number,
    y: number,
    s: string,
    size: number,
    opts: { anchor?: 'start' | 'middle' | 'end'; bold?: boolean; angle?: 0 | -90 } = {},
  ) =>
    items.push({
      kind: 'text',
      x: r2(x),
      y: r2(y),
      text: s,
      size,
      angle: opts.angle ?? 0,
      anchor: opts.anchor ?? 'start',
      ...(opts.bold ? { bold: true } : {}),
    });

  // ---- stěny v řezu s vyříznutými otvory
  const walls = floorWalls(p, floorId);
  for (const x of wallPieces(p, floorId)) line('wall', x.map(P), { closed: true, fill: true });

  // ---- schodiště: stupně a výstupní čára se šipkou, ve vyšším podlaží nic
  for (const s of p.stairs ?? []) {
    if (s.floorId !== floorId) continue;
    const { steps, line: path, risers, riserMm } = stairTakeoff(p, s);
    for (const x of steps) line('symbol', x.polygon.map(P), { closed: true });
    line('symbol', path.map(P));
    const [from, to] = [path.at(-2)!, path.at(-1)!];
    const u = normalize(sub(to, from));
    const back = sub(to, vscale(u, 2 * o.scale));
    const n = vscale(perpLeft(u), o.scale);
    line('symbol', [P(add(back, n)), P(to), P(sub(back, n))]);
    if (riserMm !== null) {
      const at = P(steps[0]!.polygon[0]!);
      text(at[0], at[1] - 1, `${risers} × ${Math.round(riserMm)}/${Math.round(s.treadMm)}`, 2);
    }
  }
  tag('walls');
  // ---- otvory
  const wallById = new Map(walls.map((w) => [w.id, w]));
  for (const op of Object.values(p.openings)) {
    const w = wallById.get(op.wallId);
    if (!w) continue;
    drawOpening(op, w, line, P);
  }

  tag('openings');
  // ---- místnosti
  const { rooms } = resolveFloorRooms(p, floorId);
  for (const rr of rooms) {
    const room = p.rooms[rr.id]!;
    if (!rr.polygon) continue;
    const c = interiorPoint(rr.polygon);
    if (!c) continue;
    const [x, y] = P(c);
    const head = [room.number, room.name].filter(Boolean).join(' ');
    if (head) text(x, y, head, 2.5, { anchor: 'middle', bold: true });
    if (rr.areaM2 !== null)
      text(x, y + 3.2, tr('floorDrawing.area', { area: area2(rr.areaM2) }), 2.2, {
        anchor: 'middle',
      });
    const heat = pipes.rooms.get(rr.id);
    if (heat) text(x, y + 6.2, heat, 2, { anchor: 'middle' });
  }

  tag('rooms');
  // ---- trasy a stoupačky
  let hasRoute = false;
  let hasRiser = false;
  for (const e of Object.values(p.routeEdges)) {
    const discipline = p.routes[e.routeId]?.discipline ?? 'all';
    if (isPipe(discipline) || !routeInDrawing(discipline, trade)) continue;
    const a = p.routeNodes[e.a];
    const b = p.routeNodes[e.b];
    if (!a || !b) continue;
    if (e.laying === 'riser' || a.floorId !== b.floorId) {
      const here = a.floorId === floorId ? a : b.floorId === floorId ? b : null;
      if (!here) continue;
      hasRiser = true;
      const [x, y] = P(here);
      items.push({ kind: 'circle', x, y, r: 1.5, stroke: 'symbol' });
      line('symbol', [
        [r2(x - 1.06), r2(y + 1.06)],
        [r2(x + 1.06), r2(y - 1.06)],
      ]);
      continue;
    }
    if (a.floorId !== floorId) continue;
    hasRoute = true;
    line('route', [P(a), P(b)]);
  }

  tag('routes');
  items.push(...pipes.items);
  for (const u of Object.values(p.units))
    if (u.floorId === floorId && unitInDrawing(u.kind, trade)) {
      const [x, y] = P(u);
      marks.push({ kind: 'unit', id: u.id, x, y });
    }
  // ---- prvky
  type Legend = { key: string; symbol: SymbolId | null; heights: Set<number | null> };
  const legend = new Map<string, Legend>();
  for (const d of Object.values(p.devices).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (d.floorId !== floorId) continue;
    const r = resolveDevice(p, d);
    if (!r) continue;
    const item = itemOf(d.catalogCode);
    const sym = item ? symbolOf({ symbol: item.symbol ?? null, category: item.category }) : null;
    if (!deviceInDrawing(trade, item, sym)) continue;
    const key = sym
      ? `floorDrawing.symbol.${sym}`
      : `catalog.category.${item?.category ?? 'other'}`;
    const entry = legend.get(key) ?? { key, symbol: sym, heights: new Set() };
    const def = item ? defaultHeightMm(p, item) : null;
    entry.heights.add(def);
    legend.set(key, entry);

    // poloha značky na papíře; členové rámečku vedle sebe (vodorovně) nebo nad sebou
    let at = P(r.pose);
    const rot = r.pose.rotationDeg;
    const facing: Vec2 = { x: Math.cos((rot * Math.PI) / 180), y: Math.sin((rot * Math.PI) / 180) };
    const pl = d.placement;
    // svislý rámeček pokračuje do místnosti, proto má popisky vedle
    let aside: Vec2 | null = null;
    if (pl.kind === 'assembly') {
      const a = p.assemblies[pl.assemblyId];
      const base = a ? resolvePlacement(p, a.placement) : null;
      if (a && base) {
        const index = a.members.indexOf(d.id);
        if (a.orientation === 'vertical') aside = alongOf(base.rotationDeg);
        const pitch = Math.max(a.pitchMm / o.scale, SYMBOL);
        const axis = a.orientation === 'horizontal' ? alongOf(base.rotationDeg) : facing;
        const k = a.orientation === 'horizontal' ? index - (a.members.length - 1) / 2 : index;
        const b0 = P(base);
        at = [r2(b0[0] + axis.x * k * pitch), r2(b0[1] + axis.y * k * pitch)];
      }
    }
    const centered = r.pose.wallId === null;
    const shapes = sym ? symbolShapes(sym, SYMBOL, centered) : genericShapes(centered);
    const half = centered ? 0 : (sym ? symbolDepthMm(sym, SYMBOL) : SYMBOL * 0.6) / 2;
    marks.push({
      kind: 'device',
      id: d.id,
      x: r2(at[0] + facing.x * half),
      y: r2(at[1] + facing.y * half),
    });
    tag('labels'); // popisky předchozího prvku
    placeShapes(shapes, at, rot, items);
    tag('devices');

    // popisky: štítek obvodu, výška jen u výjimky
    const lines: string[] = [];
    const lbl = circuitLabels.get(d.id);
    if (lbl) lines.push(lbl);
    if (d.mounting === 'wall' && r.heightMm !== def)
      lines.push(tr('floorDrawing.height', { height: r.heightMm ?? '?' }));
    if (lines.length) {
      const depth = sym ? symbolDepthMm(sym, SYMBOL) : SYMBOL * 0.6;
      const dir = aside ?? facing;
      const start = aside
        ? add(vscale(facing, depth / 2), vscale(aside, SYMBOL * 0.55))
        : vscale(facing, depth + 0.8);
      const from = centered ? { x: 0, y: depth / 2 + SYMBOL * 0.5 } : start;
      const { angle, anchor } = centered
        ? { angle: 0 as const, anchor: 'middle' as const }
        : labelOrientation(dir);
      lines.forEach((s, i) => {
        // 0,7 mm je z osy řádku na účaří
        const row = labelRowShift(angle, 0.7 + (i - (lines.length - 1) / 2) * 2.2);
        text(at[0] + from.x + row.x, at[1] + from.y + row.y, s, 1.8, { anchor, angle });
      });
    }
  }

  tag('labels');
  items.push(...placeLabels(pipes.labels, items));
  // ---- rámeček, nadpis, grafické měřítko
  items.push({
    kind: 'rect',
    x: MARGIN,
    y: MARGIN,
    w: width - 2 * MARGIN,
    h: height - 2 * MARGIN,
    stroke: 'frame',
  });
  const colX = width - MARGIN - COLUMN;
  line('frame', [
    [colX, MARGIN],
    [colX, height - MARGIN],
  ]);
  text(MARGIN + 5, MARGIN + 9, tr(title, { floor: floor.name }), 4.5, {
    bold: true,
  });
  text(MARGIN + 5, MARGIN + 14, tr('floorDrawing.scale', { scale: o.scale }), 2.6);
  // 5 m po 1 m
  const seg = 1000 / o.scale;
  const sx = MARGIN + 5;
  const sy = height - MARGIN - 8;
  for (let i = 0; i < 5; i++) {
    items.push({
      kind: 'rect',
      x: r2(sx + i * seg),
      y: sy,
      w: r2(seg),
      h: 1.5,
      stroke: 'thin',
      ...(i % 2 === 0 ? { fill: true } : {}),
    });
    text(sx + i * seg, sy + 4.5, String(i), 2, { anchor: 'middle' });
  }
  text(sx + 5 * seg, sy + 4.5, '5 m', 2, { anchor: 'middle' });

  // ---- legenda
  let ly = MARGIN + 9;
  text(colX + 5, ly, tr('floorDrawing.legend'), 3.5, { bold: true });
  ly += 7;
  const maxY = height - MARGIN - STAMP_H - 6;
  type Row = { draw: () => void; text: string; note?: string };
  const sample = (stroke: DrawingStroke) =>
    line(stroke, [
      [colX + 4, r2(ly - 1)],
      [colX + 13, r2(ly - 1)],
    ]);
  const strokes = PIPE_ORDER.filter((x) => pipes.legend.strokes.has(x));
  const rows: Row[] = [...legend.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((e) => {
      const [only, ...more] = [...e.heights];
      return {
        draw: () =>
          placeShapes(
            e.symbol ? symbolShapes(e.symbol, SYMBOL, false) : genericShapes(false),
            [colX + 4, r2(ly - 1)],
            0,
            items,
          ),
        text: tr(e.key),
        ...(only != null && !more.length
          ? { note: tr('floorDrawing.defaultHeight', { height: only }) }
          : {}),
      };
    });
  for (const kind of UNIT_KINDS)
    if (pipes.legend.units.has(kind))
      rows.push({
        draw: () =>
          items.push(
            ...unitShape(kind, [colX + 8, r2(ly - 1)], tr(`services.short.${kind}`), 'sheet'),
          ),
        text: tr(`services.kind.${kind}`),
      });
  for (const x of strokes)
    rows.push({
      draw: () => sample(x),
      text: tr(`floorDrawing.pipeLegend.${x}`),
    });
  if (pipes.legend.riser)
    rows.push({
      draw: () => items.push(...riserShape([colX + 8, r2(ly - 1)], strokes[0]!, 'sheet')),
      text: tr('floorDrawing.pipeRiser'),
    });
  if (hasRoute) rows.push({ draw: () => sample('route'), text: tr('floorDrawing.route') });
  if (hasRiser)
    rows.push({
      draw: () =>
        items.push({ kind: 'circle', x: colX + 8, y: r2(ly - 1), r: 1.5, stroke: 'symbol' }),
      text: tr('floorDrawing.riser'),
    });
  // víc položek než místa: řádky se stáhnou, zbytek se přizná
  const pitch = Math.min(8, Math.max(5.2, (maxY - ly) / Math.max(1, rows.length - 1)));
  const room = Math.floor((maxY - ly) / pitch + 1e-6) + 1;
  const shown = rows.length > room ? rows.slice(0, room - 1) : rows;
  for (const row of shown) {
    row.draw();
    const tight = pitch < 7;
    text(colX + 17, ly, row.text + (tight && row.note ? `, ${row.note}` : ''), 2.4);
    if (row.note && !tight) text(colX + 17, ly + 3, row.note, 2);
    ly += pitch;
  }
  if (shown.length < rows.length)
    text(colX + 17, ly, tr('floorDrawing.legendMore', { n: rows.length - shown.length }), 2.4);

  // ---- razítko
  const stx = colX;
  const sty = height - MARGIN - STAMP_H;
  line('frame', [
    [stx, sty],
    [width - MARGIN, sty],
  ]);
  for (const yy of [sty + 10, sty + 18, sty + 25, sty + 32, sty + 38])
    line('thin', [
      [stx, yy],
      [width - MARGIN, yy],
    ]);
  text(stx + 3, sty + 7, p.name, 3.6, { bold: true });
  text(stx + 3, sty + 15, tr(title, { floor: floor.name }), 2.6);
  text(stx + 3, sty + 22.5, tr('floorDrawing.scale', { scale: o.scale }), 2.2);
  text(stx + 48, sty + 22.5, tr('panelDrawing.date', { date: meta.date }), 2.2);
  text(stx + 3, sty + 29.5, tr('panelDrawing.profile', { profile: p.rulesProfile }), 2.2);
  text(stx + 3, sty + 36, tr('panelDrawing.format', { version: p.schemaVersion }), 2.2);
  text(stx + 3, sty + 42, tr('panelDrawing.legalNote'), 2, { bold: true });

  tag('sheet');
  return {
    sheet: { width, height, items },
    marks,
    fits,
    toModel: { ox, oy, cx, cy, scale: o.scale },
  };
}

/** Značka nejblíž bodu listu, nejvýš `reach` mm papíru daleko. */
export function nearestMark(d: FloorDrawing, x: number, y: number, reach: number) {
  let best: FloorMark | null = null;
  let gap = reach;
  for (const m of d.marks) {
    const far = Math.hypot(m.x - x, m.y - y);
    if (far <= gap) [best, gap] = [m, far];
  }
  return best;
}

/** Prvky elektro ve výkresu podle obsahu; u uzemnění jen přípojnice a vývody pospojování. */
function deviceInDrawing(trade: FloorTrade, item: FloorItemInfo | null, sym: SymbolId | null) {
  switch (trade) {
    case 'electrical':
    case 'all':
      return true;
    case 'lowVoltage':
      return !!item && disciplineOf(item.category) === 'lowVoltage';
    case 'earthing':
      return sym === 'met' || sym === 'bonding';
    default:
      return false;
  }
}

/** Prvek bez české značky: kroužek (podrobnosti v legendě podle kategorie). */
function genericShapes(centered: boolean): SymbolShape[] {
  const r = SYMBOL * 0.3;
  return [{ kind: 'circle', x: centered ? 0 : r, y: 0, r, stroke: true, fill: false }];
}

/** Tvary značky natočené o `rotDeg` a posunuté do `at` (mm papíru). */
function placeShapes(
  shapes: readonly SymbolShape[],
  at: [number, number],
  rotDeg: number,
  items: DrawingItem[],
) {
  const a = (rotDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const T = (x: number, y: number): [number, number] => [
    r2(at[0] + x * c - y * s),
    r2(at[1] + x * s + y * c),
  ];
  for (const sh of shapes) {
    switch (sh.kind) {
      case 'line':
        items.push({
          kind: 'line',
          pts: sh.pts.map(([x, y]) => T(x, y)),
          stroke: 'symbol',
          ...(sh.closed ? { closed: true } : {}),
          ...(sh.fill ? { fill: true } : {}),
        });
        break;
      case 'circle': {
        const [x, y] = T(sh.x, sh.y);
        items.push({
          kind: 'circle',
          x,
          y,
          r: r2(sh.r),
          stroke: 'symbol',
          ...(sh.fill ? { fill: true } : {}),
        });
        break;
      }
      case 'rect': {
        const pts = [
          T(sh.x, sh.y),
          T(sh.x + sh.w, sh.y),
          T(sh.x + sh.w, sh.y + sh.h),
          T(sh.x, sh.y + sh.h),
        ];
        items.push({
          kind: 'line',
          pts,
          stroke: 'symbol',
          closed: true,
          ...(sh.fill ? { fill: true } : {}),
        });
        break;
      }
      case 'text': {
        const [x, y] = T(sh.x, sh.y);
        items.push({
          kind: 'text',
          x,
          y: r2(y + sh.size * 0.35),
          text: sh.text,
          size: r2(sh.size),
          angle: 0,
          anchor: 'middle',
        });
        break;
      }
    }
  }
}

/** Zdivo podlaží v řezu s vyříznutými otvory, v souřadnicích podlaží. */
export function wallPieces(p: Project, floorId: Id): Vec2[][] {
  const out: Vec2[][] = [];
  const walls = floorWalls(p, floorId);
  const outlines = wallOutlines(walls);
  const openingsOf = new Map<Id, Opening[]>();
  for (const op of Object.values(p.openings)) {
    const list = openingsOf.get(op.wallId) ?? [];
    list.push(op);
    openingsOf.set(op.wallId, list);
  }
  for (const w of walls) {
    const ol = outlines.get(w.id);
    if (!ol) continue;
    const len = distance(w.a, w.b);
    if (len === 0) continue;
    const u = normalize(sub(w.b, w.a));
    const nl = vscale(perpLeft(u), w.thicknessMm / 2);
    const at = (s: number) => add(w.a, vscale(u, s));
    const cuts = (openingsOf.get(w.id) ?? [])
      .map((op) => openingEdges({ wallLengthMm: len, offsetMm: op.offsetMm, widthMm: op.widthMm }))
      .map((e) => ({ s0: Math.max(0, e.startMm), s1: Math.min(len, e.endMm) }))
      .filter((e) => e.s1 > e.s0)
      .sort((a, b) => a.s0 - b.s0);
    const solid: { s0: number; s1: number }[] = [];
    let s = 0;
    for (const c of cuts) {
      if (c.s0 > s) solid.push({ s0: s, s1: c.s0 });
      s = Math.max(s, c.s1);
    }
    if (s < len) solid.push({ s0: s, s1: len });
    for (const seg of solid) {
      const sl = seg.s0 === 0 ? ol[0] : add(at(seg.s0), nl);
      const sr = seg.s0 === 0 ? ol[3] : sub(at(seg.s0), nl);
      const el = seg.s1 === len ? ol[1] : add(at(seg.s1), nl);
      const er = seg.s1 === len ? ol[2] : sub(at(seg.s1), nl);
      out.push([sl, el, er, sr]);
    }
  }
  for (const j of wallJoints(walls, outlines)) if (j.length >= 3) out.push(j);
  return out;
}

/** Body oblouku se středem c od bodu from k bodu to (kratší cestou). */
function arcBetween(c: Vec2, from: Vec2, to: Vec2, n = 16): Vec2[] {
  const r = distance(c, from);
  const a0 = Math.atan2(from.y - c.y, from.x - c.x);
  let a1 = Math.atan2(to.y - c.y, to.x - c.x);
  while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
  while (a1 - a0 < -Math.PI) a1 += 2 * Math.PI;
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
  }
  return out;
}

export function drawOpening(
  op: Opening,
  w: { a: Vec2; b: Vec2; thicknessMm: number },
  line: (stroke: DrawingStroke, pts: [number, number][], extra?: object) => void,
  P: (q: Vec2) => [number, number],
) {
  const len = distance(w.a, w.b);
  if (len === 0) return;
  const dir = normalize(sub(w.b, w.a)); // od startu ke konci
  const t = w.thicknessMm;
  const at = (s: number) => add(w.a, vscale(dir, s));
  const s0 = op.offsetMm - op.widthMm / 2;
  const s1 = op.offsetMm + op.widthMm / 2;
  const face = (s: number, side: 'left' | 'right', k = 0.5) =>
    add(at(s), vscale(sideNormal(dir, side), t * k));
  const leaf = (hinge: 'start' | 'end', side: 'left' | 'right', from: number, to: number) => {
    const h = face(hinge === 'start' ? from : to, side);
    const other = face(hinge === 'start' ? to : from, side);
    const width = Math.abs(to - from);
    const open = add(h, vscale(sideNormal(dir, side), width));
    line('wire', [P(h), P(open)]);
    line('hidden', arcBetween(h, open, other).map(P));
  };
  switch (op.kind) {
    case 'window':
      line('thin', [P(face(s0, 'left')), P(face(s1, 'left'))]);
      line('thin', [P(face(s0, 'right')), P(face(s1, 'right'))]);
      line('thin', [P(at(s0)), P(at(s1))]);
      break;
    case 'door':
      if (op.swing) leaf(op.swing.hinge, op.swing.side, s0, s1);
      break;
    case 'frenchDoor':
      if (op.swing) {
        leaf('start', op.swing.side, s0, op.offsetMm);
        leaf('end', op.swing.side, op.offsetMm, s1);
      }
      break;
    case 'pocketDoor': {
      const start = op.swing?.hinge !== 'end';
      const p0 = start ? s0 - op.widthMm : s1;
      const p1 = start ? s0 : s1 + op.widthMm;
      line(
        'hidden',
        [
          P(face(p0, 'left', 0.25)),
          P(face(p1, 'left', 0.25)),
          P(face(p1, 'right', 0.25)),
          P(face(p0, 'right', 0.25)),
        ],
        { closed: true },
      );
      line('wire', [
        P(at(start ? s0 - op.widthMm * 0.9 : s1 - op.widthMm * 0.2)),
        P(at(start ? s0 + op.widthMm * 0.2 : s1 + op.widthMm * 0.9)),
      ]);
      break;
    }
    case 'liftSlide':
    case 'tiltSlide':
      line('thin', [P(face(s0, 'left', 1 / 6)), P(face(s1, 'left', 1 / 6))]);
      line('thin', [P(face(s0, 'right', 1 / 6)), P(face(s1, 'right', 1 / 6))]);
      break;
    case 'gate':
      line('hidden', [P(at(s0)), P(at(s1))]);
      break;
    case 'passage':
      break;
  }
}

// ---------------------------------------------------------------- DXF (M8d)

/** Vrstvy DXF výkresu podlaží (Q58) a jejich barvy ACI. */
export const FLOOR_DXF_LAYERS: Record<FloorLayer, { name: string; color: number }> = {
  walls: { name: 'E-STENY', color: 8 },
  openings: { name: 'E-OTVORY', color: 7 },
  rooms: { name: 'E-MISTNOSTI', color: 7 },
  devices: { name: 'E-PRVKY', color: 1 },
  labels: { name: 'E-POPISKY', color: 7 },
  routes: { name: 'E-TRASY', color: 1 },
  water: { name: 'V-VODA', color: 5 },
  waste: { name: 'V-KANALIZACE', color: 34 },
  heating: { name: 'T-TOPENI', color: 30 },
  gas: { name: 'T-PLYN', color: 2 },
  ventilation: { name: 'VZT-POTRUBI', color: 4 },
  earthing: { name: 'E-UZEMNENI', color: 3 },
  sheet: { name: 'E-RAZITKO', color: 7 },
};

/** Styly čar, které se kreslí čárkovaně (shodně s `@ed/io` VECTOR_STROKES). */
export const DASHED_STROKES: ReadonlySet<DrawingStroke> = new Set<DrawingStroke>([
  'route',
  'hidden',
  'n',
  'pe',
  'hot',
  'circulation',
  'irrigation',
  'extractAir',
  'outdoorAir',
  'exhaustAir',
  'electrode',
  'bonding',
  'water',
  'ventilation',
  'earthing',
]);

/** Entity DXF (tvar shodný s `@ed/io` DxfDocument; electrical na io nezávisí). */
export type FloorDxfEntity =
  | {
      kind: 'line';
      layer: string;
      pts: [number, number][];
      closed?: boolean;
      fill?: boolean;
      dashed?: boolean;
    }
  | {
      kind: 'circle';
      layer: string;
      x: number;
      y: number;
      r: number;
      fill?: boolean;
      dashed?: boolean;
    }
  | {
      kind: 'text';
      layer: string;
      x: number;
      y: number;
      text: string;
      size: number;
      angle: number;
      anchor: 'start' | 'middle' | 'end';
    };

export interface FloorDxf {
  layers: { name: string; color: number }[];
  dash: number[];
  entities: FloorDxfEntity[];
}

/**
 * Výkres podlaží v souřadnicích modelu 1:1 v mm s osou y nahoru (Q56): půdorys v reálných
 * rozměrech, značky, texty, legenda a razítko zvětšené měřítkem vedle půdorysu.
 */
export function floorDrawingDxf(d: FloorDrawing): FloorDxf {
  const { ox, oy, cx, cy, scale } = d.toModel;
  const X = (x: number) => r2(cx + (x - ox) * scale);
  const Y = (y: number) => r2(-(cy + (y - oy) * scale));
  const pt = ([x, y]: [number, number]): [number, number] => [X(x), Y(y)];
  const layerOf = (i: DrawingItem) => FLOOR_DXF_LAYERS[i.layer ?? 'sheet'].name;
  // bílý podklad značek je jen pro papír a obrazovku
  const drawn = d.sheet.items.filter((i) => i.kind === 'text' || i.stroke !== 'mask');
  const entities: FloorDxfEntity[] = drawn.map((i): FloorDxfEntity => {
    const layer = layerOf(i);
    switch (i.kind) {
      case 'line':
        return {
          kind: 'line',
          layer,
          pts: i.pts.map(pt),
          ...(i.closed ? { closed: true } : {}),
          ...(i.fill ? { fill: true } : {}),
          ...(DASHED_STROKES.has(i.stroke) ? { dashed: true } : {}),
        };
      case 'rect':
        return {
          kind: 'line',
          layer,
          pts: (
            [
              [i.x, i.y],
              [i.x + i.w, i.y],
              [i.x + i.w, i.y + i.h],
              [i.x, i.y + i.h],
            ] as [number, number][]
          ).map(pt),
          closed: true,
          ...(i.fill ? { fill: true } : {}),
        };
      case 'circle':
        return {
          kind: 'circle',
          layer,
          x: X(i.x),
          y: Y(i.y),
          r: r2(i.r * scale),
          ...(i.fill ? { fill: true } : {}),
          ...(DASHED_STROKES.has(i.stroke) ? { dashed: true } : {}),
        };
      case 'text':
        return {
          kind: 'text',
          layer,
          x: X(i.x),
          y: Y(i.y),
          text: i.text,
          size: r2(i.size * scale),
          angle: -i.angle,
          anchor: i.anchor,
        };
    }
  });
  const used = new Set(entities.map((e) => e.layer));
  return {
    layers: Object.values(FLOOR_DXF_LAYERS).filter((l) => used.has(l.name)),
    dash: [r2(2 * scale), r2(-1 * scale)],
    entities,
  };
}
