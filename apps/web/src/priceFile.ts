import { readCsvTable } from '@ed/catalog';
import { guessPriceColumns, priceVat, type PriceColumns } from '@ed/electrical';
import { readXlsx, XlsxReadError, type TableSheet, type XlsxReadCode } from '@ed/io';

/** Ceník z počítače: XLSX nebo CSV. Soubor se nikam neposílá a do projektu se neukládá. */

const MAX_FILE = 30e6;
export type PriceFileError = XlsxReadCode | 'empty';

export interface PriceSheet extends TableSheet {
  /** Řádek hlavičky, -1 = nenalezena. */
  header: number;
  columns: PriceColumns;
  /** Základ cen, pokud ho soubor uvádí. */
  vat: 'incl' | 'excl' | null;
}

export function readPriceSheets(bytes: Uint8Array): PriceSheet[] | PriceFileError {
  if (bytes.length > MAX_FILE) return 'too-big';
  let sheets: TableSheet[];
  try {
    const book = (bytes[0] === 0x50 && bytes[1] === 0x4b) || bytes[0] === 0xd0;
    // nula ani PDF v textové tabulce nejsou
    if (!book && (bytes.includes(0) || (bytes[0] === 0x25 && bytes[1] === 0x50))) return 'not-xlsx';
    sheets = book ? readXlsx(bytes) : [{ name: '', rows: readCsvTable(bytes) }];
  } catch (e) {
    if (e instanceof XlsxReadError) return e.code;
    throw e;
  }
  const found = sheets
    .filter((s) => s.rows.some((r) => r.length))
    .map((s): PriceSheet => {
      const { header, columns } = guessPriceColumns(s.rows);
      const above = s.rows.slice(0, header + 1).flat();
      const own = columns.price === null ? null : priceVat(s.rows[header]?.[columns.price]);
      return {
        ...s,
        header,
        columns,
        vat: own ?? above.map(priceVat).find((v) => v !== null) ?? null,
      };
    });
  return found.length ? found : 'empty';
}

const letter = (i: number): string =>
  (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
/** Sloupce k výběru: písmeno jako v Excelu a text hlavičky. */
export function columnChoices({ rows, header }: PriceSheet): string[] {
  const names = rows[Math.max(header, 0)] ?? [];
  const width = rows.slice(0, 200).reduce((n, r) => Math.max(n, r.length), 0);
  return Array.from({ length: width }, (_, i) =>
    [letter(i), names[i] == null ? '' : String(names[i]).trim().slice(0, 40)]
      .filter(Boolean)
      .join(' · '),
  );
}
