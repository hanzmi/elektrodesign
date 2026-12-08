import { type ImportProfile, classifyPage } from '../profile/styles';
import { scaleDenominator } from './calibrate';
import { STANDARD_SCALES } from './scale';
import type { PdfPage, PdfText, Pt } from './types';
import type { CropPt } from '../propose/walls';

/**
 * Ověření měřítka kótami (M1c §4.5): text kóty (mm) se spáruje s úsekem kótovací čáry mezi
 * dvěma tečkami, pod kterým leží. Medián poměru „text / naměřená délka“ ukáže, zda kóty sedí
 * na zvolené měřítko. Jen návrh – uživatel ho použije tlačítkem (Q5).
 */
export interface ScaleCheck {
  /** Kolik kót se spárovalo s kótovací čarou. */
  matched: number;
  /** Medián poměru text / naměřená délka; null = málo kót nebo nejednotné. */
  ratio: number | null;
  /** Měřítko 1 : n podle kót, když se od zvoleného liší o víc než 1 %; jinak null. */
  suggestedDenominator: number | null;
}

const MIN_MATCHES = 3;
/** Odchylka, od které se měřítko navrhne změnit. */
const TOLERANCE = 0.01;
/** Kóty, které sedí na medián do této odchylky, se počítají jako jednotné. */
const CONSISTENT = 0.02;
/** Tečka kóty: krátká šikmá čárka (pt). */
const TICK_MIN = 2;
const TICK_MAX = 12;
const ON_LINE_PT = 0.8;

interface Seg {
  a: Pt;
  b: Pt;
}
const len = (s: Seg) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
const dir = (s: Seg) => {
  const l = len(s) || 1;
  return { x: (s.b.x - s.a.x) / l, y: (s.b.y - s.a.y) / l };
};
const dot = (p: Pt, q: Pt) => p.x * q.x + p.y * q.y;
const cross = (p: Pt, q: Pt) => p.x * q.y - p.y * q.x;
const sub = (p: Pt, q: Pt) => ({ x: p.x - q.x, y: p.y - q.y });

/** Úsek kótovací čáry mezi dvěma sousedními tečkami. */
interface Interval {
  a: Pt;
  u: Pt;
  from: number;
  to: number;
}

function intervals(segments: readonly Seg[]): Interval[] {
  const ticks = segments
    .filter((s) => {
      const l = len(s);
      if (l < TICK_MIN || l > TICK_MAX) return false;
      const d = dir(s);
      // 45° ± 10°
      return Math.abs(Math.abs(d.x) - Math.abs(d.y)) < 0.25;
    })
    .map((s) => ({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }));
  const lines = segments.filter((s) => len(s) > TICK_MAX);

  // souosé úseky čáry = jedna kótovací řada
  const rows: { a: Pt; u: Pt; segs: Seg[] }[] = [];
  for (const s of lines) {
    const u = dir(s);
    const row = rows.find(
      (r) => Math.abs(cross(r.u, u)) < 0.02 && Math.abs(cross(r.u, sub(s.a, r.a))) < ON_LINE_PT,
    );
    if (row) row.segs.push(s);
    else rows.push({ a: s.a, u, segs: [s] });
  }
  const out: Interval[] = [];
  for (const r of rows) {
    const extent = r.segs.flatMap((s) => [dot(sub(s.a, r.a), r.u), dot(sub(s.b, r.a), r.u)]);
    const lo = Math.min(...extent) - 1;
    const hi = Math.max(...extent) + 1;
    const at = ticks
      .filter((t) => Math.abs(cross(r.u, sub(t, r.a))) < ON_LINE_PT)
      .map((t) => dot(sub(t, r.a), r.u))
      .filter((s) => s >= lo && s <= hi)
      .sort((p, q) => p - q)
      .filter((s, i, all) => i === 0 || s - all[i - 1]! > 0.5);
    for (let i = 0; i + 1 < at.length; i++)
      out.push({ a: r.a, u: r.u, from: at[i]!, to: at[i + 1]! });
  }
  return out;
}

/** Přibližný střed textu a jeho směr (y dolů, úhel proti směru hodin). */
function textFrame(t: PdfText) {
  const rad = (t.angleDeg * Math.PI) / 180;
  const u = { x: Math.cos(rad), y: -Math.sin(rad) };
  const up = { x: -Math.sin(rad), y: -Math.cos(rad) };
  const half = 0.3 * t.sizePt * t.str.trim().length;
  const rise = 0.35 * t.sizePt;
  return { c: { x: t.at.x + u.x * half + up.x * rise, y: t.at.y + u.y * half + up.y * rise }, u };
}

export function checkScaleByDimensions(
  page: PdfPage,
  profile: ImportProfile,
  opts: { mmPerPt: number; crop?: CropPt },
): ScaleCheck {
  const crop = opts.crop;
  const inCrop = (p: Pt) =>
    !crop || (p.x >= crop.x0 && p.x <= crop.x1 && p.y >= crop.y0 && p.y <= crop.y1);
  const segments = classifyPage(page, profile)
    .byClass.dimension.flatMap((p) => p.segments)
    .filter((s) => s.kind === 'line' && inCrop(s.a) && inCrop(s.b));
  const ivs = intervals(segments);

  const ratios: number[] = [];
  for (const t of page.texts) {
    const str = t.str.trim();
    if (!/^\d{2,6}$/.test(str) || !inCrop(t.at)) continue;
    const { c, u } = textFrame(t);
    let best: { d: number; iv: Interval } | null = null;
    for (const iv of ivs) {
      if (Math.abs(cross(iv.u, u)) > 0.09) continue;
      const along = dot(sub(c, iv.a), iv.u);
      if (along <= iv.from || along >= iv.to) continue;
      const d = Math.abs(cross(iv.u, sub(c, iv.a)));
      if (d > 2.5 * t.sizePt) continue;
      if (!best || d < best.d) best = { d, iv };
    }
    if (!best) continue;
    const measuredMm = (best.iv.to - best.iv.from) * opts.mmPerPt;
    ratios.push(Number(str) / measuredMm);
  }

  const none = { matched: ratios.length, ratio: null, suggestedDenominator: null };
  if (ratios.length < MIN_MATCHES) return none;
  const sorted = [...ratios].sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1]!;
  const consistent = ratios.filter((r) => Math.abs(r / median - 1) <= CONSISTENT).length;
  if (consistent < MIN_MATCHES || consistent < ratios.length / 2) return none;
  if (Math.abs(median - 1) <= TOLERANCE) {
    return { matched: ratios.length, ratio: median, suggestedDenominator: null };
  }
  const n = scaleDenominator(opts.mmPerPt) * median;
  const standard = STANDARD_SCALES.find((s) => Math.abs(n / s - 1) <= CONSISTENT);
  return {
    matched: ratios.length,
    ratio: median,
    suggestedDenominator: standard ?? Math.round(n * 10) / 10,
  };
}
