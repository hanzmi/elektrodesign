import { strFromU8, unzipSync } from 'fflate';
import type { XlsxCell } from './xlsx';

/** Čtení tabulek z cizích sešitů XLSX: jen hodnoty buněk, bez vzorců, stylů a obrázků. */

export type XlsxReadCode = 'not-xlsx' | 'old-xls' | 'too-big';
export class XlsxReadError extends Error {
  override readonly name = 'XlsxReadError';
  constructor(
    readonly code: XlsxReadCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}
export interface TableSheet {
  name: string;
  rows: XlsxCell[][];
}

/** Rozbalená velikost všech čtených částí; obrana proti archivu, který by zaplnil paměť. */
const MAX_BYTES = 150e6;
const MAX_ROWS = 100_000;
const MAX_COLUMNS = 100;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
      if (e[0] !== '#') return ENTITIES[e] ?? all;
      const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
const attr = (tag: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decode(m[1] ?? m[2] ?? '') : undefined;
};
/** Text ze všech úseků `<t>`; fonetický přepis `<rPh>` do něj nepatří. */
const texts = (xml: string) =>
  [
    ...xml
      .replace(/<(\w+:)?rPh\b[\s\S]*?<\/\1?rPh>/g, '')
      .matchAll(/<(?:\w+:)?t(?:\s[^>]*)?(?<!\/)>([^<]*)</g),
  ]
    .map((m) => decode(m[1]!))
    .join('');
const columnIndex = (ref: string) => {
  let n = 0;
  for (const c of ref) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
};

function sheetRows(xml: string, shared: readonly string[]): XlsxCell[][] {
  const rows: XlsxCell[][] = [];
  for (const [, attrs, body] of xml.matchAll(
    /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g,
  )) {
    // vynechané prázdné řádky zůstanou, ať číslo řádku souhlasí s Excelem
    const at = Number(attr(attrs!, 'r')) || rows.length + 1;
    if (at > MAX_ROWS) throw new XlsxReadError('too-big', 'List má příliš mnoho řádků.');
    while (rows.length < at) rows.push([]);
    const row = rows[at - 1]!;
    for (const [, tag, inner = ''] of (body ?? '').matchAll(
      /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g,
    )) {
      const ref = /^[A-Z]+/.exec(attr(tag!, 'r') ?? '')?.[0];
      const column = ref ? columnIndex(ref) : row.length;
      if (column >= MAX_COLUMNS) continue;
      const type = attr(tag!, 't');
      const raw = /<(?:\w+:)?v(?:\s[^>]*)?>([^<]*)</.exec(inner)?.[1];
      const value =
        type === 'inlineStr'
          ? texts(inner)
          : // prázdná hodnota je nespočtený vzorec, ne nula
            !raw || type === 'e'
            ? null
            : type === 's'
              ? (shared[Number(raw)] ?? null)
              : type === 'str' || type === 'b' || type === 'd'
                ? decode(raw)
                : Number.isFinite(Number(raw))
                  ? Number(raw)
                  : null;
      while (row.length < column) row.push(null);
      row[column] = value === '' ? null : value;
    }
  }
  return rows;
}

/** Listy sešitu v pořadí z Excelu. U vzorce se vezme naposledy uložený výsledek. */
export function readXlsx(bytes: Uint8Array): TableSheet[] {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf)
    throw new XlsxReadError('old-xls', 'Starý formát XLS neumíme, uložte sešit jako XLSX.');
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        if (
          !/^xl\/(?:workbook|sharedStrings|worksheets\/[^/]+|_rels\/workbook)\.xml(?:\.rels)?$/.test(
            f.name,
          )
        )
          return false;
        total += f.originalSize;
        if (total > MAX_BYTES) throw new XlsxReadError('too-big', 'Sešit je příliš velký.');
        return true;
      },
    });
  } catch (cause) {
    if (cause instanceof XlsxReadError) throw cause;
    throw new XlsxReadError('not-xlsx', 'Soubor není sešit XLSX.', { cause });
  }
  const part = (path: string) => (files[path] ? strFromU8(files[path]) : '');
  const workbook = part('xl/workbook.xml');
  if (!workbook) throw new XlsxReadError('not-xlsx', 'Soubor není sešit XLSX.');
  const targets = new Map(
    [...part('xl/_rels/workbook.xml.rels').matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)].map(
      ([, tag]) =>
        [
          attr(tag!, 'Id'),
          'xl/' + (attr(tag!, 'Target') ?? '').replace(/^\/?xl\//, '').replace(/^\.?\//, ''),
        ] as const,
    ),
  );
  const shared = [
    ...part('xl/sharedStrings.xml').matchAll(
      /<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g,
    ),
  ].map((m) => texts(m[1] ?? ''));
  return [...workbook.matchAll(/<(?:\w+:)?sheet\b([^>]*)>/g)].flatMap(([, tag]) => {
    const xml = part(targets.get(attr(tag!, '\\w+:id')) ?? '');
    return xml ? [{ name: attr(tag!, 'name') ?? '', rows: sheetRows(xml, shared) }] : [];
  });
}
