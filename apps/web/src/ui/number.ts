/** Zápis čísel v polích: česká desetinná čárka i tečka, bez ztráty přesnosti modelu (#134). */
export type ParsedNumber = { ok: true; value: number | null } | { ok: false };

/** Text z pole nebo schránky. Mezery mezi tisíci, minus z textového editoru a jednotka nevadí. */
export function parseNumber(text: string, unit?: string): ParsedNumber {
  let s = text.replace(/[\s\u00a0\u202f]/g, '').replace(/[\u2212\u2013]/g, '-');
  const suffix = unit?.replace(/\s/g, '');
  if (suffix && s.toLowerCase().endsWith(suffix.toLowerCase())) s = s.slice(0, -suffix.length);
  if (s === '') return { ok: true, value: null };
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(s)) return { ok: false };
  const value = Number(s.replace(',', '.'));
  return Number.isFinite(value) ? { ok: true, value } : { ok: false };
}

/** Zobrazení v poli: nejvýš 6 desetinných míst, aby nebyly vidět zbytky dvojkového počítání. */
export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  const short = Number(value.toFixed(6));
  return String(short === 0 && value !== 0 ? value : short).replace('.', ',');
}

const UNITS = new Set(
  (
    'mm cm m m² m³ mm² cm² % A kA mA W kW kWp kWh W/m W/m² W/m²K Ω Ω/m V kPa °C ° K kg h s min ' +
    'm/s m³/h l/min dBm lm lm/m Kč TE U px ks'
  ).split(' '),
);
/** Popisek „Výška (mm)“ rozdělí na název a jednotku, která patří za hodnotu. */
export function splitUnit(label: string): { name: string; unit?: string } {
  const m = /^(.+) \(([^()]+)\)$/.exec(label);
  return m && UNITS.has(m[2]!) ? { name: m[1]!, unit: m[2]! } : { name: label };
}

export interface Bounds {
  min?: number | undefined;
  max?: number | undefined;
  /** Hodnota musí být větší než tato. */
  above?: number | undefined;
  /** Hodnota musí být menší než tato. */
  below?: number | undefined;
}
/** Porušená mez jako klíč hlášení `field.*`, jinak null. */
export function outOf(value: number, b: Bounds): { key: keyof Bounds; limit: number } | null {
  if (b.min !== undefined && value < b.min) return { key: 'min', limit: b.min };
  if (b.above !== undefined && value <= b.above) return { key: 'above', limit: b.above };
  if (b.max !== undefined && value > b.max) return { key: 'max', limit: b.max };
  if (b.below !== undefined && value >= b.below) return { key: 'below', limit: b.below };
  return null;
}

/** Text na číslo, NaN pro prázdný nebo neplatný zápis. */
export function toNumber(text: string | null | undefined): number {
  const r = parseNumber(text ?? '');
  return r.ok && r.value !== null ? r.value : NaN;
}
