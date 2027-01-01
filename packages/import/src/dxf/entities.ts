import type { PdfSegment, Pt } from '../pdf/types';
import { type DxfGroup, type DxfRecord, first, num } from './read';
import { type BulgePt, arc, circleArc, lines, polyline, rad, spline } from './shapes';

const val = (g: DxfGroup | undefined) => Number.parseFloat(g?.[1] ?? '') || 0;

/** Body zapsané opakováním dvojice kódů (10/20, 11/21…). */
export function points(r: DxfRecord, code: number): Pt[] {
  const out: Pt[] = [];
  for (const g of r.g) {
    if (g[0] === code) out.push({ x: val(g), y: 0 });
    else if (g[0] === code + 10 && out.length) out.at(-1)!.y = val(g);
  }
  return out;
}

const list = (r: DxfRecord, code: number) => r.g.filter((g) => g[0] === code).map(val);

/** Lomená čára s oblouky; kód 42 patří k naposledy zapsanému vrcholu. */
function lwVertices(groups: readonly DxfGroup[]): BulgePt[] {
  const out: BulgePt[] = [];
  for (const g of groups) {
    const last = out.at(-1);
    if (g[0] === 10) out.push({ x: val(g), y: 0, bulge: 0 });
    else if (g[0] === 20 && last) last.y = val(g);
    else if (g[0] === 42 && last) last.bulge = val(g);
  }
  return out;
}

/** Multičára (často stěny): každý prvek stylu je rovnoběžka posunutá po ose zkosení. */
function mline(r: DxfRecord): PdfSegment[] {
  const rows: Pt[][] = [];
  let at: Pt = { x: 0, y: 0 };
  let miter: Pt = { x: 0, y: 0 };
  let element = -1;
  let wanted = false;
  for (const g of r.g) {
    if (g[0] === 11) {
      at = { x: val(g), y: 0 };
      element = -1;
    } else if (g[0] === 21) at.y = val(g);
    else if (g[0] === 13) miter = { x: val(g), y: 0 };
    else if (g[0] === 23) miter.y = val(g);
    else if (g[0] === 74) {
      element++;
      wanted = val(g) > 0;
    } else if (g[0] === 41 && wanted) {
      // první parametr je vzdálenost rovnoběžky, další jen přerušení čáry
      (rows[element] ??= []).push({ x: at.x + miter.x * val(g), y: at.y + miter.y * val(g) });
      wanted = false;
    }
  }
  const closed = (num(r, 71) & 2) === 2;
  return rows.flatMap((pts) => lines(pts, closed));
}

/** Hranice šrafy; kódy se opakují, proto se čtou popořadě. */
function hatch(r: DxfRecord): PdfSegment[] {
  const g = r.g;
  const out: PdfSegment[] = [];
  let i = g.findIndex((x) => x[0] === 91);
  if (i < 0) return out;
  const loops = val(g[i++]);
  const take = (code: number): number | null => (g[i]?.[0] === code ? val(g[i++]) : null);
  const point = (code: number): Pt => ({ x: take(code) ?? 0, y: take(code + 10) ?? 0 });
  for (let n = 0; n < loops; n++) {
    while (i < g.length && g[i]![0] !== 92) i++;
    const flags = take(92);
    if (flags === null) break;
    if (flags & 2) {
      take(72);
      const closed = take(73) !== 0;
      const count = take(93) ?? 0;
      const pts: BulgePt[] = [];
      for (let k = 0; k < count; k++) pts.push({ ...point(10), bulge: take(42) ?? 0 });
      out.push(...polyline(pts, closed));
      continue;
    }
    const edges = take(93) ?? 0;
    for (let k = 0; k < edges; k++) {
      const kind = take(72);
      if (kind === 1) out.push(...lines([point(10), point(11)], false));
      else if (kind === 2 || kind === 3) {
        const c = point(10);
        const major = kind === 3 ? point(11) : { x: take(40) ?? 0, y: 0 };
        const ratio = kind === 3 ? (take(40) ?? 1) : 1;
        let from = rad(take(50) ?? 0);
        let to = rad(take(51) ?? 360);
        // oblouk po směru hodin má úhly s opačným znaménkem
        if (take(73) === 0) [from, to] = [-to, -from];
        if (to <= from) to += 2 * Math.PI;
        out.push(...arc(c, major, { x: -major.y * ratio, y: major.x * ratio }, from, to));
      } else if (kind === 4) {
        const degree = take(94) ?? 3;
        take(73);
        take(74);
        const knotCount = take(95) ?? 0;
        const ctrlCount = take(96) ?? 0;
        const knots = Array.from({ length: knotCount }, () => take(40) ?? 0);
        const weights: number[] = [];
        const ctrl = Array.from({ length: ctrlCount }, () => {
          const p = point(10);
          weights.push(take(42) ?? 1);
          return p;
        });
        out.push(...spline(degree, knots, ctrl, weights, []));
      } else break;
    }
  }
  return out;
}

export interface EntityShape {
  segments: PdfSegment[];
  closed?: boolean;
  /** Plná výplň / vzorek šrafy; bez hodnoty jen čára. */
  fill?: 'solid' | 'pattern';
  /** Entita je zapsaná v rovině se zrcadlenou osou x (normála míří dolů). */
  mirrored?: boolean;
}

/** Tvar kreslicí entity; null = tenhle typ se nečte. `vertices` jsou body staré lomené čáry. */
export function entityShape(r: DxfRecord, vertices: readonly DxfRecord[]): EntityShape | null {
  const mirrored = num(r, 230, 1) < 0;
  const c = { x: num(r, 10), y: num(r, 20) };
  switch (r.type) {
    case 'LINE':
      return { segments: lines([c, { x: num(r, 11), y: num(r, 21) }], false) };
    case 'CIRCLE':
      return { segments: circleArc(c, num(r, 40), 0, 360), closed: true, mirrored };
    case 'ARC':
      return { segments: circleArc(c, num(r, 40), num(r, 50), num(r, 51, 360)), mirrored };
    case 'ELLIPSE': {
      const u = { x: num(r, 11), y: num(r, 21) };
      const ratio = num(r, 40, 1) * (mirrored ? -1 : 1);
      const from = num(r, 41);
      let to = num(r, 42, 2 * Math.PI);
      if (to <= from) to += 2 * Math.PI;
      return { segments: arc(c, u, { x: -u.y * ratio, y: u.x * ratio }, from, to) };
    }
    case 'LWPOLYLINE': {
      const closed = (num(r, 70) & 1) === 1;
      return { segments: polyline(lwVertices(r.g), closed), closed, mirrored };
    }
    case 'POLYLINE': {
      const flags = num(r, 70);
      // sítě a plochy nejsou čáry půdorysu
      if (flags & (16 | 64)) return null;
      const closed = (flags & 1) === 1;
      const pts = vertices
        .filter((v) => !(num(v, 70) & 16))
        .map((v) => ({ x: num(v, 10), y: num(v, 20), bulge: num(v, 42) }));
      return { segments: polyline(pts, closed), closed, mirrored: mirrored && !(flags & 8) };
    }
    case 'MLINE':
      return { segments: mline(r) };
    case 'SPLINE': {
      const closed = (num(r, 70) & 1) === 1;
      return {
        segments: spline(num(r, 71, 3), list(r, 40), points(r, 10), list(r, 41), points(r, 11)),
        closed,
      };
    }
    case 'LEADER':
      return { segments: lines(points(r, 10), false) };
    case 'SOLID':
    case 'TRACE': {
      const p = [10, 11, 13, 12].map((code) => ({ x: num(r, code), y: num(r, code + 10) }));
      if (first(r, 13) === undefined) p.splice(2, 1);
      return { segments: lines(p, true), closed: true, fill: 'solid', mirrored };
    }
    case 'HATCH':
      return {
        segments: hatch(r),
        closed: true,
        fill: num(r, 70) === 1 ? 'solid' : 'pattern',
        mirrored,
      };
    default:
      return null;
  }
}

/** Čistý text bez formátovacích značek, po řádcích. */
export function plainText(raw: string, multiline: boolean): string[] {
  const special = (s: string) =>
    s
      .replace(/%%c/gi, 'Ø')
      .replace(/%%d/gi, '°')
      .replace(/%%p/gi, '±')
      .replace(/%%[uok]/gi, '');
  if (!multiline) return [special(raw)];
  const text = raw
    .replace(/\\\\/g, '\u0001')
    .replace(/\\([{}])/g, (_, b: string) => (b === '{' ? '\u0002' : '\u0003'))
    .replace(/\\P/g, '\n')
    .replace(/\\~/g, ' ')
    // zlomek a index: \S1/2; \S+0,1^-0,1;
    .replace(/\\S([^;]*);/g, (_, s: string) => s.replace(/[#^]/, '/'))
    .replace(/\\[ACFHQTWfp][^;\\]*;/g, '')
    .replace(/\\[LlOoKkNX]/g, '')
    .replace(/\^[IJM]/g, ' ')
    .replace(/[{}]/g, '')
    .replaceAll('\u0001', '\\')
    .replaceAll('\u0002', '{')
    .replaceAll('\u0003', '}');
  return special(text).split('\n');
}
