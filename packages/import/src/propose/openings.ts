import type { WallsFromOutlines } from '@ed/geometry';
import type { OpeningKind } from '@ed/core';
import type { PdfPage, PdfSegment, PdfText, Pt } from '../pdf/types';
import { classifyPage, type ImportProfile } from '../profile/styles';
import type { ProposeWallsOptions } from './walls';

/**
 * Otvory z mezer v lících stěn (docs/plan/M1b.md §4.5): druh podle kódu z výpisu prvků
 * (d = dveře, o = okno, v = vrata) a dveřního oblouku, závěs a strana otevírání z oblouku,
 * kód a kód žaluzie z nejbližší bubliny. Vše v mm listu.
 */

/** Dveřní oblouk (kubická Bézierova křivka) v mm. */
export interface ArcMm {
  a: Pt;
  c1: Pt;
  c2: Pt;
  b: Pt;
}

/** Úsečka ve stylu otvorů (mm) – křídlo posuvných dveří v pouzdře. */
export interface LineMm {
  a: Pt;
  b: Pt;
}

/** Text kódu prvku (d.02, o.03, v.01, r.02); `at` = střed textu v mm. */
export interface CodeMark {
  str: string;
  at: Pt;
}

export interface OpeningProposal {
  wall: number;
  kind: OpeningKind;
  /** Střed otvoru od počátečního uzlu stěny po ose. */
  offsetMm: number;
  widthMm: number;
  swing: { hinge: 'start' | 'end'; side: 'left' | 'right' } | null;
  code: string | null;
  blindCode: string | null;
  confidence: number;
}

export type OpeningWarning =
  | { kind: 'gapWithoutCode'; wall: number; offsetMm: number }
  | { kind: 'codeCount'; code: string; expected: number; found: number }
  /** Dveře bez oblouku i pouzdra: strana otevírání se nevymýšlí, doplní ji uživatel. */
  | { kind: 'doorWithoutSwing'; code: string | null; wall: number; offsetMm: number };

export interface OpeningsResult {
  openings: OpeningProposal[];
  warnings: OpeningWarning[];
}

const CODE_RE = /^([dovr])\.(\d{2})$/;
/** Nejdál od mezery, kde se ještě hledá bublina s kódem (mm); u širších otvorů až jejich šířka. */
const CODE_REACH_MM = 3000;
/** Užší mezera není otvor (šachta, konec příčky, výklenek). */
export const MIN_OPENING_WIDTH_MM = 400;
/** Přesah oblouku mimo mezeru (mm). */
const ARC_SLACK_MM = 200;

interface GapGeom {
  wall: number;
  from: number;
  to: number;
  s: Pt;
  u: Pt;
  t: number;
}

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
/** Kolmice vlevo v matematickém smyslu (−u.y, u.x); „left“ otvoru je opačná strana. */
const offsetOf = (p: Pt, g: GapGeom) => dot(sub(p, g.s), { x: -g.u.y, y: g.u.x });
const alongOf = (p: Pt, g: GapGeom) => dot(sub(p, g.s), g.u);

function distanceToGap(p: Pt, g: GapGeom): number {
  const along = Math.min(g.to, Math.max(g.from, alongOf(p, g)));
  const q = { x: g.s.x + g.u.x * along, y: g.s.y + g.u.y * along };
  return Math.hypot(p.x - q.x, p.y - q.y);
}

/** Oblouky patřící k mezeře: oba konce u mezery a poloměr odpovídá šířce křídla. */
function arcsOfGap(arcs: readonly ArcMm[], g: GapGeom): ArcMm[] {
  const w = g.to - g.from;
  return arcs.filter((arc) => {
    const ends = [arc.a, arc.b];
    const near = ends.every((p) => {
      const along = alongOf(p, g);
      return (
        along >= g.from - ARC_SLACK_MM &&
        along <= g.to + ARC_SLACK_MM &&
        Math.abs(offsetOf(p, g)) <= g.t / 2 + w + ARC_SLACK_MM
      );
    });
    const radius = Math.hypot(arc.a.x - arc.b.x, arc.a.y - arc.b.y) / Math.SQRT2;
    return near && radius >= 0.3 * w && radius <= 1.3 * w;
  });
}

/** Závěs u konce mezery pod otevřeným křídlem; strana podle toho, kam křídlo míří. */
function swingOf(arc: ArcMm, g: GapGeom): OpeningProposal['swing'] {
  const [tip] = [arc.a, arc.b].sort((p, q) => Math.abs(offsetOf(q, g)) - Math.abs(offsetOf(p, g)));
  const along = alongOf(tip!, g);
  const hinge = Math.abs(along - g.from) <= Math.abs(along - g.to) ? 'start' : 'end';
  return { hinge, side: offsetOf(tip!, g) > 0 ? 'right' : 'left' };
}

/**
 * Rozsah křídel podél stěny: od závěsu (průmět špičky otevřeného křídla na osu) po zavřený
 * konec oblouku. Stavební otvor bývá o zárubeň širší než dveře (900 vs. 800 mm), proto se
 * šířka a poloha dveří berou z křídel. Mimo mezeru (chybný oblouk) vrátí null.
 */
function leafSpan(arcs: readonly ArcMm[], g: GapGeom): { from: number; to: number } | null {
  let from = Infinity;
  let to = -Infinity;
  for (const arc of arcs) {
    for (const p of [arc.a, arc.b]) {
      const along = alongOf(p, g);
      from = Math.min(from, along);
      to = Math.max(to, along);
    }
  }
  if (from < g.from - ARC_SLACK_MM / 2 || to > g.to + ARC_SLACK_MM / 2 || to - from < 300) {
    return null;
  }
  return { from, to };
}

/**
 * Pouzdro posuvných dveří: čáry rovnoběžné se stěnou uvnitř zdiva (ne líce), které
 * překrývají otvor a vybíhají za jeho jeden okraj aspoň o třetinu šířky. Vrací stranu pouzdra.
 */
function pocketSide(lines: readonly LineMm[], g: GapGeom): 'start' | 'end' | null {
  const w = g.to - g.from;
  let lo = Infinity;
  let hi = -Infinity;
  for (const l of lines) {
    const d = sub(l.b, l.a);
    const len = Math.hypot(d.x, d.y);
    if (len < 100) continue;
    // rovnoběžná se stěnou (do ~3°)
    if (Math.abs(dot(d, { x: -g.u.y, y: g.u.x })) / len > 0.05) continue;
    const off = offsetOf(l.a, g);
    if (Math.abs(off) > g.t / 2 - 10) continue;
    const a = alongOf(l.a, g);
    const b = alongOf(l.b, g);
    const from = Math.min(a, b);
    const to = Math.max(a, b);
    if (to < g.from || from > g.to) continue;
    lo = Math.min(lo, from);
    hi = Math.max(hi, to);
  }
  const before = g.from - lo >= w / 3;
  const after = hi - g.to >= w / 3;
  if (before === after) return null;
  return before ? 'start' : 'end';
}

/**
 * Okno bez kódu: aspoň jedna čára rámu nebo skla uvnitř zdiva vede podél většiny mezery. Čáry
 * v líci nestačí, tak se kreslí i překlad nad průchodem.
 */
function hasGlazing(lines: readonly LineMm[], g: GapGeom): boolean {
  const w = g.to - g.from;
  return lines.some((l) => {
    if (Math.abs(offsetOf(l.a, g)) > g.t / 2 - 10 || Math.abs(offsetOf(l.b, g)) > g.t / 2 - 10)
      return false;
    const [from, to] = [alongOf(l.a, g), alongOf(l.b, g)].sort((a, b) => a - b) as [number, number];
    return (
      from >= g.from - ARC_SLACK_MM &&
      to <= g.to + ARC_SLACK_MM &&
      Math.min(to, g.to) - Math.max(from, g.from) >= 0.8 * w
    );
  });
}

/** Přiřazení kódů mezerám: globálně nejbližší dvojice, každá mezera a každý text nejvýš jednou. */
function assignCodes(gaps: readonly GapGeom[], marks: readonly CodeMark[]): Map<number, string> {
  const pairs: { gi: number; mi: number; d: number }[] = [];
  gaps.forEach((g, gi) =>
    marks.forEach((m, mi) => {
      const d = distanceToGap(m.at, g);
      if (d <= Math.max(CODE_REACH_MM, g.to - g.from)) pairs.push({ gi, mi, d });
    }),
  );
  pairs.sort((p, q) => p.d - q.d);
  const out = new Map<number, string>();
  const usedMarks = new Set<number>();
  for (const p of pairs) {
    if (out.has(p.gi) || usedMarks.has(p.mi)) continue;
    out.set(p.gi, marks[p.mi]!.str);
    usedMarks.add(p.mi);
  }
  return out;
}

export function proposeOpenings(input: {
  walls: WallsFromOutlines;
  arcs: readonly ArcMm[];
  codes: readonly CodeMark[];
  /** Úsečky ve stylu otvorů (pro posuvné dveře do pouzdra). */
  leafLines?: readonly LineMm[];
  /** Mezera bez kódu s čarami skla je okno (DXF, kde vrstvu otvorů známe z názvu). */
  windowsByLines?: boolean;
}): OpeningsResult {
  const { nodes, walls } = input.walls;
  const gaps: GapGeom[] = input.walls.gaps
    .filter((gap) => gap.toMm - gap.fromMm >= MIN_OPENING_WIDTH_MM)
    .map((gap) => {
      const w = walls[gap.wall]!;
      const s = nodes[w.start]!;
      const e = nodes[w.end]!;
      const len = Math.hypot(e.x - s.x, e.y - s.y) || 1;
      return {
        wall: gap.wall,
        from: gap.fromMm,
        to: gap.toMm,
        s,
        u: { x: (e.x - s.x) / len, y: (e.y - s.y) / len },
        t: w.thicknessMm,
      };
    });

  const codes = input.codes
    .map((c) => ({ ...c, str: c.str.trim() }))
    .filter((c) => CODE_RE.test(c.str));
  const openingCodes = assignCodes(
    gaps,
    codes.filter((c) => !c.str.startsWith('r')),
  );
  const blindCodes = assignCodes(
    gaps,
    codes.filter((c) => c.str.startsWith('r')),
  );

  const openings: OpeningProposal[] = [];
  const warnings: OpeningWarning[] = [];
  gaps.forEach((g, gi) => {
    const code = openingCodes.get(gi) ?? null;
    const arcs = arcsOfGap(input.arcs, g);
    const prefix = code?.[0] ?? null;
    let kind: OpeningKind;
    let confidence: number;
    const pocket = arcs.length === 0 ? pocketSide(input.leafLines ?? [], g) : null;
    if (prefix === 'd') {
      kind = arcs.length >= 2 ? 'frenchDoor' : pocket ? 'pocketDoor' : 'door';
      confidence = arcs.length || pocket ? 0.9 : 0.6;
    } else if (prefix === 'o') {
      kind = 'window';
      confidence = arcs.length ? 0.7 : 0.9;
    } else if (prefix === 'v') {
      kind = 'gate';
      confidence = 0.9;
    } else if (arcs.length) {
      kind = arcs.length >= 2 ? 'frenchDoor' : 'door';
      confidence = 0.5;
    } else if (input.windowsByLines && hasGlazing(input.leafLines ?? [], g)) {
      kind = 'window';
      confidence = 0.5;
    } else {
      kind = 'passage';
      confidence = 0.3;
    }
    const isDoor = kind === 'door' || kind === 'frenchDoor';
    const span = (isDoor && arcs.length && leafSpan(arcs, g)) || g;
    const offsetMm = Math.round(((span.from + span.to) / 2) * 10) / 10;
    openings.push({
      wall: g.wall,
      kind,
      offsetMm,
      widthMm: Math.round(span.to - span.from),
      swing:
        kind === 'pocketDoor' && pocket
          ? { hinge: pocket, side: 'left' }
          : isDoor && arcs[0]
            ? swingOf(arcs[0], g)
            : null,
      code,
      blindCode: blindCodes.get(gi) ?? null,
      confidence,
    });
    // DXF kódy prvků mívat nemusí; bez jediného kódu by se hlásil každý otvor
    if (!code && (codes.length > 0 || !input.windowsByLines))
      warnings.push({ kind: 'gapWithoutCode', wall: g.wall, offsetMm });
    if (kind === 'door' && arcs.length === 0) {
      warnings.push({ kind: 'doorWithoutSwing', code, wall: g.wall, offsetMm });
    }
  });

  // výskyt kódu v textu = počet otvorů + 1 řádek ve výpisu prvků (FINDINGS §1)
  const occurrences = new Map<string, number>();
  for (const c of codes) occurrences.set(c.str, (occurrences.get(c.str) ?? 0) + 1);
  const found = new Map<string, number>();
  for (const o of openings) {
    for (const c of [o.code, o.blindCode]) if (c) found.set(c, (found.get(c) ?? 0) + 1);
  }
  for (const [code, n] of [...occurrences].sort(([a], [b]) => a.localeCompare(b))) {
    const expected = Math.max(0, n - 1);
    const f = found.get(code) ?? 0;
    if (expected !== f) warnings.push({ kind: 'codeCount', code, expected, found: f });
  }
  return { openings, warnings };
}

/** Střed textu odhadnutý z účaří, velikosti a natočení (šířka znaku ≈ 0,6 výšky). */
export function textCenterPt(t: PdfText): Pt {
  const rad = (t.angleDeg * Math.PI) / 180;
  const dir = { x: Math.cos(rad), y: -Math.sin(rad) };
  const up = { x: -Math.sin(rad), y: -Math.cos(rad) };
  const half = 0.3 * t.sizePt * t.str.length;
  const rise = 0.35 * t.sizePt;
  return { x: t.at.x + dir.x * half + up.x * rise, y: t.at.y + dir.y * half + up.y * rise };
}

/** Otvory ze stránky: oblouky ze stylu „otvor“ ve výřezu, kódy ze všech textů listu. */
export function proposeOpeningsFromPage(
  page: PdfPage,
  profile: ImportProfile,
  opts: ProposeWallsOptions,
  walls: WallsFromOutlines,
): OpeningsResult {
  const k = opts.mmPerPt;
  const mm = (p: Pt): Pt => ({ x: p.x * k, y: p.y * k });
  const inside = (p: Pt) =>
    !opts.crop ||
    (p.x >= opts.crop.x0 && p.x <= opts.crop.x1 && p.y >= opts.crop.y0 && p.y <= opts.crop.y1);
  const arcs: ArcMm[] = classifyPage(page, profile)
    .byClass.opening.filter((p) => p.segments.length === 1)
    .flatMap((p) => p.segments)
    .filter((s) => s.kind === 'curve' && inside(s.a) && inside(s.b))
    .map((s) => {
      const c = s as Extract<PdfSegment, { kind: 'curve' }>;
      return { a: mm(c.a), c1: mm(c.c1), c2: mm(c.c2), b: mm(c.b) };
    });
  const leafLines: LineMm[] = classifyPage(page, profile)
    .byClass.opening.flatMap((p) => p.segments)
    .filter((s) => s.kind === 'line' && inside(s.a) && inside(s.b))
    .map((s) => ({ a: mm(s.a), b: mm(s.b) }));
  const codes: CodeMark[] = page.texts
    .filter((t) => CODE_RE.test(t.str.trim()))
    .map((t) => ({ str: t.str.trim(), at: mm(textCenterPt(t)) }));
  return proposeOpenings({
    walls,
    arcs,
    codes,
    leafLines,
    windowsByLines: page.generator === 'DXF',
  });
}
