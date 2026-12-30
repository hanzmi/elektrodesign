import { searchText, textMatcher } from '@ed/catalog';
import type { BomLine } from './project-bom';

/**
 * Ceník ze souboru: rozpoznání sloupců, čtení cen a přiřazení k položkám výkazu. Nic neukládá,
 * co se použije, rozhoduje uživatel.
 */

type Cell = string | number | null | undefined;
export const PRICE_COLUMNS = ['key', 'code', 'name', 'unit', 'price'] as const;
export type PriceColumn = (typeof PRICE_COLUMNS)[number];
/** Pořadí sloupce v souboru, null = v souboru není. */
export type PriceColumns = Record<PriceColumn, number | null>;

const HEADERS: Record<PriceColumn, readonly RegExp[]> = {
  key: [/^klic\b/],
  code: [
    /^(objednaci|obj\.?|katalogov\w+) ?(kod|cislo|c\.)/,
    /^(kod|cislo) (zbozi|vyrobku|polozky|produktu)/,
    /^(kod|sku|ean|artikl|code)$/,
  ],
  name: [/^(nazev|polozka|popis|zbozi|material|produkt|text|name)\b/],
  unit: [/^(mj|m\.j\.|jednotka|merna jednotka|jedn\.?|unit)$/],
  price: [
    /^cena za (jednotku|mj|kus)/,
    /^(jednotkova|jedn\.) cena/,
    /^(cena|price|kc\/mj|kc za jednotku)/,
  ],
};
const text = (c: Cell) => (c == null ? '' : String(c).trim());

/** Najde řádek s hlavičkou a sloupce; `header` je -1, když soubor hlavičku nemá. */
export function guessPriceColumns(rows: readonly (readonly Cell[])[]): {
  header: number;
  columns: PriceColumns;
} {
  const none: PriceColumns = { key: null, code: null, name: null, unit: null, price: null };
  let best = { header: -1, columns: none, score: 0 };
  rows.slice(0, 40).forEach((row, header) => {
    const heads = row.map((c) => (typeof c === 'string' ? searchText(c.trim()) : ''));
    const columns = { ...none };
    for (const column of PRICE_COLUMNS)
      for (const pattern of HEADERS[column]) {
        const at = heads.findIndex(
          (h, i) => pattern.test(h) && !Object.values(columns).includes(i),
        );
        if (at < 0) continue;
        columns[column] = at;
        break;
      }
    const score = Object.values(columns).filter((v) => v !== null).length;
    if (columns.price !== null && score > 1 && score > best.score)
      best = { header, columns, score };
  });
  return { header: best.header, columns: best.columns };
}

/** Číslo zapsané česky i anglicky; null = není to částka v korunách. */
export function parsePrice(cell: Cell): number | null {
  if (typeof cell === 'number') return cell >= 0 ? cell : null;
  let s = text(cell)
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/(kč|czk|,-|,--)$/i, '');
  // poslední oddělovač je desetinný, předchozí jiný odděluje tisíce
  const comma = s.lastIndexOf(','),
    dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0)
    s = comma > dot ? s.replaceAll('.', '').replace(',', '.') : s.replaceAll(',', '');
  else if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replaceAll('.', '');
  // „1.250“ může být tisíc i jedna koruna, omyl by byl tisícinásobný
  else if (/^[1-9]\d{0,2}\.\d{3}$/.test(s)) return null;
  else s = s.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

const UNITS: Record<string, string> = {
  ks: 'ks',
  kus: 'ks',
  kusy: 'ks',
  kusu: 'ks',
  pc: 'ks',
  pcs: 'ks',
  m: 'm',
  bm: 'm',
  mb: 'm',
  metr: 'm',
  metru: 'm',
  m2: 'm²',
  'm²': 'm²',
  m3: 'm³',
  'm³': 'm³',
  kg: 'kg',
};
/** Jednotka z ceníku i s množstvím: „100 m“ = cena za sto metrů. */
export function parsePriceUnit(cell: Cell): { unit: string; per: number } | null {
  const m = /^(\d+(?:[.,]\d+)?)?\s*([^\d\s.]+[23]?)\.?$/.exec(text(cell).toLowerCase());
  if (!m) return null;
  const unit = UNITS[m[2]!.normalize('NFD').replace(/\p{M}/gu, '')];
  const per = m[1] ? Number(m[1].replace(',', '.')) : 1;
  return unit && per > 0 ? { unit, per } : null;
}

export interface PriceRow {
  /** Řádek souboru, od 1. */
  line: number;
  key: string;
  code: string;
  name: string;
  /** Jednotka přesně podle souboru. */
  unit: string;
  /** Cena za jednu jednotku; u „100 m“ už přepočtená. */
  price: number;
}
/** Řádky s cenou. `skipped` = řádky s popisem, u kterých cena nejde přečíst. */
export function readPriceRows(
  rows: readonly (readonly Cell[])[],
  header: number,
  columns: PriceColumns,
): { rows: PriceRow[]; skipped: number } {
  const out: PriceRow[] = [];
  let skipped = 0;
  rows.forEach((row, i) => {
    if (i <= header) return;
    const get = (c: PriceColumn) => (columns[c] === null ? '' : text(row[columns[c]]));
    const [key, code, name, unit] = [get('key'), get('code'), get('name'), get('unit')];
    if (!key && !code && !name) return;
    const price = columns.price === null ? null : parsePrice(row[columns.price]);
    if (price === null) {
      skipped += 1;
      return;
    }
    const per = parsePriceUnit(unit)?.per ?? 1;
    out.push({ line: i + 1, key, code, name, unit, price: price / per });
  });
  return { rows: out, skipped };
}

/** Položka výkazu, pro kterou se hledá cena. */
export interface PriceTarget {
  key: string;
  /** Název položky, případně i jeho kratší podoby. */
  names: readonly string[];
  /** Objednací kódy výrobku. */
  codes: readonly string[];
  unit: string;
}
/** `name` je název řádku z rozhraní; kódy a kratší názvy se berou z výrobku. */
export function priceTarget({ key, unit, spec }: BomLine, name: string): PriceTarget {
  const [short, ...codes] =
    spec.group === 'device'
      ? [spec.item?.name, spec.item?.orderCode, spec.code]
      : spec.group === 'panel'
        ? [spec.modelName, spec.orderCode, spec.modelCode]
        : spec.group === 'accessory'
          ? [spec.name, spec.orderCode, spec.code]
          : spec.group === 'cable'
            ? [spec.cableType]
            : spec.group === 'rack'
              ? [null, spec.modelCode]
              : [null];
  return {
    key,
    unit,
    names: [...new Set([name, ...(short ? [short] : [])])],
    codes: codes.flatMap((c) => c || []),
  };
}
export interface PriceMatch {
  key: string;
  /** Pořadí v řádcích ceníku; null = nenalezeno. */
  row: number | null;
  /** Podle čeho; `similar` je jen návrh podle podobného názvu. */
  by: 'key' | 'code' | 'name' | 'similar' | null;
}
const codeOf = (s: string) => searchText(s).replace(/[^a-z0-9]/g, '');
const wordsOf = (s: string) =>
  searchText(s)
    .replace(/×/g, 'x')
    // „3 x 1,5 mm2“, „3Jx1,5“ i „3x1,5“ je stejný kabel
    .replace(/(\d)\s*x\s*(?=\d)/g, '$1x')
    .replace(/(\d)\s*([jo])\s*x\s*(?=\d)/g, '$1x')
    .replace(/(\d)\s*mm[2²]/g, '$1')
    .replace(/(\d)[.,](\d)/g, '$1_$2')
    .split(/[^a-z0-9_]+/)
    .filter(Boolean);
/** Průřez, proud nebo rozměr: ve kterém se položky liší, ta to není. */
const sizes = (words: readonly string[]) => words.filter((w) => /\d/.test(w));

/** Přiřadí ceny: klíč výkazu, objednací kód, shodný název, jinak nejpodobnější název jako návrh. */
export function matchPrices(
  targets: readonly PriceTarget[],
  rows: readonly PriceRow[],
): PriceMatch[] {
  const first = <T>(list: readonly T[], keyOf: (x: T) => string) => {
    const map = new Map<string, number>();
    list.forEach((x, i) => {
      const k = keyOf(x);
      if (k && !map.has(k)) map.set(k, i);
    });
    return map;
  };
  const words = rows.map((r) => [...new Set(wordsOf(r.name))]);
  const byKey = first(rows, (r) => r.key);
  const byCode = first(rows, (r) => codeOf(r.code));
  const byName = first(words, (w) => [...w].sort().join(' '));
  const index = new Map<string, number[]>();
  words.forEach((list, i) => {
    for (const w of list) {
      const hits = index.get(w);
      if (hits) hits.push(i);
      else index.set(w, [i]);
    }
  });
  return targets.map(({ key, names, codes }): PriceMatch => {
    const exact = byKey.get(key);
    if (exact !== undefined) return { key, row: exact, by: 'key' };
    for (const c of codes) {
      const hit = byCode.get(codeOf(c));
      if (codeOf(c) && hit !== undefined) return { key, row: hit, by: 'code' };
    }
    const owns = names.map((n) => [...new Set(wordsOf(n))]).filter((w) => w.length);
    for (const own of owns) {
      const same = byName.get([...own].sort().join(' '));
      if (same !== undefined) return { key, row: same, by: 'name' };
    }
    let best: { row: number; score: number } | null = null;
    for (const own of owns) best = closest(own, best);
    return best ? { key, row: best.row, by: 'similar' } : { key, row: null, by: null };
  });
  function closest(own: string[], best: { row: number; score: number } | null) {
    const shared = new Map<number, number>();
    for (const w of own)
      for (const i of index.get(w) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    for (const [row, n] of shared) {
      const score = n / (own.length + words[row]!.length - n);
      if (score < 0.5 || (best && score <= best.score)) continue;
      if (sizes(own).some((w) => !words[row]!.includes(w))) continue;
      // cena výrobku není cena jeho montáže
      if (own.includes('montaz') !== words[row]!.includes('montaz')) continue;
      best = { row, score };
    }
    return best;
  }
}

/** Pořadí řádků ceníku, které obsahují všechna slova dotazu; nejvýš `limit`. */
export function searchPrices(rows: readonly PriceRow[], query: string, limit = 8): number[] {
  const found: number[] = [];
  if (!query.trim()) return found;
  const matches = textMatcher(query.replace(/×/g, 'x'));
  for (let i = 0; i < rows.length && found.length < limit; i++)
    if (matches([rows[i]!.name.replace(/×/g, 'x'), rows[i]!.code])) found.push(i);
  return found;
}

/** Zda je cena za stejnou jednotku jako položka. Balení a neznámé jednotky jsou jiné. */
export const checkPriceUnit = (row: PriceRow, unit: string): 'same' | 'other' | 'missing' =>
  !row.unit ? 'missing' : parsePriceUnit(row.unit)?.unit === unit ? 'same' : 'other';

/** Základ ceny podle hlavičky sloupce; null = neuvádí ho. */
export function priceVat(header: Cell): 'incl' | 'excl' | null {
  const s = searchText(text(header));
  if (/bez (dph|dane)/.test(s)) return 'excl';
  return /(^|\W)(s|vc\.?|vcetne) (dph|dane)/.test(s) ? 'incl' : null;
}

/** Přepočet mezi cenou s DPH a bez DPH na haléře. */
export const convertVat = (
  price: number,
  from: 'incl' | 'excl',
  to: 'incl' | 'excl',
  pct: number,
) =>
  Math.round(
    (from === to ? price : to === 'incl' ? price * (1 + pct / 100) : price / (1 + pct / 100)) * 100,
  ) / 100;
