import {
  type DrawingFormat,
  type DrawingNote,
  type DrawingSection,
  type Id,
  type NoteAnchor,
  type Project,
  emptyDrawingSet,
  noteAnchored,
} from '@ed/core';
import {
  type OpeningView,
  type OrthoLine,
  type Solid,
  TOP_FRAME,
  type Vec2,
  type VisualPatch,
  applyPlacement,
  buildingSection,
  equipmentOutline,
  floorWalls,
  interiorPoint,
  openingSchedule,
  openingViews,
  orthoLines,
  planOrientation,
  plotReport,
  pointInPolygon,
  resolveFloorRooms,
  roofSection,
  roomFloors,
  sceneModel,
  sceneRoof,
  sideFrame,
  stairTakeoff,
  terrainAt,
  visualScene,
  wallOutlines,
} from '@ed/geometry';
import type { DrawingItem, DrawingStroke, DrawingTranslate, FloorLayer } from '../panel/drawing';
import { drawOpening, wallPieces } from './floor-drawing';

/**
 * Sada stavebních výkresů: půdorysy, střecha, řezy, pohledy a výpis otvorů. Všechno se kreslí z
 * jednoho návrhu, takže posun okna se objeví ve všech listech. List je v mm papíru (y dolů).
 */
export type SetSheetKind = 'floor' | 'roof' | 'section' | 'facade' | 'schedule';
export interface SetView {
  title: string;
  scale: number;
  /** model = c + (papír − o) · scale; u svislých pohledů je y záporná výška. */
  toModel: { ox: number; oy: number; cx: number; cy: number; scale: number };
  /** Výřez na listu, mm. */
  box: Box;
  items: DrawingItem[];
}
export interface SetHit extends Box {
  kind: NoteAnchor;
  id: Id;
}
export interface SetSheet {
  /** A101, A201… */
  number: string;
  title: string;
  kind: SetSheetKind;
  width: number;
  height: number;
  /** Všechno k vykreslení: pohledy, texty listu i razítko. */
  items: DrawingItem[];
  views: SetView[];
  /** Kde na listu je který prvek projektu. */
  hits: SetHit[];
  /** Otisk obsahu bez razítka; pozná se podle něj změna od vydané revize. */
  fingerprint: string;
  state: 'draft' | 'changed' | 'issued';
  fits: boolean;
}
export interface BuildingSet {
  sheets: SetSheet[];
  /** Poznámky, jejichž prvek už v projektu není. */
  orphans: DrawingNote[];
  /** Co na výkrese chybí a proč: klíče `drawingSet.gap.*`. */
  gaps: { code: SetGap; n: number }[];
  /** Listy, které poslední revize měla a sada už nemá. */
  dropped: string[];
}
export type SetGap = 'north' | 'terrain' | 'roofPitch' | 'openings' | 'notes' | 'scale';
export interface SetOptions {
  date: string;
  /** Vynechá název stavby, adresu, investora a autora. */
  anonymous?: boolean;
  /** Jen tyhle druhy listů; čísla zůstávají jako v celé sadě. */
  only?: readonly string[];
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Pt = [number, number];

export const SET_PAPER: Record<DrawingFormat, { width: number; height: number; column: number }> = {
  A4: { width: 297, height: 210, column: 66 },
  A3: { width: 420, height: 297, column: 85 },
  A2: { width: 594, height: 420, column: 95 },
  A1: { width: 841, height: 594, column: 95 },
};
const MARGIN = 10;
const SCALES = [50, 100, 200, 500];
const STAMP_H = 52;
/** Křídlo otevřené ven se vejde před první řadu kót, mm papíru. */
const SWING = 8;
const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
const dec = (v: number, digits: number) => v.toFixed(digits).replace('.', ',').replace('-', '−');
/** Výšková kóta v metrech: ±0,000, +2,700, −0,800. */
export const levelText = (mm: number) =>
  (Math.round(mm) === 0 ? '±' : mm > 0 ? '+' : '') + dec(Math.round(mm) / 1000, 3);
const mm = (v: number) => String(Math.round(v));
/** Odhad šířky textu, mm papíru. */
const wide = (s: string, size: number) => s.length * size * 0.56;
function cut(s: string, size: number, max: number) {
  if (wide(s, size) <= max) return s;
  return s.slice(0, Math.max(1, Math.floor(max / (size * 0.56)) - 1)).trimEnd() + '…';
}

/** Tužka: sbírá položky a dává jim vrstvu. */
class Pen {
  items: DrawingItem[] = [];
  layer: FloorLayer = 'sheet';
  line = (stroke: DrawingStroke, pts: readonly Pt[], extra: object = {}) => {
    this.items.push({
      ...{ kind: 'line', stroke, layer: this.layer },
      ...extra,
      pts: pts.map(([x, y]) => [r3(x), r3(y)]),
    });
  };
  text = (
    [x, y]: Pt,
    text: string,
    size: number,
    o: { anchor?: 'start' | 'middle' | 'end'; bold?: boolean; angle?: number } = {},
  ) => {
    this.items.push({
      ...{ kind: 'text', x: r3(x), y: r3(y), text, size, layer: this.layer },
      ...{ angle: o.angle ?? 0, anchor: o.anchor ?? 'start' },
      ...(o.bold && { bold: true }),
    });
  };
  circle = ([x, y]: Pt, r: number, stroke: DrawingStroke, fill = false) => {
    const at = { x: r3(x), y: r3(y), r };
    this.items.push({ kind: 'circle', ...at, stroke, layer: this.layer, ...(fill && { fill }) });
  };
}
/** Pohled umístěný na listu; kreslí se v mm skutečnosti (x doprava, y dolů). */
class Scene extends Pen {
  P: (q: Vec2) => Pt;
  toModel: SetView['toModel'];
  constructor(
    public box: Box,
    public extent: Extent,
    public scale: number,
  ) {
    super();
    const [ox, oy] = [box.x + box.w / 2, box.y + box.h / 2];
    const cx = (extent.x0 + extent.x1) / 2;
    const cy = (extent.y0 + extent.y1) / 2;
    this.toModel = { ox, oy, cx, cy, scale };
    this.P = (q) => [r3(ox + (q.x - cx) / scale), r3(oy + (q.y - cy) / scale)];
  }
  view = (title: string): SetView => ({
    ...{ title, scale: this.scale, toModel: this.toModel, box: this.box, items: this.items },
  });
}
interface Extent {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
function extentOf(points: readonly Vec2[]): Extent {
  const range = (k: 'x' | 'y') => {
    let [a, b] = [Infinity, -Infinity];
    for (const q of points) [a, b] = [Math.min(a, q[k]), Math.max(b, q[k])];
    return [a, b] as const;
  };
  const [x0, x1] = range('x');
  const [y0, y1] = range('y');
  return { x0, y0, x1, y1 };
}

export function buildingSet(p: Project, tr: DrawingTranslate, o: SetOptions): BuildingSet {
  const set = p.drawings ?? emptyDrawingSet();
  const paper = SET_PAPER[set.format];
  const { width, height } = paper;
  const column = width - MARGIN - paper.column;
  const area: Box = {
    ...{ x: MARGIN + 3, y: MARGIN + 14 },
    ...{ w: column - MARGIN - 6, h: height - 2 * MARGIN - 14 - 12 },
  };
  const gaps = new Map<SetGap, number>();
  const gap = (code: SetGap, n = 1) => gaps.set(code, (gaps.get(code) ?? 0) + n);
  const schedule = openingSchedule(p);
  const rowOf = new Map(schedule.flatMap((g) => g.rows.map((r) => [r.id, r] as const)));
  const view = openingViews(p);
  const views = new Map<Id, OpeningView>();
  for (const id of rowOf.keys()) {
    const v = view(id);
    if (v) views.set(id, v);
    else gap('openings');
  }
  const scene = visualScene(p);
  const orientation = planOrientation(p.energy?.topAzimuthDeg);
  if (!orientation) gap('north');
  const ground = groundLine(p, scene.groundMm);
  if (!ground.known) gap('terrain');
  const orphans = set.notes.filter((n) => !noteAnchored(p, n));
  if (orphans.length) gap('notes', orphans.length);
  const sheets: SetSheet[] = [];

  /** Největší měřítko, ve kterém se všechny pohledy vejdou do svých výřezů. */
  function fit(boxes: readonly Box[], extents: readonly Extent[], space: number, reachMm = 0) {
    const ok = (scale: number) => {
      const pad = space + Math.max(0, reachMm / scale - SWING);
      return extents.every(
        (e, i) =>
          (e.x1 - e.x0) / scale + 2 * pad <= boxes[i % boxes.length]!.w &&
          (e.y1 - e.y0) / scale + 2 * pad <= boxes[i % boxes.length]!.h,
      );
    };
    const scale = set.scale ?? SCALES.find(ok) ?? SCALES.at(-1)!;
    return { scale, fits: ok(scale) };
  }

  function push(
    x: Pick<SetSheet, 'number' | 'title' | 'kind' | 'fits'> & {
      scenes: { scene: Scene; title: string }[];
      hits: SetHit[];
      extra?: (pen: Pen, colX: number) => void;
    },
  ) {
    if (o.only && !o.only.includes(x.number)) return;
    if (!x.fits) gap('scale');
    const pen = new Pen();
    const scale = x.scenes[0]?.scene.scale;
    for (const { scene: s, title } of x.scenes)
      if (x.scenes.length > 1) {
        pen.text([s.box.x + 2, s.box.y + 4], title, 3, { bold: true });
      }
    // úsečka patří ke spodnímu pohledu, pod kterým leží
    const lowest = x.scenes
      .map((y) => y.scene)
      .reduceRight<Scene | null>((a, b) => {
        return a && a.box.y > b.box.y ? a : b;
      }, null);
    if (lowest) scaleBar(lowest, area, tr);
    pen.text([MARGIN + 4, MARGIN + 9], `${x.number}  ${x.title}`, 4.5, { bold: true });
    x.extra?.(pen, column);
    const setViews = x.scenes.map((s) => s.scene.view(s.title));
    const content = [...setViews.flatMap((v) => v.items), ...pen.items];
    const fingerprint = hash(JSON.stringify([set.format, content]));
    const last = set.issues.at(-1);
    const known = last?.sheets[x.number];
    const state = !known ? 'draft' : known === fingerprint ? 'issued' : 'changed';
    const frame = new Pen();
    stamp(frame, { ...x, scale: scale ?? null, state });
    sheets.push({
      ...{ number: x.number, title: x.title, kind: x.kind, fits: x.fits, width, height },
      ...{ items: [...content, ...frame.items], views: setViews, hits: x.hits },
      ...{ fingerprint, state },
    });
  }

  function stamp(
    pen: Pen,
    x: { number: string; title: string; scale: number | null; state: SetSheet['state'] },
  ) {
    const [x0, x1] = [column, width - MARGIN];
    const y = height - MARGIN - STAMP_H;
    const w = x1 - x0;
    const rect = (a: number, b: number, c: number, d: number, stroke: DrawingStroke) =>
      pen.items.push({ kind: 'rect', x: a, y: b, w: c, h: d, stroke, layer: 'sheet' });
    rect(MARGIN, MARGIN, width - 2 * MARGIN, height - 2 * MARGIN, 'frame');
    rect(x0, MARGIN, w, height - 2 * MARGIN, 'frame');
    rect(x0, y, w, STAMP_H, 'frame');
    const row = (dy: number, s: string, size: number, bold = false) =>
      s && pen.text([x0 + 3, y + dy], cut(s, size, w - 6), size, { bold });
    const s = o.anonymous ? emptyDrawingSet().stamp : set.stamp;
    row(6, o.anonymous ? tr('drawingSet.stamp.anonymous') : p.name, 3.2, true);
    row(10.5, s.address, 2);
    row(14, s.client && tr('drawingSet.stamp.client', { v: s.client }), 2);
    row(18, s.author && tr('drawingSet.stamp.author', { v: s.author }), 2);
    row(21.5, s.checker && tr('drawingSet.stamp.checker', { v: s.checker }), 2);
    pen.line('thin', [
      [x0, y + 24],
      [x1, y + 24],
    ]);
    row(29, cut(x.title, 2.8, w - 26), 2.8, true);
    pen.text([x1 - 3, y + 30.5], x.number, 5, { anchor: 'end', bold: true });
    row(34, x.scale ? tr('floorDrawing.scale', { scale: x.scale }) : tr('drawingSet.noScale'), 2.2);
    row(38, `${set.format} · ${tr('panelDrawing.date', { date: o.date })}`, 2.2);
    const last = set.issues.at(-1);
    const key = !last ? 'draft' : x.state;
    const date = last?.date.split('-').reverse().map(Number).join('. ') ?? '';
    row(42, tr(`drawingSet.revision.${key}`, { rev: last?.rev ?? 0, date }), 2.2, true);
    row(46, tr('drawingSet.datum'), 2);
    row(49.8, tr('panelDrawing.legalNote'), 1.7);
  }

  // ---- půdorysy
  const model = sceneModel(p);
  const roof = sceneRoof(p);
  const sections = set.sections.length ? set.sections : defaultSection(p, model.solids);
  const floors = p.floorOrder.filter(
    (id) =>
      p.floors[id] &&
      (Object.values(p.walls).some((w) => w.floorId === id) ||
        Object.values(p.rooms).some((r) => r.floorId === id)),
  );
  floors.forEach((id, i) => floorSheet(id, `A${101 + i}`));
  if (roof.faces.length) roofSheet(`A${101 + floors.length}`);
  else if (roof.issues.length) gap('roofPitch', roof.issues.length);
  if (model.solids.length) {
    sections.forEach((s, i) => sectionSheet(s, `A${201 + i}`));
    facadeSheets();
  }
  if (schedule.length) scheduleSheets();
  const numbers = new Set(sheets.map((s) => s.number));
  return {
    sheets,
    orphans,
    gaps: [...gaps].map(([code, n]) => ({ code, n })),
    dropped: o.only
      ? []
      : Object.keys(set.issues.at(-1)?.sheets ?? {}).filter((n) => !numbers.has(n)),
  };

  function floorSheet(floorId: Id, number: string) {
    const floor = p.floors[floorId]!;
    const W = (q: Vec2) => applyPlacement(q, floor.placement);
    const pieces = wallPieces(p, floorId).map((x) => x.map(W));
    const { rooms } = resolveFloorRooms(p, floorId);
    const points = [...pieces.flat(), ...rooms.flatMap((r) => r.polygon?.map(W) ?? [])];
    const ext = extentOf(points);
    const walls = floorWalls(p, floorId);
    const at = new Map(walls.map((w) => [w.id, w]));
    const openings = Object.values(p.openings).filter((x) => at.has(x.wallId));
    // kam až sahají křídla otevřená ven; kóty začínají až za nimi
    const swings: Vec2[] = [];
    for (const op of openings)
      drawOpening(
        op,
        at.get(op.wallId)!,
        (_, pts) => swings.push(...pts.map(([x, y]) => ({ x, y }))),
        (q) => {
          const { x, y } = W(q);
          return [x, y];
        },
      );
    const reach = swings.length ? extentOf(swings) : ext;
    const reachMm = Math.max(
      ...[ext.x0 - reach.x0, ext.y0 - reach.y0, reach.x1 - ext.x1, reach.y1 - ext.y1, 0],
    );
    const { scale, fits } = fit([area], [ext], 29, reachMm);
    const s = new Scene(area, ext, scale);
    const { P } = s;
    const hits: SetHit[] = [];
    s.layer = 'walls';
    for (const x of pieces) s.line('wall', x.map(P), { closed: true, fill: true });
    for (const [id, x] of wallOutlines(walls)) hits.push(boxHit('wall', id, x.map(W).map(P), 0.5));
    for (const st of p.stairs ?? []) {
      if (st.floorId !== floorId) continue;
      const { steps, line, risers, riserMm } = stairTakeoff(p, st);
      for (const x of steps) s.line('thin', x.polygon.map(W).map(P), { closed: true });
      const path = line.map(W).map(P);
      s.line('wire', path);
      arrow(s, path.at(-2)!, path.at(-1)!);
      hits.push(
        boxHit(
          'stair',
          st.id as Id,
          steps.flatMap((x) => x.polygon.map(W).map(P)),
          0,
        ),
      );
      if (riserMm !== null) {
        const [x, y] = path[0]!;
        s.text([x + 1, y - 1], `${risers} × ${mm(riserMm)}/${mm(st.treadMm)}`, 2);
      }
    }
    s.layer = 'devices';
    for (const e of Object.values(p.equipment))
      if (e.floorId === floorId)
        s.line('hidden', equipmentOutline(p, e).map(W).map(P), { closed: true });
    s.layer = 'openings';
    for (const op of openings) drawOpening(op, at.get(op.wallId)!, s.line, (q) => P(W(q)));
    s.layer = 'labels';
    for (const v of views.values()) {
      if (v.floorId !== floorId) continue;
      const row = rowOf.get(v.id)!;
      const k = p.walls[v.wallId]!.thicknessMm / 2;
      // značka je uvnitř, venku jsou kóty
      const q = P({ x: v.center.x - v.normal.x * k, y: v.center.y - v.normal.y * k });
      const c: Pt = [q[0] - v.normal.x * 8.5, q[1] - v.normal.y * 5.5];
      mark(s, c, row.mark);
      const size = `${mm(v.widthMm)}/${mm(row.heightMm)}${row.sillMm ? ` (${mm(row.sillMm)})` : ''}`;
      s.text([c[0], c[1] + 5], size, 1.7, { anchor: 'middle' });
      hits.push({ kind: 'opening', id: v.id, x: c[0] - 4, y: c[1] - 3, w: 8, h: 9 });
    }
    s.layer = 'rooms';
    const list: [string, string][] = [];
    for (const rr of rooms) {
      const room = p.rooms[rr.id]!;
      const c = rr.polygon && interiorPoint(rr.polygon);
      if (!c || !rr.polygon) continue;
      const [x, y] = P(W(c));
      const name = [room.number, room.name].filter(Boolean).join(' ');
      const m2 = rr.areaM2 === null ? '' : tr('floorDrawing.area', { area: dec(rr.areaM2, 2) });
      const box = extentOf(rr.polygon.map(W).map((q) => ({ x: P(q)[0], y: P(q)[1] })));
      const room2 = box.x1 - box.x0 - 2;
      if (name) s.text([x, y], cut(name, 2.4, room2), 2.4, { anchor: 'middle', bold: true });
      if (m2) s.text([x, y + 3.2], m2, 2.1, { anchor: 'middle' });
      hits.push(boxHit('room', rr.id, rr.polygon.map(W).map(P), 0));
      list.push([name || tr('drawingSet.room'), m2]);
    }
    s.layer = 'labels';
    dimensions(s, floorId, swings);
    sections.forEach((x) => sectionMark(s, x));
    notes(s, hits, (kind, id) => anchorOnFloor(kind, id, floorId));
    push({
      ...{ number, kind: 'floor', fits, hits },
      title: tr('drawingSet.sheet.floor', { floor: floor.name }),
      scenes: [{ scene: s, title: floor.name }],
      extra: (pen, x0) => {
        let y = MARGIN + 6;
        y = north(pen, x0, y);
        pen.text(
          [x0 + 4, y],
          tr('drawingSet.floorLevel', { v: levelText(floor.elevationMm) }),
          2.3,
        );
        y += 6;
        y = legend(pen, x0, y, ['wall', 'thin', 'hidden', 'mark']);
        if (!list.length) return;
        pen.text([x0 + 4, y], tr('drawingSet.rooms'), 2.8, { bold: true });
        const limit = height - MARGIN - STAMP_H - 4;
        const room = Math.floor((limit - y) / 4);
        const shown = list.length > room ? list.slice(0, room - 1) : list;
        for (const [name, m2] of shown) {
          y += 4;
          pen.text([x0 + 4, y], cut(name, 2.1, paper.column - 28), 2.1);
          pen.text([width - MARGIN - 4, y], m2, 2.1, { anchor: 'end' });
        }
        if (shown.length < list.length)
          pen.text([x0 + 4, y + 4], tr('drawingSet.more', { n: list.length - shown.length }), 2.1);
      },
    });
  }
  function anchorOnFloor(kind: NoteAnchor, id: string, floorId: Id): Vec2 | null {
    const W = (q: Vec2) => applyPlacement(q, p.floors[floorId]!.placement);
    if (kind === 'opening') {
      const v = views.get(id as Id);
      return v?.floorId === floorId ? v.center : null;
    }
    if (kind === 'wall') {
      const w = p.walls[id as Id];
      const [a, b] = [p.wallNodes[w?.startNode as Id], p.wallNodes[w?.endNode as Id]];
      return w?.floorId === floorId && a && b
        ? W({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
        : null;
    }
    if (kind === 'room') {
      const r = resolveFloorRooms(p, floorId).rooms.find((x) => x.id === id);
      const c = r?.polygon && interiorPoint(r.polygon);
      return c ? W(c) : null;
    }
    const st = kind === 'stair' ? p.stairs?.find((x) => x.id === id) : undefined;
    return st?.floorId === floorId ? W(centre(stairTakeoff(p, st).outline)) : null;
  }
  function notes(s: Scene, hits: SetHit[], find: (k: NoteAnchor, id: string) => Vec2 | null) {
    for (const n of set.notes) {
      const a = find(n.anchor.kind, n.anchor.id);
      if (!a) continue;
      const from = s.P(a);
      const to = s.P({ x: a.x + n.dxMm, y: a.y + n.dyMm });
      const side = to[0] < from[0] ? -1 : 1;
      const end: Pt = [to[0] + side * (wide(n.text, 2.2) + 2), to[1]];
      s.line('thin', [from, to, end]);
      s.circle(from, 0.5, 'wire', true);
      s.text([to[0] + side, to[1] - 0.8], n.text, 2.2, { anchor: side < 0 ? 'end' : 'start' });
      hits.push({
        ...{ kind: n.anchor.kind, id: n.anchor.id as Id, h: 3.5 },
        ...{ x: Math.min(to[0], end[0]), y: to[1] - 3, w: Math.abs(end[0] - to[0]) },
      });
    }
  }

  /** Řetězce kót podél vnějších stěn: otvory, osy stěn a celek. */
  function dimensions(s: Scene, floorId: Id, swings: readonly Vec2[]) {
    const W = (q: Vec2) => applyPlacement(q, p.floors[floorId]!.placement);
    const level = roomFloors(p, floorId);
    const outlines = level.outlines.map((x) => x.map(W));
    const outer = wallOutlines(floorWalls(p, floorId));
    type Face = { n: Vec2; pts: Vec2[]; holes: Vec2[]; wallId: Id };
    const faces: Face[] = [];
    for (const w of Object.values(p.walls)) {
      if (w.floorId !== floorId) continue;
      const [a, b] = [W(p.wallNodes[w.startNode]!), W(p.wallNodes[w.endNode]!)];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (!length || !outer.has(w.id)) continue;
      const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      const probe = (sign: number, t: number) => {
        const k = sign * (w.thicknessMm / 2 + 5);
        const q = { x: a.x + (b.x - a.x) * t - u.y * k, y: a.y + (b.y - a.y) * t + u.x * k };
        return outlines.some((x) => pointInPolygon(q, x));
      };
      const inside = (sign: number) => [0.2, 0.5, 0.8].filter((t) => probe(sign, t)).length;
      // obvodová stěna má vnitřek právě na jedné straně, ať je zadaná jako jakýkoli druh
      const k = inside(1) - inside(-1);
      if (!k || (inside(1) && inside(-1))) continue;
      const n = k > 0 ? { x: u.y, y: -u.x } : { x: -u.y, y: u.x };
      const pts = outer.get(w.id)!.map(W);
      const holes = [...views.values()].flatMap((v) =>
        v.wallId === w.id
          ? [-0.5, 0.5].map((side) => ({
              x: v.center.x + v.axis.x * v.widthMm * side,
              y: v.center.y + v.axis.y * v.widthMm * side,
            }))
          : [],
      );
      faces.push({ n, pts, holes, wallId: w.id });
    }
    const groups = new Map<string, Face[]>();
    for (const f of faces) {
      const key = `${Math.round(f.n.x * 50)},${Math.round(f.n.y * 50)}`;
      groups.set(key, [...(groups.get(key) ?? []), f]);
    }
    for (const list of groups.values()) {
      const { n } = list[0]!;
      const u = { x: -n.y, y: n.x };
      const along = (q: Vec2) => q.x * u.x + q.y * u.y;
      const out = (q: Vec2) => q.x * n.x + q.y * n.y;
      const far = Math.max(...faces.flatMap((f) => f.pts).map(out));
      // rohy domu a odskoky; napojení příčky uvnitř jedné roviny kótu nedělá
      const runs = new Map<number, number[]>();
      for (const f of list) {
        const depth = Math.max(...f.pts.map(out));
        const edge = f.pts.filter((q) => depth - out(q) < 2).map(along);
        const key = Math.round(depth / 5);
        runs.set(key, [...(runs.get(key) ?? []), ...edge]);
      }
      const ends = [...runs.values()].flatMap((v) => [Math.min(...v), Math.max(...v)]);
      const values = [...ends, ...list.flatMap((f) => f.holes.map(along))];
      const axes = faces
        .filter((f) => Math.abs(f.n.x * u.x + f.n.y * u.y) > 0.999)
        .map((f) => {
          const t = p.walls[f.wallId]!.thicknessMm / 2;
          return Math.max(...f.pts.map((q) => q.x * f.n.x + q.y * f.n.y)) - t;
        });
      const signs = faces.filter((f) => Math.abs(f.n.x * u.x + f.n.y * u.y) > 0.999);
      const axis = axes.map((v, i) => v * Math.sign(signs[i]!.n.x * u.x + signs[i]!.n.y * u.y));
      const shift = Math.max(0, (Math.max(...swings.map(out), far) - far) / s.scale - SWING);
      const point = (t: number, off: number) => {
        const k = far + (off > 2 ? off + shift : off) * s.scale;
        return s.P({ x: u.x * t + n.x * k, y: u.y * t + n.y * k });
      };
      const total = [Math.min(...values), Math.max(...values)];
      chain(s, distinct(values), (t) => point(t, 11), u);
      const middle = distinct(axis);
      if (middle.length > 1) {
        chain(s, middle, (t) => point(t, 17), u);
        for (const t of middle) s.line('hidden', [point(t, 2), point(t, 19)]);
      }
      if (distinct(values).length > 2) chain(s, total, (t) => point(t, 23), u);
    }
  }

  // ---- střecha
  function roofSheet(number: string) {
    const floorId = floors.at(-1);
    const patches = scene.patches.filter((x) => x.type === 'roof' || x.type === 'pv');
    const lines = orthoLines(patches, TOP_FRAME);
    const pts = lines.flatMap((l) => [l.a, l.b].map(([x, h]) => ({ x, y: -h })));
    const ext = extentOf(pts.length ? pts : roof.faces.flatMap((f) => f.polygon));
    const { scale, fits } = fit([area], [ext], 14);
    const s = new Scene(area, ext, scale);
    const hits: SetHit[] = [];
    s.layer = 'walls';
    const below = scene.patches.filter(
      (x) => x.floorId === floorId && (x.type === 'facade' || x.type === 'wall') && !x.schematic,
    );
    drawLines(s, orthoLines(below, TOP_FRAME), 'hidden');
    drawLines(s, lines);
    s.layer = 'labels';
    for (const f of roof.faces) {
      const c = interiorPoint(f.polygon) ?? centre(f.polygon);
      const slope = Math.hypot(f.plane.gx, f.plane.gy);
      const [x, y] = s.P(c);
      hits.push(boxHit('roof', f.roofId, f.polygon.map(s.P), 0));
      if (slope < 1e-4) {
        s.text([x, y], tr('drawingSet.flat'), 2.4, { anchor: 'middle' });
        continue;
      }
      // šipka míří po spádu dolů
      const d = { x: -f.plane.gx / slope, y: -f.plane.gy / slope };
      const from: Pt = [x - d.x * 6, y - d.y * 6];
      const to: Pt = [x + d.x * 6, y + d.y * 6];
      s.line('wire', [from, to]);
      arrow(s, from, to);
      const deg = (Math.atan(slope) * 180) / Math.PI;
      const label = `${dec(deg, 1)}° (${dec(slope * 100, 1)} %)`;
      const upright = Math.abs(d.y) > Math.abs(d.x);
      s.text([x + (upright ? 2 : 0), y + (upright ? 0 : -2)], label, 2.3, {
        anchor: upright ? 'start' : 'middle',
      });
    }
    const [w, h] = [ext.x1 - ext.x0, ext.y1 - ext.y0];
    chain(s, [0, w], (t) => off(s.P({ x: ext.x0 + t, y: ext.y1 }), 0, 8), { x: 1, y: 0 });
    chain(s, [0, h], (t) => off(s.P({ x: ext.x1, y: ext.y0 + t }), 8, 0), { x: 0, y: 1 });
    notes(s, hits, (kind, id) => {
      const f = kind === 'roof' && roof.faces.find((x) => x.roofId === id);
      return f ? centre(f.polygon) : null;
    });
    push({
      ...{ number, kind: 'roof', fits, hits },
      title: tr('drawingSet.sheet.roof'),
      scenes: [{ scene: s, title: tr('drawingSet.sheet.roof') }],
      extra: (pen, x0) => {
        let y = north(pen, x0, MARGIN + 6);
        for (const r of roof.roofs) {
          const rows = [
            r.roof.name,
            tr('drawingSet.roofTop', { v: levelText(r.topMm) }),
            tr('drawingSet.roofBase', { v: levelText(r.baseMm) }),
            tr('drawingSet.roofArea', { v: dec(r.areaM2, 2) }),
          ];
          rows.forEach((text, i) => {
            pen.text([x0 + 4, y], cut(text, 2.3, paper.column - 8), 2.3, { bold: !i });
            y += 4;
          });
          y += 2;
        }
        legend(pen, x0, y, ['thin', 'hidden', 'slope']);
      },
    });
  }

  // ---- řez
  function sectionSheet(c: DrawingSection, number: string) {
    const length = Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y);
    const u = { x: (c.b.x - c.a.x) / length, y: (c.b.y - c.a.y) / length };
    // pohled vpravo od směru čáry; osa papíru pak běží proti ní
    const look = { x: -u.y, y: u.x };
    const frame = sideFrame(look);
    const sOf = (q: Vec2) => q.x * frame.right[0] + q.y * frame.right[2];
    const deep = c.a.x * look.x + c.a.y * look.y;
    const at = (t: number) => sOf({ x: c.a.x + u.x * t, y: c.a.y + u.y * t });
    const rects = buildingSection(model, c.a, c.b);
    const slopes = roofSection(roof.faces, c.a, c.b);
    const lines = orthoLines(housePatches(scene.patches), { ...frame, fromMm: deep + 1 });
    const pts = [
      ...rects.flatMap((r) => [
        { x: at(r.from), y: -r.solid.z0 },
        { x: at(r.to), y: -r.solid.z1 },
      ]),
      ...slopes.flatMap((r) => [
        { x: at(r.from), y: -r.z0 - r.face.thickMm },
        { x: at(r.to), y: -r.z1 - r.face.thickMm },
      ]),
      ...lines.flatMap((l) => [l.a, l.b].map(([x, h]) => ({ x, y: -h }))),
    ];
    if (!rects.length) return gap('openings', 0);
    const ext = extentOf(pts);
    const { scale, fits } = fit([area], [ext], 24);
    const s = new Scene(area, ext, scale);
    const hits: SetHit[] = [];
    const Q = (x: number, z: number) => s.P({ x, y: -z });
    s.layer = 'openings';
    drawLines(s, lines);
    s.layer = 'walls';
    for (const { solid, from, to } of rects) {
      const q = [
        Q(at(from), solid.z0),
        Q(at(to), solid.z0),
        Q(at(to), solid.z1),
        Q(at(from), solid.z1),
      ];
      s.line(CUT[solid.kind], q, { closed: true, fill: true });
      s.line('wire', q, { closed: true });
      if (solid.sourceId in p.walls) hits.push(boxHit('wall', solid.sourceId, q, 0));
    }
    for (const r of slopes) {
      const q = [
        Q(at(r.from), r.z0),
        Q(at(r.to), r.z1),
        Q(at(r.to), r.z1 + r.face.thickMm),
        Q(at(r.from), r.z0 + r.face.thickMm),
      ];
      s.line('shadeDark', q, { closed: true, fill: true });
      s.line('wire', q, { closed: true });
    }
    // terén před a za domem; pod domem ho nahrazuje skladba
    const cutX = rects.flatMap((r) => [at(r.from), at(r.to)]);
    const [h0, h1] = [Math.min(...cutX), Math.max(...cutX)];
    const plan = (x: number) => {
      const t = (x - at(0)) / (at(1) - at(0));
      return { x: c.a.x + u.x * t, y: c.a.y + u.y * t };
    };
    for (const [from, to] of [
      [h0 - 12 * scale, h0],
      [h1, h1 + 12 * scale],
    ] as const)
      groundStroke(s, from, to, (x) => ground.at(plan(x)));
    s.layer = 'labels';
    for (const v of views.values()) {
      const d = (q: Vec2) => q.x * look.x + q.y * look.y - deep;
      const end = (k: number) => ({
        x: v.center.x + (v.axis.x * v.widthMm * k) / 2,
        y: v.center.y + (v.axis.y * v.widthMm * k) / 2,
      });
      const [d0, d1] = [d(end(-1)), d(end(1))];
      if (d0 * d1 >= 0) continue;
      const q = end((d0 / (d0 - d1)) * 2 - 1);
      const t = (q.x - c.a.x) * u.x + (q.y - c.a.y) * u.y;
      if (t < 0 || t > length) continue;
      const [x, top] = Q(at(t), v.z1);
      const [, low] = Q(at(t), v.z0);
      mark(s, [x, (top + low) / 2], rowOf.get(v.id)!.mark);
      hits.push({ kind: 'opening', id: v.id, x: x - 4, y: top, w: 8, h: low - top });
      // výšky otvoru: parapet, otvor
      s.text([x, top - 1], levelText(v.z1), 1.8, { anchor: 'middle' });
      s.text([x, low + 2.4], levelText(v.z0), 1.8, { anchor: 'middle' });
    }
    levels(s, ext, wallLevels());
    notes(s, hits, (kind, id) => {
      const v = kind === 'opening' ? views.get(id as Id) : undefined;
      const hit = v && hits.some((x) => x.kind === 'opening' && x.id === id);
      return hit ? { x: sOf(v.center), y: -(v.z0 + v.z1) / 2 } : null;
    });
    push({
      ...{ number, kind: 'section', fits, hits },
      title: tr('drawingSet.sheet.section', { name: c.name }),
      scenes: [{ scene: s, title: c.name }],
      extra: (pen, x0) => {
        legend(pen, x0, MARGIN + 8, ['wall', 'concrete', 'layer', 'thin', 'ground']);
      },
    });
  }
  /** Výšky podlah, stropů, základů a hřebene. */
  function wallLevels(): number[] {
    const out = [0];
    for (const id of floors) {
      const f = p.floors[id]!;
      out.push(f.elevationMm, f.elevationMm + f.clearHeightMm);
    }
    for (const r of roof.roofs) out.push(r.topMm, r.baseMm);
    return distinct(out);
  }

  // ---- pohledy
  function facadeSheets() {
    const patches = housePatches(scene.patches);
    const all = (
      [
        ['bottom', { x: 0, y: -1 }, 180],
        ['right', { x: -1, y: 0 }, 90],
        ['top', { x: 0, y: 1 }, 0],
        ['left', { x: 1, y: 0 }, 270],
      ] as const
    ).map(([side, look, turn]) => {
      const frame = sideFrame(look);
      const line = groundProfile(look);
      const lines = clipGround(orthoLines(patches, frame), line);
      const pts = lines.flatMap((l) => [l.a, l.b].map(([x, h]) => ({ x, y: -h })));
      const top = orientation?.topAzimuthDeg;
      const title =
        top === undefined
          ? tr(`drawingSet.side.${side}`)
          : tr(`drawingSet.compass.${Math.round(((((top + turn) % 360) + 360) % 360) / 45) % 8}`);
      return { side, look, frame, lines, line, ext: extentOf(pts), title };
    });
    const grid = (nx: number, ny: number): Box[] =>
      Array.from({ length: nx * ny }, (_, i) => ({
        ...{ x: area.x + ((i % nx) * area.w) / nx, w: area.w / nx, h: area.h / ny },
        y: area.y + (Math.floor(i / nx) * area.h) / ny,
      }));
    const layouts = [grid(2, 2), grid(1, 2), grid(1, 1)];
    const extents = all.map((x) => x.ext);
    const ok = (boxes: Box[], scale: number) =>
      extents.every(
        (e) =>
          (e.x1 - e.x0) / scale + 36 <= boxes[0]!.w && (e.y1 - e.y0) / scale + 20 <= boxes[0]!.h,
      );
    // čtyři pohledy na jednom listu, dokud jsou čitelné (1:100), jinak víc listů
    const want = set.scale ?? 100;
    const boxes = layouts.find((x) => ok(x, want)) ?? (set.scale ? layouts.at(-1)! : layouts[0]!);
    const scale = set.scale ?? SCALES.find((x) => ok(boxes, x)) ?? SCALES.at(-1)!;
    for (let i = 0; i < all.length; i += boxes.length) {
      const hits: SetHit[] = [];
      const part = all.slice(i, i + boxes.length);
      const scenes = part.map((f, k) => {
        const s = new Scene(boxes[k]!, f.ext, scale);
        s.layer = 'openings';
        drawLines(s, f.lines);
        s.layer = 'walls';
        const reach = 6 * scale;
        groundStroke(s, f.ext.x0 - reach, f.ext.x1 + reach, f.line);
        s.layer = 'labels';
        // popsat jen otvory, ze kterých je z téhle strany něco vidět
        const seen = new Set(f.lines.map((l) => l.sourceId));
        const centers = new Map<string, Vec2>();
        for (const v of views.values()) {
          const facing = v.normal.x * f.look.x + v.normal.y * f.look.y;
          if (facing > -0.5 || !seen.has(v.id)) continue;
          const q = {
            x: v.center.x * f.frame.right[0] + v.center.y * f.frame.right[2],
            y: -(v.z0 + v.z1) / 2,
          };
          centers.set(v.id, q);
          const c = s.P(q);
          mark(s, c, rowOf.get(v.id)!.mark);
          const half = (v.widthMm * Math.abs(facing)) / 2 / scale;
          const tall = (v.z1 - v.z0) / 2 / scale;
          hits.push({
            ...{ kind: 'opening', id: v.id, x: c[0] - half, y: c[1] - tall },
            ...{ w: 2 * half, h: 2 * tall },
          });
        }
        const g = f.line((f.ext.x0 + f.ext.x1) / 2);
        const tops = roof.roofs.flatMap((r) => [r.topMm, r.baseMm]);
        levels(s, f.ext, distinct([0, g, -f.ext.y0, ...tops]));
        notes(s, hits, (kind, id) => (kind === 'opening' ? (centers.get(id) ?? null) : null));
        return { scene: s, title: f.title };
      });
      const n = i / boxes.length;
      push({
        ...{ number: `A${301 + n}`, kind: 'facade', fits: ok(boxes, scale), hits, scenes },
        title: part.length === 1 ? part[0]!.title : tr('drawingSet.sheet.facades'),
        extra: (pen, x0) => {
          const y = north(pen, x0, MARGIN + 6);
          legend(pen, x0, y, ['thin', 'ground', 'mark']);
        },
      });
    }
  }
  /** Terén těsně před domem při pohledu z dané strany. */
  function groundProfile(look: Vec2) {
    const pts = model.solids.flatMap((x) => (x.kind === 'wall' ? x.polygon : []));
    const near = Math.min(...pts.map((q) => q.x * look.x + q.y * look.y)) - 50;
    return (s: number) =>
      ground.at({ x: -look.y * s + look.x * near, y: look.x * s + look.y * near });
  }

  // ---- výpis oken a dveří
  function scheduleSheets() {
    const columns = (
      [
        ...(['mark', 'type', 'kind'] as const),
        ...(['width', 'height', 'sill', 'hand', 'floor', 'rooms', 'code'] as const),
      ] as const
    ).map((key, i) => ({ key, share: [12, 14, 34, 16, 16, 16, 34, 26, 48, 20][i]! }));
    const total = columns.reduce((a, c) => a + c.share, 0);
    const pitch = 5.2;
    const head = 9;
    type Row = { cells: string[]; id: Id | null };
    const rows: Row[] = [];
    for (const g of schedule) {
      const r = g.rows[0]!;
      rows.push({
        id: null,
        cells: [
          tr('drawingSet.pieces', { n: g.rows.length }),
          g.name,
          tr(`openingKind.${r.kind}`),
          ...[mm(r.widthMm), mm(r.heightMm), mm(r.sillMm), '', '', '', ''],
        ],
      });
      for (const x of g.rows)
        rows.push({
          id: x.id,
          cells: [
            ...[x.mark, g.name, tr(`openingKind.${x.kind}`)],
            ...[mm(x.widthMm), mm(x.heightMm), mm(x.sillMm)],
            [
              x.hand && tr(`drawingSet.hand.${x.hand}`),
              x.into && tr('drawingSet.into', { room: x.into }),
            ]
              .filter(Boolean)
              .join(', '),
            p.floors[x.floorId]!.name,
            x.rooms.join(', '),
            [x.code, x.blindCode].filter(Boolean).join(', '),
          ],
        });
    }
    const room = Math.floor((area.h - head) / pitch);
    for (let i = 0; i * room < rows.length; i++) {
      const hits: SetHit[] = [];
      const part = rows.slice(i * room, (i + 1) * room);
      push({
        ...{ number: `A${401 + i}`, kind: 'schedule', fits: true, hits, scenes: [] },
        title: tr('drawingSet.sheet.schedule'),
        extra: (pen, x0) => {
          const w = area.w / total;
          let x = area.x;
          const edges = columns.map((c) => {
            const from = x;
            x += c.share * w;
            return from;
          });
          const y0 = area.y;
          const cell = (k: number, y: number, s: string, bold: boolean) =>
            pen.text([edges[k]! + 1, y], cut(s, 2.1, columns[k]!.share * w - 2), 2.1, { bold });
          columns.forEach((c, k) => cell(k, y0 + 6, tr(`drawingSet.column.${c.key}`), true));
          part.forEach((r, n) => {
            const y = y0 + head + n * pitch;
            if (!r.id)
              pen.items.push({
                ...{ kind: 'rect', x: area.x, y: r3(y), w: area.w, h: pitch },
                ...{ stroke: 'shade', fill: true, layer: 'sheet' },
              });
            r.cells.forEach((s, k) => s && cell(k, y + 3.6, s, !r.id));
            if (r.id) hits.push({ kind: 'opening', id: r.id, x: area.x, y, w: area.w, h: pitch });
          });
          const end = y0 + head + part.length * pitch;
          for (let y = y0 + head; y <= end + 0.01; y += pitch)
            pen.line('thin', [
              [area.x, y],
              [area.x + area.w, y],
            ]);
          for (const e of [...edges, area.x + area.w])
            pen.line('thin', [
              [e, y0 + 1],
              [e, end],
            ]);
          pen.text([x0 + 4, MARGIN + 8], tr('drawingSet.total'), 2.8, { bold: true });
          const sums = new Map<string, number>();
          for (const g of schedule) {
            const k = tr(`openingKind.${g.rows[0]!.kind}`);
            sums.set(k, (sums.get(k) ?? 0) + g.rows.length);
          }
          [...sums].forEach(([k, n], j) =>
            pen.text([x0 + 4, MARGIN + 14 + j * 4.5], `${k}: ${n} ks`, 2.3),
          );
        },
      });
    }
  }

  // ---- společné prvky listu
  function north(pen: Pen, x0: number, y: number) {
    if (!orientation) {
      pen.text([x0 + 4, y + 2], tr('drawingSet.noNorth'), 2.1);
      return y + 8;
    }
    const c: Pt = [x0 + 14, y + 10];
    const { x, y: dy } = orientation.north;
    const tip: Pt = [c[0] + x * 8, c[1] + dy * 8];
    const side = (k: number): Pt => [c[0] - x * 6 - dy * k * 3, c[1] - dy * 6 + x * k * 3];
    pen.circle(c, 8, 'thin');
    pen.line('wall', [tip, side(1), c], { closed: true, fill: true });
    pen.line('wire', [tip, side(-1), c], { closed: true });
    pen.text([c[0] + x * 10.5, c[1] + dy * 10.5 + 1], tr('drawingSet.north'), 3, {
      ...{ anchor: 'middle', bold: true },
    });
    return y + 28;
  }
  function legend(pen: Pen, x0: number, y: number, keys: readonly string[]) {
    pen.text([x0 + 4, y], tr('floorDrawing.legend'), 2.8, { bold: true });
    for (const k of keys) {
      y += 5;
      const box: Pt[] = [
        [x0 + 4, y - 2.5],
        [x0 + 12, y - 2.5],
        [x0 + 12, y + 0.5],
        [x0 + 4, y + 0.5],
      ];
      const fill = ({ wall: 'wall', concrete: 'shadeDark', layer: 'shade' } as const)[k];
      if (fill) pen.line(fill, box, { closed: true, fill: true });
      if (k === 'concrete' || k === 'layer') pen.line('wire', box, { closed: true });
      if (k === 'mark') mark(pen, [x0 + 8, y - 1], '');
      const stroke = ({ thin: 'thin', hidden: 'hidden', ground: 'bus', slope: 'wire' } as const)[k];
      const ends: [Pt, Pt] = [
        [x0 + 4, y - 1],
        [x0 + 12, y - 1],
      ];
      if (stroke) pen.line(stroke, ends);
      if (k === 'slope') arrow(pen, ...ends);
      pen.text([x0 + 15, y], tr(`drawingSet.legend.${k}`), 2.1);
    }
    return y + 9;
  }
}

const CUT: Record<Solid['kind'], DrawingStroke> = {
  ...{ wall: 'wall', layer: 'shade', lintel: 'shadeDark', ring: 'shadeDark', slab: 'shadeDark' },
  ...{ floorLayer: 'shade', ceilingLayer: 'shade', footing: 'shadeDark', formBlock: 'shadeDark' },
  ...{ baseSlab: 'shadeDark', baseLayer: 'shade', stair: 'shadeDark' },
};
const off = ([x, y]: Pt, dx: number, dy: number): Pt => [x + dx, y + dy];
const centre = (q: readonly Vec2[]): Vec2 => {
  const e = extentOf(q);
  return { x: (e.x0 + e.x1) / 2, y: (e.y0 + e.y1) / 2 };
};
function boxHit(kind: NoteAnchor, id: Id, pts: readonly Pt[], pad: number): SetHit {
  const e = extentOf(pts.map(([x, y]) => ({ x, y })));
  return {
    ...{ kind, id, x: e.x0 - pad, y: e.y0 - pad },
    ...{ w: e.x1 - e.x0 + 2 * pad, h: e.y1 - e.y0 + 2 * pad },
  };
}
/** Hodnoty vzestupně, stejné na 1 mm jen jednou. */
function distinct(values: readonly number[]): number[] {
  const out: number[] = [];
  for (const v of [...values].sort((a, b) => a - b))
    if (out.length === 0 || v - out.at(-1)! > 1) out.push(v);
  return out;
}
function hash(s: string): string {
  let [a, b] = [0x811c9dc5, 0x1000193];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
  }
  return [a, b].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/** Dům bez okolí, terénu a volného vybavení. */
const housePatches = (patches: readonly VisualPatch[]) =>
  patches.filter(
    (x) =>
      !['furniture', 'hardware', 'neighbour', 'fence', 'plant'].includes(x.type) &&
      x.key !== 'terrain' &&
      !x.key.startsWith('area:') &&
      !x.key.startsWith('object:'),
  );
function drawLines(s: Scene, lines: readonly OrthoLine[], stroke: DrawingStroke = 'thin') {
  for (const l of lines)
    s.line(stroke, [s.P({ x: l.a[0], y: -l.a[1] }), s.P({ x: l.b[0], y: -l.b[1] })]);
}
function arrow(pen: Pen, from: Pt, to: Pt) {
  const n = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  const [x, y] = [(to[0] - from[0]) / n, (to[1] - from[1]) / n];
  pen.line('wire', [
    [to[0] - x * 2 - y, to[1] - y * 2 + x],
    to,
    [to[0] - x * 2 + y, to[1] - y * 2 - x],
  ]);
}
/** Značka otvoru v bílém oválu, aby ji nepřeškrtla čára pod ní. */
function mark(pen: Pen, [x, y]: Pt, text: string) {
  const w = Math.max(3.4, wide(text, 2) / 2 + 1);
  const shape: Pt[] = Array.from({ length: 12 }, (_, i) => {
    const a = ((i + 0.5) * Math.PI) / 6;
    return [x + Math.cos(a) * w, y + Math.sin(a) * 1.9];
  });
  pen.line('mask', shape, { closed: true, fill: true });
  pen.line('thin', shape, { closed: true, mark: { x, y, rx: w, ry: 1.9 } });
  if (text) pen.text([x, y + 0.7], text, 2, { anchor: 'middle', bold: true });
}
/** Řetězec kót. Číslo, které se nevejde, vyskočí nad sousední. */
function chain(pen: Pen, values: readonly number[], at: (t: number) => Pt, u: Vec2) {
  if (values.length < 2) return;
  pen.line('thin', [at(values[0]!), at(values.at(-1)!)]);
  let angle = (Math.atan2(u.y, u.x) * 180) / Math.PI;
  // text se čte zdola nebo zprava
  if (angle > 89.9) angle -= 180;
  if (angle <= -90.1) angle += 180;
  const a = (angle * Math.PI) / 180;
  const up: Pt = [Math.sin(a), -Math.cos(a)];
  for (const v of values) {
    const [x, y] = at(v);
    const [c, s] = [Math.cos(a - Math.PI / 4), Math.sin(a - Math.PI / 4)];
    pen.line('wire', [
      [x - c, y - s],
      [x + c, y + s],
    ]);
  }
  let raised = false;
  values.slice(1).forEach((v, i) => {
    const from = values[i]!;
    const [p0, p1] = [at(from), at(v)];
    const length = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const text = mm(v - from);
    raised = length < wide(text, 2) + 0.6 && !raised;
    const k = raised ? 3 : 0.8;
    pen.text([(p0[0] + p1[0]) / 2 + up[0] * k, (p0[1] + p1[1]) / 2 + up[1] * k], text, 2, {
      ...{ anchor: 'middle', angle: Math.round(angle * 100) / 100 },
    });
  });
}
/** Výškové kóty vpravo od pohledu; těsné hodnoty se rozestoupí, aby se nepřekryly. */
function levels(s: Scene, ext: Extent, values: readonly number[]) {
  const x = s.P({ x: ext.x1, y: 0 })[0] + 3;
  let last = Infinity;
  for (const z of values) {
    const y = s.P({ x: 0, y: -z })[1];
    const row = Math.min(y, last - 2.8);
    last = row;
    s.line('thin', [
      [x, y],
      [x + 3, y],
      [x + 5, row],
      [x + 15, row],
    ]);
    s.text([x + 5.5, row - 0.5], levelText(z), 1.9);
  }
}
function sectionMark(s: Scene, c: DrawingSection) {
  const length = Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y);
  const u = { x: (c.b.x - c.a.x) / length, y: (c.b.y - c.a.y) / length };
  const e = s.extent;
  // jen konce čáry u domu; přes půdorys by rušila
  const inside = (q: Vec2) => q.x > e.x0 && q.x < e.x1 && q.y > e.y0 && q.y < e.y1;
  const at = (t: number) => ({ x: c.a.x + u.x * t, y: c.a.y + u.y * t });
  const steps = Array.from({ length: 201 }, (_, i) => (length * i) / 200).filter((t) =>
    inside(at(t)),
  );
  if (!steps.length) return;
  for (const [t, sign] of [
    [steps[0]!, -1],
    [steps.at(-1)!, 1],
  ] as const) {
    const p = s.P(at(t));
    const q: Pt = [p[0] + u.x * 5 * sign, p[1] + u.y * 5 * sign];
    s.line('bus', [p, q]);
    const tip: Pt = [q[0] - u.y * 4, q[1] + u.x * 4];
    s.line('wire', [q, tip]);
    arrow(s, q, tip);
    s.text([tip[0] - u.y * 2, tip[1] + u.x * 2 + 1], c.name, 3, { anchor: 'middle', bold: true });
  }
}
/** Kontrolní úsečka přesně 10 m (na malém listu 5 m) ve skutečných rozměrech. */
function scaleBar(s: Scene, area: Box, tr: DrawingTranslate) {
  const metres = 10_000 / s.scale <= area.w - 30 ? 10 : 5;
  const [x, y] = [area.x + 2, area.y + area.h + 5];
  const end = x + (metres * 1000) / s.scale;
  const layer = s.layer;
  s.layer = 'sheet';
  s.line('frame', [
    [x, y],
    [end, y],
  ]);
  for (let i = 0; i <= metres; i++) {
    const at = x + (i * 1000) / s.scale;
    const tall = i % 5 === 0 ? 1.6 : 0.8;
    s.line('thin', [
      [at, y - tall],
      [at, y],
    ]);
  }
  s.box = { ...s.box, h: y + 1 - s.box.y };
  s.text([end + 2, y], tr('drawingSet.reference', { m: metres, scale: s.scale }), 2.1);
  s.layer = layer;
}

/** Terén pro řezy a pohledy: navržený, jinak stávající; mimo zadané body vodorovně. */
function groundLine(p: Project, groundMm: number) {
  const r = plotReport(p);
  const mesh = r?.designed.length ? r.designed : (r?.existing ?? []);
  return {
    known: mesh.length > 0,
    at: (q: Vec2) => terrainAt(mesh, q) ?? groundMm,
  };
}
function groundStroke(s: Scene, from: number, to: number, at: (x: number) => number) {
  const n = Math.max(1, Math.ceil((to - from) / 500));
  const pts = Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n).map((x) => ({
    x,
    y: -at(x),
  }));
  // rovný terén stačí dvěma body
  const flat = pts.every((q) => Math.abs(q.y - pts[0]!.y) < 0.5);
  s.line('bus', (flat ? [pts[0]!, pts.at(-1)!] : pts).map(s.P));
}
/** Co je pod terénem, na pohledu není vidět. */
function clipGround(lines: readonly OrthoLine[], at: (x: number) => number): OrthoLine[] {
  return lines.flatMap((l) => {
    const n = Math.max(1, Math.ceil(Math.abs(l.b[0] - l.a[0]) / 500));
    const point = (k: number): Pt => [
      l.a[0] + (l.b[0] - l.a[0]) * k,
      l.a[1] + (l.b[1] - l.a[1]) * k,
    ];
    const above = ([x, z]: Pt) => z - at(x);
    const out: OrthoLine[] = [];
    for (let i = 0; i < n; i++) {
      let [a, b] = [point(i / n), point((i + 1) / n)];
      const [u, v] = [above(a), above(b)];
      if (u < -1 && v < -1) continue;
      if (u < -1 !== v < -1) {
        const k = u / (u - v);
        const c: Pt = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
        if (u < v) a = c;
        else b = c;
      }
      const last = out.at(-1);
      if (last && Math.hypot(last.b[0] - a[0], last.b[1] - a[1]) < 0.01) last.b = b;
      else out.push({ ...l, a, b });
    }
    return out;
  });
}

/** Bez zadané čáry vede řez napříč domem, pokud možno schodištěm, a ne uvnitř rovnoběžné stěny. */
function defaultSection(p: Project, solids: readonly Solid[]): DrawingSection[] {
  const walls = solids.filter((x) => x.kind === 'wall');
  if (!walls.length) return [];
  const e = extentOf(walls.flatMap((x) => x.polygon));
  const across = e.x1 - e.x0 > e.y1 - e.y0;
  const st = p.stairs?.find((x) => p.floors[x.floorId]);
  const c = st
    ? centre(
        stairTakeoff(p, st).outline.map((q) => applyPlacement(q, p.floors[st.floorId]!.placement)),
      )
    : { x: (e.x0 + e.x1) / 2, y: (e.y0 + e.y1) / 2 };
  const line = (shift: number) =>
    across
      ? { a: { x: c.x + shift, y: e.y0 - 1000 }, b: { x: c.x + shift, y: e.y1 + 1000 } }
      : { a: { x: e.x0 - 1000, y: c.y + shift }, b: { x: e.x1 + 1000, y: c.y + shift } };
  const cost = (shift: number) => {
    const { a, b } = line(shift);
    return buildingSection({ solids: walls, issues: [] }, a, b).reduce(
      (n, r) => n + r.to - r.from,
      0,
    );
  };
  const best = [0, 200, -200, 400, -400, 700, -700, 1000, -1000]
    .map((shift) => ({ shift, cost: cost(shift) + Math.abs(shift) / 10 }))
    .sort((a, b) => a.cost - b.cost)[0]!;
  return [{ id: 'default', name: 'A', ...line(best.shift) }];
}
/** Otvor, kterým má řez vést: čára kolmo na stěnu přes střed otvoru. */
export function sectionThrough(p: Project, openingId: Id): Pick<DrawingSection, 'a' | 'b'> | null {
  const v = openingViews(p)(openingId);
  if (!v) return null;
  const pts = sceneModel(p)
    .solids.filter((x) => x.kind === 'wall')
    .flatMap((x) => x.polygon)
    .map((q) => (q.x - v.center.x) * v.normal.x + (q.y - v.center.y) * v.normal.y);
  const at = (k: number) => ({
    x: Math.round(v.center.x + v.normal.x * k),
    y: Math.round(v.center.y + v.normal.y * k),
  });
  return { a: at(Math.max(...pts) + 1000), b: at(Math.min(...pts) - 1000) };
}
