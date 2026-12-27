import type { useCatalog } from '../catalog';
import type { Room, Project, Wall, WallSide } from '@ed/core';
import {
  elevationDimensions,
  schematicWireDepth,
  sectionContents,
  wallElevation,
  elevationWiring,
  oppositeChecks,
  resolveFloorRooms,
  roomAt,
  interiorPoint,
  projectOnSegment,
  distance,
} from '@ed/geometry';
import type { VectorItem, VectorSheet, VectorStroke } from '@ed/io/vector';
import type { TFunction } from 'i18next';
import { downloadBytes } from '../file';
import { loadFonts, safe } from './panel-drawing';

type Context = {
  project: Project;
  t: TFunction;
  list: Parameters<typeof elevationWiring>[4];
  byCode: Pick<ReturnType<typeof useCatalog>['byCode'], 'get'>;
};
type Input = Context & {
  wall: Wall;
  side: WallSide;
  cut?: number;
  start?: number;
  end?: number;
  roomName?: string;
};
const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const mm = (v: number) => String(Math.round(v));

export interface WallSheets {
  sheets: VectorSheet[];
  title: string;
}
export function wallSheets(input: Input): WallSheets {
  const sheets: VectorSheet[] = [];
  return { title: appendWall(sheets, input), sheets };
}
export async function exportWallPdf(input: Input) {
  await download(wallSheets(input));
}

export async function exportRoomPdf(ctx: Context, room: Room) {
  const result = roomSheets(ctx, room);
  if (result) await download(result);
  return !!result;
}

/** Pohledy na všechny stěny místnosti; null = místnost nemá obrys nebo stěny. */
export function roomSheets(ctx: Context, room: Room): WallSheets | null {
  const { project: p } = ctx;
  const seed =
    room.boundary.kind === 'auto' ? room.boundary.seed : interiorPoint(room.boundary.polygon);
  const area = seed && roomAt(resolveFloorRooms(p, room.floorId).detected, seed);
  if (!area) return null;
  const roomName = [room.number, room.name].filter(Boolean).join(' ');
  const sheets: VectorSheet[] = [];
  const edges = area.axisPolygon;
  for (const [i, from] of edges.entries()) {
    const wall = p.walls[area.edgeWallIds[i]!]!;
    const a = p.wallNodes[wall.startNode]!,
      b = p.wallNodes[wall.endNode]!;
    const u = projectOnSegment(from, a, b).t,
      v = projectOnSegment(edges[(i + 1) % edges.length]!, a, b).t;
    // Ignore virtual links connecting a partition end to the adjoining wall axis.
    if (Math.abs(u - v) * distance(a, b) < 1) continue;
    appendWall(sheets, {
      ...ctx,
      roomName,
      wall,
      side: u < v ? 'right' : 'left',
      start: u < v ? u : 1 - u,
      end: u < v ? v : 1 - v,
    });
  }
  return sheets.length ? { sheets, title: roomName + ' · ' + p.name } : null;
}

function appendWall(
  sheets: VectorSheet[],
  { project, wall, side, list, byCode, t, start = 0, end = 1, cut: chosen, roomName }: Input,
) {
  const p = project,
    w = wall,
    d = w.thicknessMm;
  const full = wallElevation(p, w, side);
  const { missing, missingEntry, connected, lines: all } = elevationWiring(p, w, side, full, list);
  const lo = full.length * start,
    hi = full.length * end;
  const local = <T extends { x: number }>(items: T[]) =>
    items.filter((o) => o.x >= lo && o.x <= hi).map((o) => ({ ...o, x: o.x - lo }));
  const devices = local(full.devices),
    openings = local(full.openings);
  const view = { length: hi - lo, devices, openings };
  const lines = all.flatMap((l) => {
    const dx = l.x2 - l.x;
    if (Math.max(l.x, l.x2) < lo || Math.min(l.x, l.x2) > hi) return [];
    const x = Math.max(lo, Math.min(hi, l.x)),
      x2 = Math.max(lo, Math.min(hi, l.x2));
    const zAt = (v: number) => l.z + ((l.z2 - l.z) * (v - l.x)) / dx;
    return [{ ...l, x: x - lo, x2: x2 - lo, z: dx ? zAt(x) : l.z, z2: dx ? zAt(x2) : l.z2 }];
  });
  const cut =
    chosen ?? devices.find((o) => o.heightMm !== null)?.x ?? openings[0]?.x ?? view.length / 2;
  const other = side === 'right' ? 'left' : 'right';
  const back = wallElevation(p, w, other);
  const rear = elevationWiring(p, w, other, back, list).lines;
  const opposite = sectionContents(back, rear, full.length - lo - cut);
  const checks = oppositeChecks(
    { devices: full.devices, lines: all },
    { devices: back.devices, lines: rear },
    full.length,
    d,
  );
  const alerts = local(checks.pairs.filter((a) => a.gap <= 0));
  const risks = checks.risks.filter((x) => x >= lo && x <= hi).map((x) => x - lo);
  const rows = [
    ...openings.map((o) => ({
      id: o.id,
      x: o.x,
      name: t(`openingKind.${o.kind}`),
      size: o.widthMm + ' × ' + o.heightMm,
      height: o.sillMm,
    })),
    ...devices.map((o) => ({
      id: o.id,
      x: o.x,
      name: byCode.get(o.code)?.name ?? o.code,
      size: 'Ø ' + o.diameter + ' mm',
      height: o.heightMm,
    })),
  ].sort((a, b) => a.x - b.x);
  const warnings = [
    ...alerts.map(
      (a) =>
        t(a.gap === 0 ? 'opposite.touch' : 'opposite.overlap') + ' · ' + Math.round(a.x) + ' mm',
    ),
    ...risks.map((v) => t('opposite.risk') + ' · ' + Math.round(v) + ' mm'),
    ...devices.flatMap((o) => {
      const dev = project.devices[o.id]!;
      const notes: string[] = [];
      if (missing.has(o.id)) notes.push(t('entry.missing'));
      else if (missingEntry.has(o.id)) notes.push(t('entry.preview'));
      else if (!connected.has(o.id)) notes.push(t('entry.none'));
      if (o.heightMm === null) notes.push(t('device.heightMissing'));
      if (o.depth > d) notes.push(t('recess.warning'));
      if ((dev.wireDepthMm ?? schematicWireDepth(d)) > o.depth) notes.push(t('recess.deep'));
      return notes.map((n) => Math.round(o.x) + ' mm · ' + n);
    }),
  ];
  let items: VectorItem[] = [];
  const text = (
    x: number,
    y: number,
    text: string,
    size = 3.3,
    bold = false,
    anchor: 'start' | 'middle' | 'end' = 'start',
  ) => items.push({ kind: 'text', x, y, text, size, bold, anchor, angle: 0 });
  const line = (x: number, y: number, u: number, v: number, stroke: VectorStroke = 'thin') =>
    items.push({
      kind: 'line',
      pts: [
        [x, y],
        [u, v],
      ],
      stroke,
    });
  const rect = (
    x: number,
    y: number,
    width: number,
    height: number,
    stroke: VectorStroke = 'wall',
  ) => items.push({ kind: 'rect', x, y, w: width, h: height, stroke });
  const walls = Object.values(p.walls).filter((a) => a.floorId === w.floorId);
  const title = t('wallPdf.title', { n: walls.findIndex((a) => a.id === w.id) + 1 });
  const base = [p.name, p.floors[w.floorId]?.name];
  const labels = [title, t(`elevation.${side}`)];
  const name = (roomName ? [roomName, ...labels, ...base] : [...base, ...labels])
    .filter(Boolean)
    .join(' · ');
  function page(label: string) {
    items = [];
    sheets.push({ width: 297, height: 210, items });
    text(12, 15, label, 5.6, true);
    text(
      285,
      15,
      'ElektroDesign   /   ' + String(sheets.length).padStart(2, '0'),
      3.7,
      true,
      'end',
    );
    text(12, 23, short(name, 112));
    line(12, 27, 285, 27, 'frame');
    line(12, 193, 285, 193);
    text(12, 200, t('wallPdf.legal'), 3, true);
    text(285, 200, new Date().toLocaleDateString('cs-CZ'), 3, false, 'end');
  }
  page(t('elevation.title'));
  const { length: L } = view,
    H = w.heightMm,
    D = w.thicknessMm;
  let ratio = 10;
  function layout(n: number) {
    const dims = elevationDimensions(view, lines, H, 3.5 / n);
    return {
      dims,
      width: (L + D) / n + 16 * dims.above.count + 27,
      height: H / n + 7 * dims.left.count + 18,
    };
  }
  let fit = layout(ratio);
  while ((fit.width > 218 || fit.height > 156) && ratio < 10000) {
    ratio = ratio === 10 ? 15 : ratio < 50 ? ratio + 5 : ratio * 2;
    fit = layout(ratio);
  }
  if (fit.width > 218 || fit.height > 156) throw new Error('layout');
  const { dims } = fit;
  const x0 = 12 + (218 - fit.width) / 2 + 16 * dims.above.count + 5;
  const y0 = 31 + (156 - fit.height) / 2 + 7 * dims.left.count + 7;
  const X = (x: number) => x0 + x / ratio,
    Y = (z: number) => y0 + (H - z) / ratio;
  const sx = X(L) + 18;
  rect(x0, y0, L / ratio, H / ratio);
  const section = (z: number, h: number) => {
    if (h > 0) rect(sx, Y(z + h), D / ratio, h / ratio);
  };
  let bottom = 0;
  for (const o of view.openings) {
    rect(
      X(o.x - o.widthMm / 2),
      Y(o.sillMm + o.heightMm),
      o.widthMm / ratio,
      o.heightMm / ratio,
      'thin',
    );
    if (Math.abs(o.x - cut) < o.widthMm / 2) {
      section(0, o.sillMm);
      bottom = o.sillMm + o.heightMm;
    }
  }
  section(bottom, H - bottom);
  for (const m of dims.left.marks) {
    const x = X(m.mm),
      y = y0 - 4 - m.lane * 7;
    line(x, y + 1, x, y0 + m.reach / 3.5, 'hidden');
    text(x, y, String(m.mm), 3, true, 'middle');
  }
  for (const m of dims.above.marks) {
    const y = Y(m.mm),
      x = x0 - 3 - m.lane * 16;
    line(x + 1, y, x0 + m.reach / 3.5, y, 'hidden');
    text(x, y + 1, String(m.mm), 3, true, 'end');
  }
  line(X(cut), y0 - 2, X(cut), Y(0) + 2, 'n');
  for (const l of lines) line(X(l.x), Y(l.z), X(l.x2), Y(l.z2), l.planned ? 'route' : 'symbol');
  for (const a of view.devices)
    if (a.heightMm !== null)
      items.push({
        kind: 'circle',
        x: X(a.x),
        y: Y(a.heightMm),
        r: a.diameter / (2 * ratio),
        stroke: 'frame',
      });
  for (const [index, s] of [sectionContents(view, lines, cut), opposite].entries()) {
    const at = (d: number) => sx + (index ? D - d : d) / ratio;
    for (const l of s.wires) {
      const x = at(l.depthMm ?? schematicWireDepth(D));
      if (l.cross)
        items.push({ kind: 'circle', x, y: Y(l.z), r: 0.6, stroke: 'symbol', fill: true });
      else line(x, Y(l.z), x, Y(l.z2), l.planned ? 'route' : 'symbol');
    }
    for (const f of s.frames)
      rect(
        Math.min(at(0), at(f.depth)),
        Y(f.z + f.chord / 2),
        f.depth / ratio,
        f.chord / ratio,
        'frame',
      );
  }
  text(X(L / 2), Y(0) + 8, L.toFixed(0) + ' mm', 3.5, true, 'middle');
  text(sx + D / ratio / 2, Y(0) + 8, D + ' mm', 3, true, 'middle');
  text(sx + D / ratio / 2, y0 - 4, t('elevation.cut'), 3, true, 'middle');
  line(233, 32, 233, 188);
  text(239, 37, title, 4, true);
  const nodes = walls.flatMap((a) => [p.wallNodes[a.startNode]!, p.wallNodes[a.endNode]!]);
  const xs = nodes.map((n) => n.x),
    ys = nodes.map((n) => n.y),
    minX = Math.min(...xs),
    minY = Math.min(...ys);
  const k = Math.min(
    43 / Math.max(1, Math.max(...xs) - minX),
    35 / Math.max(1, Math.max(...ys) - minY),
  );
  const point = (id: Wall['id']) => {
    const n = p.wallNodes[id]!;
    return { x: 240 + (n.x - minX) * k, y: 44 + (n.y - minY) * k };
  };
  for (const a of walls) {
    const u = point(a.startNode),
      v = point(a.endNode);
    line(u.x, u.y, v.x, v.y);
  }
  const u = point(w.startNode),
    v = point(w.endNode);
  const at = (f: number) => ({ x: u.x + (v.x - u.x) * f, y: u.y + (v.y - u.y) * f });
  const a = at(side === 'right' ? start : 1 - end),
    b = at(side === 'right' ? end : 1 - start);
  for (const shift of [-0.3, 0, 0.3])
    line(a.x + shift, a.y - shift, b.x + shift, b.y - shift, 'symbol');
  const left = side === 'right' ? a : b;
  items.push({ kind: 'circle', ...left, r: 1, stroke: 'symbol', fill: true });
  text(239, 85, t('wallPdf.start'), 2.9);
  text(239, 95, '1 : ' + ratio + '   /   A4', 4, true);
  text(239, 102, t('wallPdf.print'), 3);
  text(239, 113, t('wallPdf.size'), 3, true);
  text(239, 120, [mm(L), H, D].join(' × ') + ' mm');
  text(239, 130, t('elevation.position') + ' ' + mm(cut) + ' mm', 3, true);
  for (const [i, stroke] of (['symbol', 'route', 'n'] as const).entries()) {
    const y = 142 + i * 8;
    line(239, y, 247, y, stroke);
    text(250, y + 1, t(`wallPdf.${stroke}`), 3);
  }
  text(239, 173, t('wallPdf.reference'), 3);
  text(239, 180, t('wallPdf.floor'), 3);
  text(239, 188, t('wallPdf.count', { count: warnings.length }), 3, true);
  const headers = [
    t('elevation.item'),
    t('elevation.offset'),
    t('wallPdf.z'),
    t('elevation.size'),
    t('wallPdf.box'),
    t('wallPdf.entry'),
    t('entry.title'),
  ];
  const cols = [12, 94, 119, 145, 185, 211, 240];
  let y = 200;
  const table = () => {
    page(t('wallPdf.list'));
    text(12, 35, t('wallPdf.units'));
    text(
      12,
      42,
      t('wallPdf.horiz', { depth: w.horizontalDepthMm?.[side] ?? schematicWireDepth(D) }) +
        (w.horizontalDepthMm?.[side] == null ? ' *' : ''),
    );
    headers.forEach((v, i) => text(cols[i]!, 52, v, 3, true));
    line(12, 55, 285, 55);
    y = 62;
  };
  const estimate = (v: number | null | undefined, f: number) => (v == null ? f + ' *' : String(v));
  for (const r of rows) {
    if (y > 186) table();
    const dev = p.devices[r.id];
    const cells = [
      short(r.name, 34),
      mm(r.x),
      r.height === null ? '?' : mm(r.height),
      r.size,
      dev ? estimate(dev.frameDepthMm, 45) : '–',
      dev ? estimate(dev.wireDepthMm, schematicWireDepth(D)) : '–',
      dev ? t(`entry.${dev.cableEntry ?? 'auto'}`) : '–',
    ];
    cells.forEach((v, i) => text(cols[i]!, y, v, 3.1));
    line(12, y + 3, 285, y + 3, 'hidden');
    y += 10;
  }
  if (warnings.length) {
    for (const [i, msg] of warnings.entries()) {
      if (y > 174 || i === 0) {
        if (y > 174) {
          page(t('wallPdf.list'));
          y = 37;
        }
        text(12, y + 3, t('wallPdf.review'), 3.8, true);
        y += 12;
      }
      text(12, y, short(msg, 112), 3.2);
      y += 8;
    }
  }
  return name;
}
async function download({ sheets, title: name }: WallSheets) {
  const [{ sheetsToPdf }, fonts] = await Promise.all([import('@ed/io/vector'), loadFonts()]);
  downloadBytes(
    await sheetsToPdf(sheets, fonts, { title: name, date: new Date() }),
    safe(short(name, 75)) + '.pdf',
    'application/pdf',
  );
}
