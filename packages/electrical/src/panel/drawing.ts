import type { Id, Panel, PanelDevice, PipeStroke, Project } from '@ed/core';
import { cableOf } from '../cable-commands';
import type { CircuitRow } from './circuits';

/**
 * Jednopólové schéma rozvaděče jako výkres (M8a): listy A3 na šířku v mm, hlavní sběrnice s N a PE,
 * sloupec na každý vývod (značka IEC 60617, označení, jištění, kabel a popis svisle), chránič nad
 * svou skupinou, blok skříně a razítko. Uspořádání podle výkresů RP/RG z projektu domu; texty jen
 * z modelu. Čistá geometrie – obrazovka, SVG i PDF kreslí totéž. Texty pro uživatele překládá
 * volající přes `tr` (klíče `panelDrawing.*`).
 */

/** List A3 na šířku, mm; `col` = rozteč sloupců vývodů. */
export const SHEET = { width: 420, height: 297, margin: 10, col: 16 } as const;

/** Svislé úrovně výkresu, mm od horního okraje listu. */
const Y = {
  title: 20,
  net: 25.5,
  bus: 34,
  n: 39,
  rcd: 46,
  sub: 64,
  brk: 72,
  nGroup: 104,
  pe: 112,
  wireEnd: 146,
  textBase: 200,
  block: 222,
} as const;

export type DrawingStroke =
  | 'bus'
  | 'wire'
  | 'n'
  | 'pe'
  | 'thin'
  | 'frame'
  | 'wall'
  | 'symbol'
  | 'route'
  | 'hidden'
  | 'mask'
  | 'shade'
  | 'shadeDark'
  | PipeStroke;

export interface DrawingLine {
  kind: 'line';
  pts: [number, number][];
  stroke: DrawingStroke;
  /** Mnohoúhelník (výkres podlaží, M8b). */
  closed?: boolean;
  /** Výplň barvou čáry. */
  fill?: boolean;
  /** Ovál značky otvoru; DXF ho zapíše jako blok. */
  mark?: { x: number; y: number; rx: number; ry: number };
  /** Vrstva výkresu podlaží (DXF, M8d). */
  layer?: FloorLayer;
}
export interface DrawingCircle {
  kind: 'circle';
  x: number;
  y: number;
  r: number;
  stroke: DrawingStroke;
  fill?: boolean;
  /** Vrstva výkresu podlaží (DXF, M8d). */
  layer?: FloorLayer;
}
export interface DrawingRect {
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  stroke: DrawingStroke;
  fill?: boolean;
  /** Vrstva výkresu podlaží (DXF, M8d). */
  layer?: FloorLayer;
}
export interface DrawingText {
  kind: 'text';
  x: number;
  y: number;
  text: string;
  /** Výška písma, mm. */
  size: number;
  /** Stupně po směru hodin: 0 = vodorovně, −90 = svisle (čte se zdola nahoru). */
  angle: number;
  anchor: 'start' | 'middle' | 'end';
  bold?: boolean;
  /** Vrstva výkresu podlaží (DXF, M8d). */
  layer?: FloorLayer;
}
/** Vrstvy výkresu podlaží (M8d): v DXF jako E-STENY, E-OTVORY… */
export type FloorLayer =
  | 'walls'
  | 'openings'
  | 'rooms'
  | 'devices'
  | 'labels'
  | 'routes'
  | 'water'
  | 'waste'
  | 'heating'
  | 'ventilation'
  | 'gas'
  | 'earthing'
  | 'sheet';
export type DrawingItem = DrawingLine | DrawingCircle | DrawingRect | DrawingText;

/** Klikací oblast přístroje (výběr ve schématu). */
export interface DrawingHit {
  x: number;
  y: number;
  w: number;
  h: number;
  panelDeviceId: Id;
}

export interface DrawingSheet {
  width: number;
  height: number;
  items: DrawingItem[];
  hits: DrawingHit[];
}

export interface DrawingColumn {
  panelDeviceId: Id | null;
  label: string;
  sheet: number;
  x: number;
  /** Chránič, pod kterým sloupec je. */
  groupId: Id | null;
}

export interface DrawingGroup {
  panelDeviceId: Id;
  sheet: number;
  /** Poloha chrániče a rozsah jeho podsběrnice. */
  x: number;
  x1: number;
  x2: number;
}

export interface PanelDrawing {
  sheets: DrawingSheet[];
  columns: DrawingColumn[];
  groups: DrawingGroup[];
}

export type DrawingTranslate = (key: string, params?: Record<string, unknown>) => string;

export interface DrawingMeta {
  /** Datum do razítka, jak se má vytisknout. */
  date: string;
}

const cmp = (a: PanelDevice, b: PanelDevice) =>
  a.label.localeCompare(b.label, 'cs', { numeric: true }) || (a.id < b.id ? -1 : 1);
const numberOf = (label: string) => {
  const m = /\d+/.exec(label);
  return m ? Number(m[0]) : Infinity;
};
const MAX_TEXT = 46;
const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s);

function polesText(pd: PanelDevice): string | null {
  if (pd.poles === null) return null;
  if (pd.poles === 2 && pd.kind === 'rcbo') return '1+N';
  if (pd.poles === 4) return '3+N';
  return String(pd.poles);
}
/** Jištění jako na výkresu: `B16A/1`, `B10A/1+N`, `40A/3`. */
function ratingText(pd: PanelDevice): string | null {
  if (pd.ratedCurrentA === null && pd.characteristic === null) return null;
  const poles = polesText(pd);
  const a = pd.ratedCurrentA !== null ? `${pd.ratedCurrentA}A` : '';
  return `${pd.characteristic ?? ''}${a}${poles ? `/${poles}` : ''}`;
}
function residualText(pd: PanelDevice): string | null {
  if (pd.residualMa === null) return null;
  return `${pd.residualMa}mA${pd.rcdType ? ` (${pd.rcdType})` : ''}`;
}
/** Chránič: `40/4/0,03` (In, póly, IΔn v A). */
function rcdText(pd: PanelDevice): string | null {
  if (pd.ratedCurrentA === null && pd.residualMa === null) return null;
  const ia = pd.residualMa !== null ? String(pd.residualMa / 1000).replace('.', ',') : '?';
  return `${pd.ratedCurrentA ?? '?'}/${pd.poles ?? '?'}/${ia}`;
}

/** Kabel přívodu rozvaděče: zvolený u kabelu, jinak kabel vývodu. */
const feederType = (p: Project, panel: Panel): string | null =>
  cableOf(p, panel.deviceId, 'power')?.cableType ??
  (panel.feedDeviceId ? (p.panelDevices[panel.feedDeviceId]?.feederCable ?? null) : null);

type ColKind = 'supply' | 'spd' | 'out' | 'rcdOnly';
interface Col {
  kind: ColKind;
  pd: PanelDevice | null;
  group: PanelDevice | null;
}
interface Branch {
  cols: Col[];
  rcd: PanelDevice | null;
}

export function panelDrawing(
  p: Project,
  panelId: Id,
  rows: readonly CircuitRow[],
  tr: DrawingTranslate,
  meta: DrawingMeta,
): PanelDrawing {
  const panel = p.panels[panelId];
  const all = Object.values(p.panelDevices)
    .filter((d) => d.panelId === panelId)
    .sort(cmp);
  const of = (...kinds: PanelDevice['kind'][]) => all.filter((d) => kinds.includes(d.kind));

  // ---------- větve a jejich pořadí ----------
  const outgoing = of('breaker', 'rcbo');
  const rcds = of('rcd');
  const inGroup = (b: PanelDevice) => b.rcdId !== null && rcds.some((r) => r.id === b.rcdId);
  const singles = outgoing.filter((b) => !inGroup(b));
  const branches: Branch[] = [
    { cols: [{ kind: 'supply', pd: of('mainSwitch')[0] ?? null, group: null }], rcd: null },
    ...of('spd').map((pd): Branch => ({ cols: [{ kind: 'spd', pd, group: null }], rcd: null })),
    ...singles
      .filter((b) => (b.poles ?? 0) >= 3)
      .map((pd): Branch => ({ cols: [{ kind: 'out', pd, group: null }], rcd: null })),
  ];
  const rest = [
    ...singles
      .filter((b) => (b.poles ?? 0) < 3)
      .map((pd) => ({
        key: numberOf(pd.label),
        first: pd,
        branch: { cols: [{ kind: 'out', pd, group: null }], rcd: null } as Branch,
      })),
    ...rcds.map((rcd) => {
      const brs = outgoing.filter((b) => inGroup(b) && b.rcdId === rcd.id);
      const cols: Col[] = brs.length
        ? brs.map((pd) => ({ kind: 'out', pd, group: rcd }))
        : [{ kind: 'rcdOnly', pd: null, group: rcd }];
      return {
        key: brs.length ? Math.min(...brs.map((b) => numberOf(b.label))) : numberOf(rcd.label),
        first: brs[0] ?? rcd,
        branch: { cols, rcd } as Branch,
      };
    }),
  ].sort((a, b) => a.key - b.key || cmp(a.first, b.first));
  branches.push(...rest.map((r) => r.branch));

  // ---------- rozdělení na listy ----------
  const { width, height, margin, col } = SHEET;
  const left = margin + 12;
  const right = width - margin - 10;
  const cap = Math.floor((right - left) / col);
  const pages: {
    cols: Col[];
    parts: { rcd: PanelDevice; from: number; to: number; first: boolean }[];
  }[] = [{ cols: [], parts: [] }];
  for (const b of branches) {
    let page = pages.at(-1)!;
    if (page.cols.length && page.cols.length + b.cols.length > cap) {
      page = { cols: [], parts: [] };
      pages.push(page);
    }
    // skupina delší než list se rozdělí (výjimečně)
    for (let i = 0; i < b.cols.length;) {
      if (page.cols.length >= cap) {
        page = { cols: [], parts: [] };
        pages.push(page);
      }
      const n = Math.min(b.cols.length - i, cap - page.cols.length);
      if (b.rcd)
        page.parts.push({
          rcd: b.rcd,
          from: page.cols.length,
          to: page.cols.length + n - 1,
          first: i === 0,
        });
      page.cols.push(...b.cols.slice(i, i + n));
      i += n;
    }
  }

  const rowsOf = (id: Id) => rows.filter((r) => r.panelDeviceId === id);
  const v = p.voltageV;
  const netText = `3+N+PE ~50 Hz, ${v}/${Math.round((v * Math.sqrt(3)) / 10) * 10} V, ${p.network}`;
  const columns: DrawingColumn[] = [];
  const groups: DrawingGroup[] = [];

  const sheets = pages.map((page, si): DrawingSheet => {
    const items: DrawingItem[] = [];
    const hits: DrawingHit[] = [];
    const line = (stroke: DrawingStroke, ...pts: [number, number][]) =>
      items.push({ kind: 'line', pts, stroke });
    const text = (
      x: number,
      y: number,
      s: string,
      size = 2.2,
      opts: { angle?: 0 | -90; anchor?: DrawingText['anchor']; bold?: boolean } = {},
    ) =>
      items.push({
        kind: 'text',
        x,
        y,
        text: s,
        size,
        angle: opts.angle ?? 0,
        anchor: opts.anchor ?? 'start',
        ...(opts.bold ? { bold: true } : {}),
      });
    const xOf = (i: number) => left + (i + 0.5) * col;
    const more = si < pages.length - 1;

    // rámeček, nadpis a síť
    items.push({
      kind: 'rect',
      x: margin,
      y: margin,
      w: width - 2 * margin,
      h: height - 2 * margin,
      stroke: 'frame',
    });
    text(margin + 5, Y.title, tr('panelDrawing.title', { label: panel?.label ?? '' }), 4.5, {
      bold: true,
    });
    text(margin + 5, Y.net, netText, 2.2);

    // sběrnice, N a PE přes celý list (pokračování mezi listy)
    const x1 = si === 0 ? xOf(0) : margin + 4;
    const x2 = more ? right + 6 : xOf(Math.max(0, page.cols.length - 1)) + col / 2;
    line('bus', [x1, Y.bus], [x2, Y.bus]);
    line('n', [x1 - (si === 0 ? 6 : 0), Y.n], [x2, Y.n]);
    line('pe', [x1 - (si === 0 ? 6 : 0), Y.pe], [x2, Y.pe]);
    text(x1 - (si === 0 ? 6 : 0), Y.n - 1, 'N', 2);
    text(x1 - (si === 0 ? 6 : 0), Y.pe - 1, 'PE', 2);
    if (more)
      text(right + 6, Y.bus - 1.5, tr('panelDrawing.continuedTo', { n: si + 2 }), 2, {
        anchor: 'end',
      });
    if (si > 0) text(margin + 4, Y.bus - 1.5, tr('panelDrawing.continuedFrom', { n: si }), 2);

    // značky (výška 12 mm od y), IEC 60617 zjednodušeně
    const blade = (x: number, y: number, bottom: number) => {
      line('wire', [x, y], [x, y + 3]);
      line('wire', [x, y + bottom], [x - 3.2, y + 3.6]);
      line('wire', [x, y + bottom], [x, y + 12]);
    };
    const cross = (x: number, y: number) => {
      line('wire', [x - 0.9, y - 0.9], [x + 0.9, y + 0.9]);
      line('wire', [x - 0.9, y + 0.9], [x + 0.9, y - 0.9]);
    };
    const toroid = (x: number, y: number) => {
      items.push({ kind: 'circle', x, y, r: 1.2, stroke: 'wire' });
      line('thin', [x - 1.2, y], [x - 2.2, y - 4.5]);
    };
    const symbol = (kind: PanelDevice['kind'], x: number, y: number) => {
      if (kind === 'spd') {
        line('wire', [x, y], [x, y + 2]);
        items.push({ kind: 'rect', x: x - 1.5, y: y + 2, w: 3, h: 8, stroke: 'wire' });
        line('thin', [x, y + 9], [x, y + 3.2]);
        line('thin', [x - 0.8, y + 4.6], [x, y + 3.2], [x + 0.8, y + 4.6]);
        line('wire', [x, y + 10], [x, y + 12]);
        return;
      }
      blade(x, y, kind === 'rcd' ? 8 : 9);
      if (kind === 'breaker' || kind === 'rcbo') cross(x, y + 3);
      if (kind === 'rcbo') toroid(x, y + 11.6);
      if (kind === 'rcd') toroid(x, y + 10);
      if (kind === 'mainSwitch') {
        line('wire', [x - 1, y + 3], [x + 1, y + 3]);
        items.push({ kind: 'circle', x, y: y + 3.6, r: 0.6, stroke: 'wire' });
      }
    };
    const polesMark = (x: number, y: number, poles: number | null) => {
      if ((poles ?? 0) < 3) return;
      for (const d of [-1.2, 0, 1.2]) line('thin', [x - 1.2, y + d + 0.8], [x + 1.2, y + d - 0.8]);
    };
    const labels = (x: number, y: number, pd: PanelDevice, lines: (string | null)[]) => {
      text(x + 2.6, y + 2, pd.label, 2.2, { bold: true });
      lines
        .filter((l): l is string => !!l)
        .forEach((l, i) => text(x + 2.6, y + 4.8 + i * 2.6, l, 1.9));
    };
    const bottom = (x: number, cable: string | null, desc: string | null) => {
      if (cable) text(x - 1, Y.textBase, clip(cable), 2, { angle: -90 });
      if (desc) text(x + 2.6, Y.textBase, clip(desc), 2, { angle: -90 });
    };

    // chrániče se skupinou
    for (const part of page.parts) {
      const gx1 = xOf(part.from);
      const gx2 = xOf(part.to);
      const gx = (gx1 + gx2) / 2;
      if (part.first) {
        groups.push({ panelDeviceId: part.rcd.id, sheet: si, x: gx, x1: gx1, x2: gx2 });
        line('wire', [gx, Y.bus], [gx, Y.rcd]);
        symbol('rcd', gx, Y.rcd);
        line('wire', [gx, Y.rcd + 12], [gx, Y.sub]);
        labels(gx, Y.rcd, part.rcd, [rcdText(part.rcd), residualText(part.rcd)]);
        hits.push({ x: gx - 6, y: Y.rcd - 1, w: 14, h: 14, panelDeviceId: part.rcd.id });
      }
      line('bus', [gx1, Y.sub], [gx2, Y.sub]);
      line('n', [gx1 - col / 2 + 2, Y.nGroup], [gx2 + col / 2 - 2, Y.nGroup]);
      text(gx1 + 1, Y.nGroup - 1, `N ${part.rcd.label}`, 1.9);
    }

    // sloupce
    page.cols.forEach((c, i) => {
      const x = xOf(i);
      columns.push({
        panelDeviceId: c.pd?.id ?? null,
        label: c.pd?.label ?? '',
        sheet: si,
        x,
        groupId: c.group?.id ?? null,
      });
      const pd = c.pd;
      if (c.kind === 'supply') {
        const feed = panel?.feedDeviceId ? p.panelDevices[panel.feedDeviceId] : undefined;
        const src = feed ? `${p.panels[feed.panelId]?.label ?? '?'}/${feed.label}` : null;
        polesMark(x, Y.n + 5, pd?.poles ?? 3);
        // elektroměr nad hlavním vypínačem
        const meter = of('meter')[0];
        if (meter) {
          items.push({ kind: 'rect', x: x - 2.5, y: Y.rcd + 2, w: 5, h: 7, stroke: 'wire' });
          text(x, Y.rcd + 6.6, 'kWh', 1.5, { anchor: 'middle' });
          text(x + 3.4, Y.rcd + 4, meter.label, 2.2, { bold: true });
          hits.push({ x: x - 6, y: Y.rcd, w: 14, h: 11, panelDeviceId: meter.id });
        }
        if (pd) {
          line('wire', [x, Y.bus], [x, Y.brk]);
          symbol('mainSwitch', x, Y.brk);
          line('wire', [x, Y.brk + 12], [x, Y.wireEnd]);
          labels(x, Y.brk, pd, [ratingText(pd)]);
          hits.push({ x: x - 6, y: Y.brk - 1, w: 14, h: 14, panelDeviceId: pd.id });
        } else line('wire', [x, Y.bus], [x, Y.wireEnd]);
        bottom(
          x,
          (panel && feederType(p, panel)) ?? null,
          src ? tr('panelDrawing.supplyFrom', { source: src }) : tr('panelDrawing.supply'),
        );
        return;
      }
      if (c.kind === 'spd' && pd) {
        line('wire', [x, Y.bus], [x, Y.brk]);
        symbol('spd', x, Y.brk);
        line('wire', [x, Y.brk + 12], [x, Y.pe]);
        items.push({ kind: 'circle', x, y: Y.pe, r: 0.5, stroke: 'pe', fill: true });
        labels(x, Y.brk, pd, []);
        bottom(x, null, pd.description);
        hits.push({ x: x - 6, y: Y.brk - 1, w: 14, h: 14, panelDeviceId: pd.id });
        return;
      }
      if (c.kind === 'rcdOnly' || !pd) return;
      const top = c.group ? Y.sub : Y.bus;
      line('wire', [x, top], [x, Y.brk]);
      polesMark(x, Y.brk - 4, pd.poles);
      symbol(pd.kind, x, Y.brk);
      line('wire', [x, Y.brk + 12], [x, Y.wireEnd]);
      labels(x, Y.brk, pd, [
        ratingText(pd),
        pd.breakingKa !== null ? `${pd.breakingKa} kA` : null,
        pd.kind === 'rcbo' ? residualText(pd) : null,
      ]);
      hits.push({ x: x - 6, y: Y.brk - 1, w: 14, h: 14, panelDeviceId: pd.id });
      const rs = rowsOf(pd.id);
      const sub = Object.values(p.panels).find((o) => o.feedDeviceId === pd.id);
      const cable =
        (sub && feederType(p, sub)) ??
        pd.feederCable ??
        rs.flatMap((r) => r.feederCables).find((c): c is string => !!c) ??
        rs.flatMap((r) => r.cableTypes)[0] ??
        null;
      const rooms = [...new Set(rs.flatMap((r) => r.rooms))].join(', ');
      const desc =
        pd.description ?? (sub?.label || rooms || (rs.length ? null : tr('panelDrawing.reserve')));
      bottom(x, cable, desc);
      if (pd.note) text(x + 5.2, Y.textBase, clip(pd.note), 1.7, { angle: -90 });
    });

    // blok skříně (první list) – jen vyplněné údaje
    if (si === 0 && panel) {
      const e = panel.enclosure;
      const lines: string[] = [];
      const name = [e.manufacturer, e.type].filter(Boolean).join(' ');
      if (name) lines.push(tr('panelDrawing.enclosure', { name }));
      if (e.mounting) lines.push(tr(`panelDrawing.mounting.${e.mounting}`));
      if (e.rows !== null && e.modulesPerRow !== null)
        lines.push(
          tr('panelDrawing.modules', {
            modules: e.rows * e.modulesPerRow,
            extra: e.modulesExtra ?? 0,
          }),
        );
      if (e.dimensionsMm) {
        const [w, h, d] = e.dimensionsMm;
        lines.push(tr('panelDrawing.dimensions', { w, h, d }));
      }
      if (e.ip) lines.push(tr('panelDrawing.ip', { ip: e.ip }));
      if (e.maxCurrentA !== null) lines.push(tr('panelDrawing.maxCurrent', { a: e.maxCurrentA }));
      lines.push(...e.reserveNotes);
      lines.slice(0, 12).forEach((l, i) => text(margin + 5, Y.block + i * 4, l, 2.5));
    }

    // razítko
    const sw = 170;
    const sh = 40;
    const sx = width - margin - sw;
    const sy = height - margin - sh;
    items.push({ kind: 'rect', x: sx, y: sy, w: sw, h: sh, stroke: 'frame' });
    for (const yy of [sy + 10, sy + 18, sy + 26, sy + 33]) line('thin', [sx, yy], [sx + sw, yy]);
    line('thin', [sx + 85, sy + 18], [sx + 85, sy + 33]);
    text(sx + 3, sy + 7, p.name, 4, { bold: true });
    text(sx + 3, sy + 15.5, tr('panelDrawing.drawingTitle', { label: panel?.label ?? '' }), 3);
    text(sx + 3, sy + 23.5, tr('panelDrawing.date', { date: meta.date }), 2.4);
    text(sx + 88, sy + 23.5, tr('panelDrawing.profile', { profile: p.rulesProfile }), 2.4);
    text(sx + 3, sy + 31, tr('panelDrawing.format', { version: p.schemaVersion }), 2.4);
    text(sx + 88, sy + 31, tr('panelDrawing.sheet', { n: si + 1, count: pages.length }), 2.4);
    text(sx + 3, sy + 37.5, tr('panelDrawing.legalNote'), 2.4, { bold: true });

    return { width, height, items, hits };
  });

  return { sheets, columns, groups };
}
