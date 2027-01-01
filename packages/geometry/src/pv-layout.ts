import type { Project, PvField, PvMount, PvPanel } from '@ed/core';
import { planOrientation } from './calibration';
import { insideSpans } from './building-model';
import { type RoofFace, roofTakeoff } from './roof';
import { type Vec2, add, dot, normalize, perpLeft, scale } from './vec2';

/** Místo pro jeden panel; `key` je řada a sloupec od okapu, `corners` v půdorysu. */
export interface PvSlot {
  key: string;
  /** Střed v desetinách mm v podlaží, nezávislý na pořadí částí po rozdělení. */
  anchor: string;
  faceId: string;
  corners: Vec2[];
  used: boolean;
}
export interface PvLayout {
  slots: PvSlot[];
  unmatched: string[];
  count: number;
  kwp: number;
  tiltDeg: number;
  /** 0 = jih, 90 = západ; null = chybí orientace výkresu. */
  azimuthDeg: number | null;
}
/** noPanel = chybí výkon nebo rozměry panelu, noFace = plocha střechy neexistuje nebo je vodorovná. */
export type PvLayoutIssue = 'noPanel' | 'noFace' | 'noAzimuth' | 'noRoom' | 'unmatched';

type Size = Record<'wp' | 'widthMm' | 'heightMm', number>;
const sizeOf = (x: PvPanel | undefined): Size | null =>
  x?.wp && x.widthMm && x.heightMm ? { wp: x.wp, widthMm: x.widthMm, heightMm: x.heightMm } : null;
const EPS = 0.01;
const minMax = (v: readonly number[]) => [Math.min(...v), Math.max(...v)] as const;

/** Sklon plochy ve °. */
export const faceTilt = (f: RoofFace) =>
  (Math.atan(Math.hypot(f.plane.gx, f.plane.gy)) * 180) / Math.PI;
/** Kam plocha klesá: 0 = jih, 90 = západ, −90 = východ. `top` je azimut horního okraje výkresu. */
export function faceAzimuth(f: RoofFace, top: number): number {
  // osa y výkresu míří dolů
  const onSheet = (Math.atan2(-f.plane.gx, f.plane.gy) * 180) / Math.PI;
  const south = (((onSheet + top - 180) % 360) + 360) % 360;
  return south > 180 ? south - 360 : south;
}

/** Úseky řady, kde se panel vejde celý: ve všech výškách pásu zároveň. */
function rowSpans(polygon: readonly Vec2[], from: number, to: number, reach: [number, number]) {
  const levels = [
    from,
    to,
    ...polygon.flatMap((q) => (q.y > from + EPS && q.y < to - EPS ? [q.y - EPS, q.y + EPS] : [])),
  ];
  let spans: [number, number][] = [[-Infinity, Infinity]];
  for (const y of levels) {
    const at = insideSpans({ x: reach[0], y }, { x: reach[1], y }, polygon).map(
      ([a, b]) => [a + reach[0], b + reach[0]] as const,
    );
    spans = spans.flatMap(([a, b]) =>
      at.flatMap(([c, d]): [number, number][] => {
        const [lo, hi] = [Math.max(a, c), Math.min(b, d)];
        return hi - lo > EPS ? [[lo, hi]] : [];
      }),
    );
  }
  return spans;
}

/** Pravidelný rastr panelů na jedné ploše; sloupce lícují ve všech řadách. */
function layFace(face: RoofFace, index: number, panel: Size, m: PvMount): PvSlot[] {
  const rise = Math.hypot(face.plane.gx, face.plane.gy);
  const up = normalize({ x: face.plane.gx, y: face.plane.gy });
  const u = perpLeft(up);
  const k = Math.hypot(1, rise);
  // souřadnice v rovině střechy: x podél okapu, y po spádu ve skutečné délce
  const local = face.polygon.map((q) => ({ x: dot(q, u), y: dot(q, up) * k }));
  const [w, h] = m.portrait ? [panel.widthMm, panel.heightMm] : [panel.heightMm, panel.widthMm];
  const [y0, y1] = minMax(local.map((q) => q.y));
  const [x0, x1] = minMax(local.map((q) => q.x));
  const pitch = w + m.gapMm;
  const rows: { row: number; y: number; spans: [number, number][] }[] = [];
  for (let row = 0, y = y0 + m.marginMm; y + h + m.marginMm <= y1 + EPS; row++, y += h + m.gapMm) {
    const spans = rowSpans(local, y - m.marginMm + EPS, y + h + m.marginMm - EPS, [x0 - 1, x1 + 1])
      .map(([a, b]): [number, number] => [a + m.marginMm, b - m.marginMm])
      .filter(([a, b]) => b - a >= w - 2 * EPS);
    rows.push({ row, y, spans });
  }
  const columns = ([a, b]: [number, number], start: number) => {
    const first = Math.ceil((a - start - 2 * EPS) / pitch);
    const last = Math.floor((b - w - start + 2 * EPS) / pitch);
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  };
  // posun rastru, při kterém se vejde nejvíc panelů
  let start = 0;
  let best = -1;
  for (const candidate of rows.flatMap((r) => r.spans.map(([a]) => a))) {
    const n = rows.reduce(
      (s, r) => s + r.spans.reduce((t, span) => t + columns(span, candidate).length, 0),
      0,
    );
    if (n > best) [start, best] = [candidate, n];
  }
  // volné místo se rozdělí na obě strany, počet zůstane
  const free = rows.flatMap((r) =>
    r.spans.flatMap((span) => {
      const own = columns(span, start);
      return own.length
        ? [[start + own[0]! * pitch - span[0], span[1] - start - own.at(-1)! * pitch - w] as const]
        : [];
    }),
  );
  if (free.length)
    start += (Math.min(...free.map((x) => x[1])) - Math.min(...free.map((x) => x[0]))) / 2;

  const plan = (x: number, y: number) => add(scale(u, x), scale(up, y / k));
  return rows.flatMap(({ row, y, spans }) =>
    spans.flatMap((span) =>
      columns(span, start).map((column) => {
        const x = start + column * pitch;
        const key = `${index}:${row}:${column}`;
        return {
          key,
          anchor: panelAnchor(plan(x + w / 2, y + h / 2)),
          faceId: face.id,
          corners: [plan(x, y), plan(x + w, y), plan(x + w, y + h), plan(x, y + h)],
          used: true,
        };
      }),
    ),
  );
}

/** Plochy střechy, na které jde dát panely: šikmé, jedna položka za část a stranu. */
export function pvSurfaces(p: Project): { roofId: string; side: number; faces: RoofFace[] }[] {
  const out: ReturnType<typeof pvSurfaces> = [];
  for (const face of roofTakeoff(p).faces) {
    if (faceTilt(face) < 0.1) continue;
    const own = out.find((s) => s.roofId === face.roofId && s.side === face.side);
    if (own) own.faces.push(face);
    else out.push({ roofId: face.roofId, side: face.side, faces: [face] });
  }
  return out;
}

const panelAnchor = (q: Vec2) => '@' + Math.round(q.x * 10) + ':' + Math.round(q.y * 10);

/** Staré projekty čteme podle původního rastru. Nové vazby nesmějí přeskočit na jinou část střechy. */
export function bindPanelSlots(slots: PvSlot[], without: readonly string[]) {
  const lookup = new Map<string, PvSlot | null>();
  for (const s of slots) {
    for (const k of [s.anchor, s.key]) lookup.set(k, lookup.has(k) ? null : s);
  }
  const unmatched: string[] = [];
  for (const k of new Set(without)) {
    const hit = lookup.get(k);
    if (hit) hit.used = false;
    else unmatched.push(k);
  }
  return unmatched;
}

export function pvLayout(
  p: Project,
  field: PvField,
): { layout: PvLayout | null; issues: PvLayoutIssue[] } {
  const m = field.mount;
  const panel = sizeOf(p.energy?.panel);
  if (!m) return { layout: null, issues: [] };
  const surface = pvSurfaces(p).find((s) => s.roofId === m.roofId && s.side === m.side);
  if (!panel || !surface)
    return {
      layout: null,
      issues: [...(panel ? [] : ['noPanel' as const]), ...(surface ? [] : ['noFace' as const])],
    };
  const slots = surface.faces.flatMap((f, i) => layFace(f, i, panel, m));
  const unmatched = bindPanelSlots(slots, m.without);
  const count = slots.filter((s) => s.used).length;
  const top = planOrientation(
    p.energy?.topAzimuthDeg,
    p.floors[surface.faces[0]!.floorId]!.placement.rotationDeg,
  )?.topAzimuthDeg;
  return {
    layout: {
      slots,
      unmatched,
      count,
      kwp: (count * panel.wp) / 1000,
      tiltDeg: faceTilt(surface.faces[0]!),
      azimuthDeg: top === undefined ? null : faceAzimuth(surface.faces[0]!, top),
    },
    issues: [
      ...(top === undefined ? ['noAzimuth' as const] : []),
      ...(unmatched.length ? ['unmatched' as const] : []),
      ...(count ? [] : ['noRoom' as const]),
    ],
  };
}
