import type { ImportProfile } from '@ed/core';
import type { PdfText } from '../pdf/types';

/**
 * Slovník hlaviček tabulky místností (M1c §4.3). Porovnává se text hlavičky velkými písmeny
 * bez mezer za tečkou: celý, nebo jeho první slova. Jednotka „m“ s horním indexem „2“ je m².
 */
export type RoomTableHeaders = NonNullable<ImportProfile['roomTableHeaders']>;

export const DEFAULT_ROOM_TABLE_HEADERS: RoomTableHeaders = {
  number: ['OZN.', 'OZN', 'Č.', 'Č', 'ČÍSLO', 'Č.M.'],
  name: ['NÁZEV', 'NÁZEV MÍSTNOSTI', 'MÍSTNOST'],
  height: ['SV.V.', 'SV.V', 'SVĚTLÁ VÝŠKA', 'SV.VÝŠKA', 'VÝŠKA'],
  area: ['PLOCHA', 'M²', 'M2'],
};

export interface RoomTableRow {
  number: string;
  /** Název, jak je ve výkresu (převod velkých písmen dělá `roomName`). */
  name: string;
  clearHeightMm: number | null;
  /** Plocha podlahy: první (horní) hodnota ve sloupcích m². */
  areaM2: number | null;
  /** Všechny různé hodnoty ve sloupcích m² v řádku, shora dolů (podlaha, strop, stěny…). */
  areaCandidatesM2: number[];
}

/** Výška pásu hlavičky kolem hlavičky čísla (pt). */
const HEADER_BAND_PT = 25;
/** Jak daleko od hlavičky smí být sloupec vlevo / vpravo od krajních hlaviček (pt). */
const EDGE_PT = 30;
const EDGE_RIGHT_PT = 60;

const NUMBER = /^\d{1,4}([./]\d{1,3})?[a-zA-Z]?$/;
const VALUE = /^\d+([,.]\d+)?$/;

const norm = (s: string) =>
  s.trim().replace(/\s+/g, ' ').replace(/\.\s+/g, '.').toLocaleUpperCase('cs');
const matches = (text: string, keys: readonly string[]) => {
  const t = norm(text);
  return keys.some((k) => {
    const key = norm(k);
    return t === key || t.startsWith(key + ' ');
  });
};
const num = (s: string) => Number(s.replace(',', '.'));

type Kind = 'number' | 'name' | 'height' | 'area';
interface Column {
  kind: Kind;
  x: number;
}

/**
 * Tabulka místností z textů listu: hlavička podle slovníku, sloupce podle x hlaviček,
 * řádky podle textů ve sloupci čísla (hodnoty řádku se smí rozcházet na výšku). Prázdné pole,
 * když se hlavička nenajde.
 */
export function parseRoomTable(
  texts: readonly PdfText[],
  headers: RoomTableHeaders = DEFAULT_ROOM_TABLE_HEADERS,
): RoomTableRow[] {
  const flat = texts.filter((t) => Math.abs(t.angleDeg) < 1 && t.str.trim() !== '');
  for (const head of flat.filter((t) => matches(t.str, headers.number))) {
    const band = flat.filter(
      (t) => Math.abs(t.at.y - head.at.y) <= HEADER_BAND_PT && t.at.x >= head.at.x,
    );
    const columns: Column[] = [{ kind: 'number', x: head.at.x }];
    const add = (kind: Kind, x: number) => {
      if (!columns.some((c) => c.kind === kind && Math.abs(c.x - x) < 15))
        columns.push({ kind, x });
    };
    for (const t of band) {
      if (t === head) continue;
      if (matches(t.str, headers.name)) add('name', t.at.x);
      else if (matches(t.str, headers.height)) add('height', t.at.x);
      else if (matches(t.str, headers.area) || isSquareMetre(t, band)) add('area', t.at.x);
    }
    if (!columns.some((c) => c.kind === 'name')) continue;
    const rows = readRows(flat, columns, Math.max(...band.map((t) => t.at.y)));
    if (rows.length > 0) return rows;
  }
  return [];
}

/** „m“ s horním indexem „2“ vpravo nahoře (Allplan píše index jako samostatný text). */
function isSquareMetre(t: PdfText, band: readonly PdfText[]): boolean {
  if (t.str.trim() !== 'm') return false;
  return band.some(
    (s) =>
      s.str.trim() === '2' &&
      s.sizePt < t.sizePt &&
      s.at.x > t.at.x &&
      s.at.x - t.at.x <= 20 &&
      t.at.y - s.at.y >= 0 &&
      t.at.y - s.at.y <= 12,
  );
}

function readRows(texts: readonly PdfText[], columns: Column[], headerBottom: number) {
  columns.sort((a, b) => a.x - b.x);
  const columnOf = (x: number): Column | null => {
    const first = columns[0]!;
    const last = columns.at(-1)!;
    if (x < first.x - EDGE_PT || x > last.x + EDGE_RIGHT_PT) return null;
    for (let i = 0; i < columns.length; i++) {
      const next = columns[i + 1];
      if (!next || x < (columns[i]!.x + next.x) / 2) return columns[i]!;
    }
    return null;
  };
  const body = texts
    .filter((t) => t.at.y > headerBottom + 2)
    .map((t) => ({ t, col: columnOf(t.at.x) }))
    .filter((e): e is { t: PdfText; col: Column } => e.col !== null);

  // řádky = čísla ve sloupci čísla, shora dolů, dokud nepřijde velká mezera (konec tabulky)
  const anchors = body
    .filter((e) => e.col.kind === 'number' && NUMBER.test(e.t.str.trim()))
    .map((e) => e.t)
    .sort((a, b) => a.at.y - b.at.y);
  if (anchors.length === 0) return [];
  const steps = anchors.slice(1).map((a, i) => a.at.y - anchors[i]!.at.y);
  const pitch = steps.length ? [...steps].sort((a, b) => a - b)[steps.length >> 1]! : 30;
  let end = anchors.length;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i]! > 3 * pitch) {
      end = i + 1;
      break;
    }
  }
  const rowsAt = anchors.slice(0, end);
  if (rowsAt[0]!.at.y - headerBottom > 4 * pitch) return [];

  const rowOf = (y: number) => {
    let best = -1;
    let bestD = Infinity;
    rowsAt.forEach((a, i) => {
      const d = Math.abs(a.at.y - y);
      if (d < bestD) [best, bestD] = [i, d];
    });
    return bestD <= 0.6 * pitch ? best : -1;
  };
  const cells = rowsAt.map(() => [] as { t: PdfText; col: Column }[]);
  for (const e of body) {
    const r = rowOf(e.t.at.y);
    if (r >= 0) cells[r]!.push(e);
  }

  return rowsAt.map((anchor, i) => {
    const row = cells[i]!.sort((a, b) => a.t.at.y - b.t.at.y || a.t.at.x - b.t.at.x);
    const values = (kind: Kind) => {
      const cells = row.filter((e) => e.col.kind === kind && VALUE.test(e.t.str.trim()));
      // horní indexy (m²) jsou drobnější než hodnoty
      const size = Math.max(0, ...cells.map((e) => e.t.sizePt));
      return cells.filter((e) => e.t.sizePt >= 0.75 * size).map((e) => num(e.t.str));
    };
    const name = row
      .filter((e) => e.col.kind === 'name')
      .map((e) => e.t.str.trim())
      .join(' ');
    const h = values('height')[0];
    const areas = [...new Set(values('area'))];
    return {
      number: anchor.str.trim(),
      name,
      clearHeightMm: h === undefined ? null : Math.round(h < 20 ? h * 1000 : h),
      areaM2: areas[0] ?? null,
      areaCandidatesM2: areas,
    };
  });
}
