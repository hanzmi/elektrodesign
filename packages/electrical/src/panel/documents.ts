import { railDevices } from '../dc-fuse';
import { CommandError, type Id, type PanelDevice, type Project } from '@ed/core';
import type { CircuitRow } from './circuits';
import { previewPanelLayout } from './commands';
import type { DrawingItem, DrawingMeta, DrawingStroke, DrawingTranslate } from './drawing';
import { FUSE_MODULES as HALF, MODULE_WIDTH_MM, railWidth } from './layout';
import { ILLUSTRATIVE_3D } from './scene3d';

/**
 * Dokumentace rozvaděče k tisku (M8c): čelní pohled v měřítku, štítky 1:1 a tabulka obvodů.
 * Čisté funkce nad modelem; listy v mm papíru (y dolů), stejné položky jako schéma (M8a).
 */

/** Výška pásku štítků, mm (Q52: volba aplikace, ne údaj z normy ani od výrobce). */
export const LABEL_STRIP_MM = 12;

export interface DocSheet {
  width: number;
  height: number;
  items: DrawingItem[];
}

export const MARGIN = 10;
const STAMP_W = 170;
export const STAMP_H = 40;
const r2 = (v: number) => Math.round(v * 1000) / 1000;
/** Odhad šířky textu Noto Sans (průměrný znak ≈ 0,55 výšky písma). */
export const fitText = (s: string, widthMm: number, size: number) => {
  const max = Math.max(1, Math.floor(widthMm / (size * 0.55)));
  return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;
};

export class Sheet implements DocSheet {
  items: DrawingItem[] = [];
  constructor(
    public width: number,
    public height: number,
  ) {}
  line(stroke: DrawingStroke, pts: [number, number][], extra: object = {}) {
    this.items.push({ kind: 'line', pts: pts.map(([x, y]) => [r2(x), r2(y)]), stroke, ...extra });
  }
  rect(stroke: DrawingStroke, x: number, y: number, w: number, h: number) {
    this.items.push({ kind: 'rect', x: r2(x), y: r2(y), w: r2(w), h: r2(h), stroke });
  }
  text(
    x: number,
    y: number,
    text: string,
    size: number,
    o: { anchor?: 'start' | 'middle' | 'end'; bold?: boolean; vertical?: boolean } = {},
  ) {
    this.items.push({
      kind: 'text',
      x: r2(x),
      y: r2(y),
      text,
      size: r2(size),
      angle: o.vertical ? -90 : 0,
      anchor: o.anchor ?? 'start',
      ...(o.bold ? { bold: true } : {}),
    });
  }
  frame() {
    this.rect('frame', MARGIN, MARGIN, this.width - 2 * MARGIN, this.height - 2 * MARGIN);
  }
  /** Razítko vpravo dole jako u schématu (M8a). */
  stamp(
    p: Project,
    title: string,
    n: number,
    count: number,
    tr: DrawingTranslate,
    meta: DrawingMeta,
  ) {
    const sx = this.width - MARGIN - STAMP_W;
    const sy = this.height - MARGIN - STAMP_H;
    this.rect('frame', sx, sy, STAMP_W, STAMP_H);
    for (const yy of [sy + 10, sy + 18, sy + 26, sy + 33])
      this.line('thin', [
        [sx, yy],
        [sx + STAMP_W, yy],
      ]);
    this.line('thin', [
      [sx + 85, sy + 18],
      [sx + 85, sy + 33],
    ]);
    this.text(sx + 3, sy + 7, p.name, 4, { bold: true });
    this.text(sx + 3, sy + 15.5, title, 3);
    this.text(sx + 3, sy + 23.5, tr('panelDrawing.date', { date: meta.date }), 2.4);
    this.text(sx + 88, sy + 23.5, tr('panelDrawing.profile', { profile: p.rulesProfile }), 2.4);
    this.text(sx + 3, sy + 31, tr('panelDrawing.format', { version: p.schemaVersion }), 2.4);
    this.text(sx + 88, sy + 31, tr('panelDrawing.sheet', { n, count }), 2.4);
    this.text(sx + 3, sy + 37.5, tr('panelDrawing.legalNote'), 2.4, { bold: true });
  }
}

function panelData(p: Project, panelId: Id) {
  const panel = p.panels[panelId];
  if (!panel) throw new CommandError(`Rozvaděč ${panelId} neexistuje.`);
  const preview = previewPanelLayout(p, panelId);
  const rows = Math.max(1, panel.enclosure.rows ?? preview.rows);
  const perRow = Math.max(1, panel.enclosure.modulesPerRow ?? preview.modulesPerRow);
  const devices = railDevices(p, panelId).sort(
    (a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }) || (a.id < b.id ? -1 : 1),
  );
  const placed = devices.filter((d) => d.slot && d.slot.row < rows);
  const unplaced = devices.filter((d) => !d.slot || d.slot.row >= rows);
  return { panel, rows, perRow, placed, unplaced };
}

const modulesOf = railWidth;

/** Jištění na čelním pohledu: `B16`, chránič `40/0,03`, jinak jmenovitý proud. */
function ratingShort(d: PanelDevice): string | null {
  if (d.kind === 'rcd') {
    if (d.ratedCurrentA === null && d.residualMa === null) return null;
    const ia = d.residualMa !== null ? String(d.residualMa / 1000).replace('.', ',') : '?';
    return `${d.ratedCurrentA ?? '?'}/${ia}`;
  }
  if (d.characteristic === null && d.ratedCurrentA === null) return null;
  return `${d.characteristic ?? ''}${d.ratedCurrentA ?? '?'}${d.characteristic ? '' : 'A'}`;
}

// ---------------------------------------------------------------- čelní pohled

export interface PanelFrontDrawing {
  sheet: DocSheet;
  /** Měřítko 1:scale (Q51: 1:2, když se nevejde, 1:5). */
  scale: 2 | 5;
  fits: boolean;
}

export function panelFrontDrawing(
  p: Project,
  panelId: Id,
  tr: DrawingTranslate,
  meta: DrawingMeta,
): PanelFrontDrawing {
  const { panel, rows, perRow, placed, unplaced } = panelData(p, panelId);
  const C = ILLUSTRATIVE_3D;
  const railLen = perRow * MODULE_WIDTH_MM;
  const dims = panel.enclosure.dimensionsMm;
  const W = dims?.[0] ?? railLen + 2 * C.marginMm;
  const H = dims?.[1] ?? rows * C.rowPitchMm + 2 * C.marginMm;
  const s = new Sheet(420, 297);
  const area = {
    x0: MARGIN + 5,
    y0: MARGIN + 18,
    x1: 420 - MARGIN - 5,
    y1: 297 - MARGIN - STAMP_H - 5,
  };
  const aw = area.x1 - area.x0;
  const ah = area.y1 - area.y0;
  const fitsAt = (k: number) => W / k <= aw && H / k <= ah;
  const scale: 2 | 5 = fitsAt(2) ? 2 : 5;
  const fits = fitsAt(scale);
  const k = 1 / scale;
  // skříň na střed kreslicí plochy
  const ox = area.x0 + (aw - W * k) / 2;
  const oy = area.y0 + Math.max(0, (ah - H * k) / 2);
  s.frame();
  s.text(MARGIN + 5, MARGIN + 9, tr('panelFront.title', { label: panel.label }), 4.5, {
    bold: true,
  });
  s.text(MARGIN + 5, MARGIN + 14.5, tr('panelFront.scale', { scale }), 2.6);
  if (unplaced.length)
    s.text(
      MARGIN + 60,
      MARGIN + 14.5,
      tr('panelFront.unplaced', { labels: unplaced.map((d) => d.label || '?').join(', ') }),
      2.4,
    );
  s.rect('frame', ox, oy, W * k, H * k);
  const railX = ox + ((W - railLen) / 2) * k;
  const rowsTop = oy + ((H - rows * C.rowPitchMm) / 2) * k;
  const used = new Set<string>();
  for (let r = 0; r < rows; r++) {
    const cy = rowsTop + (r + 0.5) * C.rowPitchMm * k;
    s.rect('thin', railX, cy - (C.railHeightMm / 2) * k, railLen * k, C.railHeightMm * k);
    s.text(railX - 2, cy + 1, String(r + 1), 2.4, { anchor: 'end' });
  }
  for (const d of placed) {
    const m = modulesOf(d);
    const r = d.slot!.row;
    const cy = rowsTop + (r + 0.5) * C.rowPitchMm * k;
    const x = railX + d.slot!.index * MODULE_WIDTH_MM * k;
    const w = m * MODULE_WIDTH_MM * k;
    const h = C.deviceHeightMm * k;
    for (let i = 0; i < m; i += HALF) used.add(`${r}:${d.slot!.index + i}`);
    s.rect('wire', x, cy - h / 2, w, h);
    const size = Math.min(2.6, MODULE_WIDTH_MM * k * 0.6, w * 0.9);
    const half = h / 2 - 1;
    const tx = x + w / 2 + size * 0.35;
    s.text(tx, cy - 0.8, fitText(d.label || '?', half, size), size, { bold: true, vertical: true });
    const rating = ratingShort(d);
    if (rating)
      s.text(tx, cy + 0.8, fitText(rating, half, size), size, { vertical: true, anchor: 'end' });
  }
  // volné moduly (rezerva) čárkovaně
  for (let r = 0; r < rows; r++) {
    const cy = rowsTop + (r + 0.5) * C.rowPitchMm * k;
    const h = C.deviceHeightMm * k * 0.6;
    let i = 0;
    while (i < perRow) {
      if (used.has(`${r}:${i}`)) {
        i += HALF;
        continue;
      }
      const start = i;
      while (i < perRow && !used.has(`${r}:${i}`)) i += HALF;
      const x0 = railX + start * MODULE_WIDTH_MM * k;
      const x1 = railX + i * MODULE_WIDTH_MM * k;
      s.line(
        'hidden',
        [
          [x0, cy - h / 2],
          [x1, cy - h / 2],
          [x1, cy + h / 2],
          [x0, cy + h / 2],
        ],
        { closed: true },
      );
    }
  }
  s.stamp(p, tr('panelFront.title', { label: panel.label }), 1, 1, tr, meta);
  return { sheet: s, scale, fits };
}

// ---------------------------------------------------------------- štítky

interface LabelCell {
  w: number;
  device: PanelDevice | null;
}

/** Popis štítku: popis vývodu, jinak místnosti obvodu (Q52). */
function labelDescription(d: PanelDevice, rows: readonly CircuitRow[]): string {
  if (d.description) return d.description;
  const rooms = [...new Set(rows.filter((r) => r.panelDeviceId === d.id).flatMap((r) => r.rooms))];
  return rooms.join(', ');
}

/** Šířka části pásku (A4 na výšku, okraje a značky ořezu), mm. */
const STRIP_MAX = 180;

export function panelLabelSheets(
  p: Project,
  panelId: Id,
  circuitRows: readonly CircuitRow[],
  tr: DrawingTranslate,
  meta: DrawingMeta,
): DocSheet[] {
  const { panel, rows, perRow, placed } = panelData(p, panelId);
  // pásky po řadách: buňky přístrojů a volné moduly (po jednom, aby šlo dělit)
  const strips: { row: number; parts: LabelCell[][] }[] = [];
  for (let r = 0; r < rows; r++) {
    const inRow = placed
      .filter((d) => d.slot!.row === r)
      .sort((a, b) => a.slot!.index - b.slot!.index);
    const cells: LabelCell[] = [];
    let i = 0;
    for (const d of inRow) {
      while (i < d.slot!.index && i < perRow) {
        // do hranice modulu, u pojistky v půli modulu jen půlka
        const next = Math.min(Math.floor(i) + 1, d.slot!.index);
        cells.push({ w: (next - i) * MODULE_WIDTH_MM, device: null });
        i = next;
      }
      const m = modulesOf(d);
      cells.push({ w: m * MODULE_WIDTH_MM, device: d });
      i = d.slot!.index + m;
    }
    // volné moduly za posledním přístrojem a řady bez přístrojů se netisknou
    if (!inRow.length) continue;
    const total = cells.reduce((a, c) => a + c.w, 0);
    const target = total / Math.ceil(total / STRIP_MAX);
    const parts: LabelCell[][] = [[]];
    let acc = 0;
    for (const c of cells) {
      const cur = parts[parts.length - 1]!;
      if (cur.length && (acc + c.w > STRIP_MAX || acc >= target - 1e-6)) {
        parts.push([c]);
        acc = c.w;
      } else {
        cur.push(c);
        acc += c.w;
      }
    }
    strips.push({ row: r, parts });
  }

  const sheets: Sheet[] = [];
  const PITCH = LABEL_STRIP_MM + 12;
  let s: Sheet | null = null;
  let y = 0;
  const bottom = 297 - MARGIN - STAMP_H - 5;
  const newSheet = () => {
    s = new Sheet(210, 297);
    s.frame();
    s.text(MARGIN + 5, MARGIN + 9, tr('panelLabels.title', { label: panel.label }), 4.5, {
      bold: true,
    });
    s.text(MARGIN + 5, MARGIN + 14.5, tr('panelLabels.hint'), 2.4);
    sheets.push(s);
    y = MARGIN + 24;
    return s;
  };
  for (const st of strips) {
    st.parts.forEach((part, pi) => {
      let sh: Sheet = s ?? newSheet();
      if (y + PITCH > bottom) sh = newSheet();
      sh.text(
        15,
        y,
        tr('panelLabels.strip', { row: st.row + 1, part: pi + 1, parts: st.parts.length }),
        2.4,
      );
      const top = y + 2;
      let x = 15;
      for (const c of part) {
        if (c.device) {
          sh.rect('wire', x, top, c.w, LABEL_STRIP_MM);
          sh.text(x + c.w / 2, top + 4.6, fitText(c.device.label || '?', c.w - 1, 2.8), 2.8, {
            anchor: 'middle',
            bold: true,
          });
          const desc = labelDescription(c.device, circuitRows);
          if (desc)
            sh.text(x + c.w / 2, top + 9.2, fitText(desc, c.w - 1, 1.9), 1.9, { anchor: 'middle' });
        } else sh.rect('thin', x, top, c.w, LABEL_STRIP_MM);
        x += c.w;
      }
      // značky ořezu v rozích pásku
      for (const [cx, cy, dx, dy] of [
        [15, top, -1, -1],
        [x, top, 1, -1],
        [15, top + LABEL_STRIP_MM, -1, 1],
        [x, top + LABEL_STRIP_MM, 1, 1],
      ] as const) {
        sh.line('thin', [
          [cx + dx * 1, cy],
          [cx + dx * 4, cy],
        ]);
        sh.line('thin', [
          [cx, cy + dy * 1],
          [cx, cy + dy * 4],
        ]);
      }
      y += PITCH;
    });
  }
  if (!sheets.length) newSheet();
  sheets.forEach((sh, i) =>
    sh.stamp(p, tr('panelLabels.title', { label: panel.label }), i + 1, sheets.length, tr, meta),
  );
  return sheets;
}

// ---------------------------------------------------------------- tabulka obvodů

export type CircuitCell = string | number | null;

/** Buňky tabulky obvodů (první řádek hlavička) – společné pro XLSX i PDF. */
export function circuitTableCells(
  rows: readonly CircuitRow[],
  tr: DrawingTranslate,
): CircuitCell[][] {
  const head = [
    'circuits.circuit',
    'circuits.protection',
    'circuits.rcd',
    'circuits.phase',
    'circuits.cable',
    'circuits.lengthM',
    'circuits.rooms',
    'circuits.devices',
    'circuits.power',
    'circuits.ib',
  ].map((k) => tr(k));
  const body = rows.map((r): CircuitCell[] => [
    r.circuit,
    r.protection === null ? null : `${r.protection}${r.poles ? ` · ${r.poles}P` : ''}`,
    r.rcd,
    r.phase,
    r.cableTypes.join(', ') || null,
    r.lengthMm === null ? null : Math.round(r.lengthMm / 100) / 10,
    r.rooms.join(', ') || null,
    r.deviceIds.length || tr('circuits.reserve'),
    r.powerW,
    r.ibA === null ? null : Math.round(r.ibA * 10) / 10,
  ]);
  return [head, ...body];
}

/** Šířky sloupců tabulky v PDF, mm (A4 na šířku, Q53). */
const COLS = [28, 24, 18, 14, 40, 16, 74, 14, 22, 16];
const ROW_H = 6;

const cellText = (v: CircuitCell) =>
  v === null ? '—' : typeof v === 'number' ? String(v).replace('.', ',') : v;

export function circuitTableSheets(
  p: Project,
  panelId: Id,
  rows: readonly CircuitRow[],
  tr: DrawingTranslate,
  meta: DrawingMeta,
): DocSheet[] {
  const panel = p.panels[panelId];
  if (!panel) throw new CommandError(`Rozvaděč ${panelId} neexistuje.`);
  return tableSheets(p, {
    title: tr('circuitTable.title', { label: panel.label }),
    cells: circuitTableCells(rows, tr),
    cols: COLS,
    empty: tr('circuits.none'),
    tr,
    meta,
  });
}

/** Tabulka na listech A4 na šířku; první řádek buněk je hlavička. */
export function tableSheets(
  p: Project,
  {
    title,
    cells,
    cols,
    empty,
    tr,
    meta,
  }: {
    title: string;
    cells: CircuitCell[][];
    cols: readonly number[];
    empty: string;
    tr: DrawingTranslate;
    meta: DrawingMeta;
  },
): DocSheet[] {
  const [head, ...body] = cells as [CircuitCell[], ...CircuitCell[][]];
  const top = MARGIN + 18;
  const perPage = Math.max(1, Math.floor((210 - MARGIN - STAMP_H - 5 - top - ROW_H) / ROW_H));
  const pages: CircuitCell[][][] = [];
  for (let i = 0; i < Math.max(1, body.length); i += perPage)
    pages.push(body.slice(i, i + perPage));
  const width = cols.reduce((a, b) => a + b, 0);
  return pages.map((page, pi) => {
    const s = new Sheet(297, 210);
    s.frame();
    s.text(MARGIN + 5, MARGIN + 9, title, 4.5, { bold: true });
    if (!body.length) s.text(MARGIN + 5, top + 4, empty, 2.6);
    const x0 = MARGIN + 5;
    const drawRow = (cells: CircuitCell[], y: number, bold: boolean) => {
      let x = x0;
      cells.forEach((c, i) => {
        const w = cols[i]!;
        s.text(x + 1, y + 4.2, fitText(cellText(c), w - 2, 2.4), 2.4, bold ? { bold: true } : {});
        x += w;
      });
    };
    if (body.length) {
      drawRow(head, top, true);
      page.forEach((r, i) => drawRow(r, top + (i + 1) * ROW_H, false));
      const y1 = top + (page.length + 1) * ROW_H;
      s.rect('wire', x0, top, width, y1 - top);
      s.line('wire', [
        [x0, top + ROW_H],
        [x0 + width, top + ROW_H],
      ]);
      for (let i = 2; i <= page.length; i++)
        s.line('thin', [
          [x0, top + i * ROW_H],
          [x0 + width, top + i * ROW_H],
        ]);
      let x = x0;
      for (const w of cols.slice(0, -1)) {
        x += w;
        s.line('thin', [
          [x, top],
          [x, y1],
        ]);
      }
    }
    s.stamp(p, title, pi + 1, pages.length, tr, meta);
    return s;
  });
}
