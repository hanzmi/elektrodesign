import { type SjtskPoint, geoToSjtsk, inSjtsk } from './krovak';

/** Vložené souřadnice lomových bodů: jeden bod na řádek, S-JTSK nebo WGS 84. */
export interface SurveyText {
  points: SjtskPoint[];
  systems: ('sjtsk' | 'wgs')[];
  /** Čísla řádků, kterým se nepodařilo porozumět. */
  bad: number[];
}
const grid = (a: number, b: number): SjtskPoint | null => {
  const [y, x] = [Math.min(Math.abs(a), Math.abs(b)), Math.max(Math.abs(a), Math.abs(b))];
  return inSjtsk({ y, x }) ? { y, x } : null;
};
const geo = (a: number, b: number): SjtskPoint | null => {
  const [lon, lat] = [Math.min(a, b), Math.max(a, b)];
  return lat > 48.5 && lat < 51.1 && lon > 12 && lon < 18.95 ? geoToSjtsk({ lat, lon }) : null;
};
/** Stupně s minutami a vteřinami: 50°5'7.2"N. */
const DMS =
  /(\d{2})\s*°\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*['′’]\s*)?(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:["″”]|'')\s*)?/g;
/** Tisíce oddělené mezerou: 743 120,50 a 1 043 210,33. */
const SPACED = [
  /(?<![\d.,])-?([4-9]\d\d) (\d{3}(?:[.,]\d+)?)(?![\d ]*°)\D+?(9\d\d|1 [0-2]\d\d) (\d{3}(?:[.,]\d+)?)(?!\d)/,
  /(?<![\d.,])-?(9\d\d|1 [0-2]\d\d) (\d{3}(?:[.,]\d+)?)\D+?([4-9]\d\d) (\d{3}(?:[.,]\d+)?)(?!\d)/,
];
const num = (s: string) => Number(s.replace(/ /g, '').replace(',', '.'));

function readLine(raw: string): { point: SjtskPoint; system: 'sjtsk' | 'wgs' } | null {
  const line = raw.replace(/[\u00a0\u2009\u202f\t]/g, ' ').replace(/[−–]/g, '-');
  const degrees = [...line.matchAll(DMS)].map(
    (m) => num(m[1]!) + num(m[2] ?? '0') / 60 + num(m[3] ?? '0') / 3600,
  );
  if (degrees.length === 2) {
    const point = geo(degrees[0]!, degrees[1]!);
    return point && { point, system: 'wgs' };
  }
  // čárka je desetinná, pokud řádek nepoužívá tečky; pak odděluje
  const text = /\d\.\d/.test(line) ? line.replace(/,/g, ' ') : line.replace(/,(?!\d)/g, ' ');
  const found = (text.match(/-?\d+(?:[.,]\d+)?/g) ?? []).map((s) => ({
    v: num(s),
    whole: !/[.,]/.test(s),
  }));
  // číslo bodu stojí vpředu, proto se dvojice hledá od konce
  for (let i = found.length - 2; i >= 0; i--) {
    const [a, b] = [found[i]!, found[i + 1]!];
    const g = grid(a.v, b.v);
    if (g) return { point: g, system: 'sjtsk' };
    const w = a.whole || b.whole ? null : geo(a.v, b.v);
    if (w) return { point: w, system: 'wgs' };
  }
  for (const r of SPACED) {
    const m = r.exec(text);
    const g = m && grid(num(m[1]! + m[2]!), num(m[3]! + m[4]!));
    if (g) return { point: g, system: 'sjtsk' };
  }
  return null;
}

export function parseSurvey(text: string): SurveyText {
  const points: SjtskPoint[] = [];
  const systems = new Set<'sjtsk' | 'wgs'>();
  const bad: number[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    // prázdný řádek a záhlaví tabulky bez čísel nevadí
    if (!/\d/.test(line)) return;
    const hit = readLine(line);
    if (!hit) return void bad.push(i + 1);
    systems.add(hit.system);
    points.push(hit.point);
  });
  const same = (a: SjtskPoint, b: SjtskPoint) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01;
  const ring = points.filter((p, i) => i === 0 || !same(p, points[i - 1]!));
  // uzavřený obvod opakuje první bod
  if (ring.length > 1 && same(ring[0]!, ring.at(-1)!)) ring.pop();
  return { points: ring, systems: [...systems], bad };
}
/** Body zpět do textu, který jde upravit a vložit znovu. */
export const surveyText = (points: readonly SjtskPoint[]) =>
  points.map((p, i) => `${i + 1} ${p.y.toFixed(2)} ${p.x.toFixed(2)}`).join('\n');
