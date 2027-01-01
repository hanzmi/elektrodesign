import { type OutlineSegment, type WallsFromOutlines, wallsFromOutlines } from '@ed/geometry';
import type { PdfPage, PdfPath, Pt } from '../pdf/types';
import { suggestCrop } from '../propose/walls';
import { type ImportProfile, groupStyles, setStyleClass, styleKey } from './styles';

/**
 * Návrh tříd pro neznámý výkres, aby uživatel nemusel třídit desítky stylů ručně:
 * styl stěn (čáry, ze kterých vznikne nejvíc délky stěn), styl otvorů (nejvíc dveřních
 * oblouků) a tloušťky stěn naměřené ve výkresu. Jen návrh – uživatel ho vidí v náhledu.
 */
export interface StyleSuggestion {
  wallKey: string | null;
  openingKey: string | null;
  /** Tloušťky stěn naměřené ve výkresu (mm, po 5 mm), vzestupně. */
  wallThicknessesMm: number[];
}

/** Kolik stylů s nejdelšími rovnými čarami se zkouší jako stěny. */
const MAX_CANDIDATES = 4;
/** Rozsah tloušťky, kterou ještě považujeme za stěnu (mm). */
const MIN_T = 80;
/** Kandidát na stěny musí dát aspoň tento podíl délky stěn nejlepšího kandidáta. */
const WALL_NETWORK_SHARE = 0.15;
const MAX_T = 600;
/** Poloměr dveřního křídla (mm). */
const MIN_LEAF = 500;
const MAX_LEAF = 1400;

const pathsByKey = (page: PdfPage) => {
  const m = new Map<string, PdfPath[]>();
  for (const p of page.paths) {
    const k = styleKey(p.style);
    m.set(k, [...(m.get(k) ?? []), p]);
  }
  return m;
};

const segmentsMm = (paths: readonly PdfPath[], k: number): OutlineSegment[] =>
  paths.flatMap((p) =>
    p.segments
      .filter((s) => s.kind === 'line')
      .map((s) => ({ a: { x: s.a.x * k, y: s.a.y * k }, b: { x: s.b.x * k, y: s.b.y * k } })),
  );

const distToSegment = (p: Pt, s: OutlineSegment) => {
  const d = { x: s.b.x - s.a.x, y: s.b.y - s.a.y };
  const l2 = d.x * d.x + d.y * d.y || 1;
  const t = Math.max(0, Math.min(1, ((p.x - s.a.x) * d.x + (p.y - s.a.y) * d.y) / l2));
  return Math.hypot(p.x - (s.a.x + d.x * t), p.y - (s.a.y + d.y * t));
};

/**
 * Kolik cest stylu vypadá jako dveřní oblouk: čtvrtkruh (tečny v koncích na sebe kolmé,
 * řídicí body ve vzdálenosti ~0,55 r) o poloměru křídla, jedním koncem u čáry stěny.
 */
function leafArcCount(
  paths: readonly PdfPath[],
  k: number,
  wall: readonly OutlineSegment[],
): number {
  let n = 0;
  for (const p of paths) {
    if (p.segments.length !== 1) continue;
    const s = p.segments[0]!;
    if (s.kind !== 'curve') continue;
    const r = Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y) / Math.SQRT2;
    if (r * k < MIN_LEAF || r * k > MAX_LEAF) continue;
    const t1 = { x: s.c1.x - s.a.x, y: s.c1.y - s.a.y };
    const t2 = { x: s.c2.x - s.b.x, y: s.c2.y - s.b.y };
    const l1 = Math.hypot(t1.x, t1.y);
    const l2 = Math.hypot(t2.x, t2.y);
    const quarter =
      Math.abs(l1 / r - 0.5523) < 0.1 &&
      Math.abs(l2 / r - 0.5523) < 0.1 &&
      Math.abs(t1.x * t2.x + t1.y * t2.y) / (l1 * l2 || 1) < 0.15;
    if (!quarter) continue;
    const ends = [s.a, s.b].map((q) => ({ x: q.x * k, y: q.y * k }));
    if (ends.some((q) => wall.some((w) => distToSegment(q, w) <= 400))) n++;
  }
  return n;
}

/** Nejmenší celková délka stěn jedné tloušťky, aby se tloušťka navrhla (mm). */
const MIN_CLUSTER_MM = 1000;

/** Tloušťky stěn: shluky po 30 mm vážené délkou; drobné shluky (< 2 % délky, < 1 m) se zahodí. */
function thicknessClusters(walls: readonly { t: number; len: number }[]): number[] {
  const sorted = [...walls].sort((a, b) => a.t - b.t);
  const total = sorted.reduce((s, w) => s + w.len, 0);
  const clusters: { ws: { t: number; len: number }[] }[] = [];
  for (const w of sorted) {
    const last = clusters.at(-1);
    if (last && w.t - last.ws[0]!.t <= 30) last.ws.push(w);
    else clusters.push({ ws: [w] });
  }
  return clusters
    .filter((c) => c.ws.reduce((s, w) => s + w.len, 0) >= Math.max(MIN_CLUSTER_MM, 0.02 * total))
    .map((c) => {
      // délkou vážený medián, zaokrouhlený na 5 mm
      const len = c.ws.reduce((s, w) => s + w.len, 0);
      let acc = 0;
      const median = c.ws.find((w) => (acc += w.len) >= len / 2)!.t;
      return Math.round(median / 5) * 5;
    })
    .filter((t, i, all) => all.indexOf(t) === i);
}

/** Tloušťky, které se ve stěnách opakují (mm, po 5 mm), vzestupně. */
export function wallThicknesses(found: WallsFromOutlines): number[] {
  return thicknessClusters(
    found.walls.map((w) => {
      const a = found.nodes[w.start]!;
      const b = found.nodes[w.end]!;
      return { t: w.measuredThicknessMm, len: Math.hypot(b.x - a.x, b.y - a.y) };
    }),
  );
}

export function suggestStyles(page: PdfPage, opts: { mmPerPt: number }): StyleSuggestion {
  const k = opts.mmPerPt;
  const byKey = pathsByKey(page);
  const groups = groupStyles(page).filter((g) => g.style.stroke);

  // levný předvýběr: plné čáry s největší délkou dlouhých rovných úseků
  const longLength = (key: string) =>
    segmentsMm(byKey.get(key) ?? [], k)
      .map((q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y))
      .filter((len) => len >= 1000)
      .reduce((sum, len) => sum + len, 0);
  const candidates = groups
    .filter((x) => x.count >= 2 && x.style.dash.length === 0)
    .map((x) => ({ g: x, len: longLength(x.key) }))
    .filter((x) => x.len > 0)
    .sort((a, b) => b.len - a.len)
    .slice(0, MAX_CANDIDATES)
    .map(({ g }) => {
      const proposal = wallsFromOutlines(segmentsMm(byKey.get(g.key) ?? [], k), {
        thicknessesMm: [],
        minThicknessMm: MIN_T,
        maxThicknessMm: MAX_T,
      });
      const walls = proposal.walls.map((w) => {
        const a = proposal.nodes[w.start]!;
        const b = proposal.nodes[w.end]!;
        return { t: w.measuredThicknessMm, len: Math.hypot(b.x - a.x, b.y - a.y), a, b };
      });
      // stěny jsou dlouhé; šrafy a drobnosti dávají krátké kousky
      const len = walls.filter((w) => w.len >= 1000).reduce((sum, w) => sum + w.len, 0);
      return { g, walls, len };
    });
  // řezané stěny se kreslí nejtlustší čarou: z kandidátů se souvislou sítí stěn vyhraje
  // nejtlustší pero (tenčí pera kreslí i rámy, obrysy a kóty, které také tvoří dvojice čar)
  const maxLen = Math.max(0, ...candidates.map((c) => c.len));
  const wall = candidates
    .filter((c) => c.len > 0 && c.len >= WALL_NETWORK_SHARE * maxLen)
    .sort((a, b) => b.g.style.widthPt - a.g.style.widthPt || b.len - a.len)[0];
  const wallKey = wall?.g.key ?? null;

  const wallSegs = wallKey ? segmentsMm(byKey.get(wallKey) ?? [], k) : [];
  let openingKey: string | null = null;
  let bestArcs = 0;
  for (const g of groups) {
    if (g.key === wallKey) continue;
    const n = leafArcCount(byKey.get(g.key) ?? [], k, wallSegs);
    if (n > bestArcs) {
      bestArcs = n;
      openingKey = g.key;
    }
  }

  // tloušťky jen z půdorysu (výřez), ne z rámečků razítka a tabulek
  const crop = wallKey
    ? suggestCrop(page, {
        id: '',
        name: '',
        styleRules: [{ key: wallKey, class: 'wall' }],
        wallThicknessesMm: [],
      })
    : null;
  const inCrop = (q: Pt) =>
    !crop || (q.x >= crop.x0 * k && q.x <= crop.x1 * k && q.y >= crop.y0 * k && q.y <= crop.y1 * k);
  const measured = (wall?.walls ?? []).filter((w) => inCrop(w.a) && inCrop(w.b));
  return { wallKey, openingKey, wallThicknessesMm: thicknessClusters(measured) };
}

/** Profil z návrhu: stěny a otvory podle návrhu, ostatní styly nepřiřazené. */
export function profileFromSuggestion(base: ImportProfile, s: StyleSuggestion): ImportProfile {
  let p: ImportProfile = { ...base, wallThicknessesMm: s.wallThicknessesMm };
  if (s.wallKey) p = setStyleClass(p, s.wallKey, 'wall');
  if (s.openingKey) p = setStyleClass(p, s.openingKey, 'opening');
  return p;
}
