import type { Id, RoomType } from '@ed/core';
import {
  type Vec2,
  type WallAxis,
  type WallsFromOutlines,
  detectRooms,
  interiorPoint,
  pointInPolygon,
} from '@ed/geometry';
import type { PdfText } from '../pdf/types';
import type { CropPt } from '../propose/walls';
import { roomName, roomTypeFromName } from './names';
import { DEFAULT_ROOM_TABLE_HEADERS, type RoomTableHeaders, parseRoomTable } from './table';

/** Místnost navržená importem (mm listu, stejně jako stěny). */
export interface RoomProposal {
  /** Bod uvnitř místnosti (u čísla místnosti), z něj se dopočítá obrys ze stěn. */
  seed: Vec2;
  number: string;
  name: string;
  type: RoomType;
  /** Světlá výška z tabulky; null = výška podlaží. */
  clearHeightMm: number | null;
  /** Plocha nalezené oblasti (světlé rozměry), m². */
  areaM2: number;
  areaTableM2: number | null;
  confidence: number;
}

export type RoomWarning =
  /** Plocha oblasti se od tabulky liší o víc než ROOM_AREA_TOLERANCE. */
  | { kind: 'roomArea'; number: string; areaM2: number; tableM2: number }
  /** Místnost z tabulky, pro kterou se v půdorysu nenašla uzavřená oblast. */
  | { kind: 'roomMissing'; number: string; name: string }
  /** Uzavřená oblast bez čísla místnosti. */
  | { kind: 'roomWithoutNumber'; areaM2: number };

/** Povolená odchylka plochy oblasti od tabulky (M1 A1: ±3 %). */
export const ROOM_AREA_TOLERANCE = 0.03;
/** Menší oblasti bez čísla (šachty, dutiny mezi stěnami) se nenabízejí, m². */
const MIN_UNNUMBERED_M2 = 1;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Přibližný střed textu (pt): počátek účaří posunutý o půl šířky a půl výšky písma. */
const textCenter = (t: PdfText): Vec2 => ({
  x: t.at.x + 0.3 * t.sizePt * t.str.trim().length,
  y: t.at.y - 0.35 * t.sizePt,
});

/** Číslo místnosti u názvu: 101, 1.01, 0-12. */
const NUMBER_RE = /^\d{3}$|^\d{1,2}[.-]\d{1,3}$/;
/** Číslo i název v jednom textu: „101 Chodba“. */
const NUMBERED_RE = /^\s*(\d{3}|\d{1,2}[.-]\d{1,3})\s+(\p{L}.*)$/u;
/** Číslo patří k názvu, když je od něj nejdál tolik výšek písma. */
const NUMBER_REACH = 6;

/**
 * Název a číslo z textů v místnosti, když výkres tabulku místností nemá. Bere jen text, podle
 * kterého jde poznat druh místnosti; ostatní (materiál, kóta) by byly tip naslepo.
 */
function roomLabel(
  texts: readonly PdfText[],
  inside: (p: Vec2) => boolean,
): { name: string; number: string; type: RoomType } | null {
  const own = texts.filter((t) => inside(textCenter(t)));
  for (const t of own) {
    const name = roomName(t.str.replace(NUMBERED_RE, '$2'));
    const type = roomTypeFromName(name);
    if (!type.matched || name.length > 40) continue;
    const c = textCenter(t);
    const near = (q: PdfText) => {
      const d = textCenter(q);
      return Math.hypot(d.x - c.x, d.y - c.y);
    };
    const number =
      NUMBERED_RE.exec(t.str.trim())?.[1] ??
      own
        .filter(
          (q) =>
            NUMBER_RE.test(q.str.trim()) && near(q) <= NUMBER_REACH * Math.max(q.sizePt, t.sizePt),
        )
        .sort((a, b) => near(a) - near(b))[0]
        ?.str.trim() ??
      '';
    return { name, number, type: type.type };
  }
  return null;
}

/**
 * Místnosti z navržených stěn (M1c §4.2): uzavřené oblasti mezi stěnami, číslo místnosti
 * v oblasti (text ve výřezu) a k němu řádek tabulky místností (název, výška, plocha).
 */
export function proposeRooms(
  texts: readonly PdfText[],
  walls: WallsFromOutlines,
  opts: { mmPerPt: number; crop?: CropPt; headers?: RoomTableHeaders },
): { rooms: RoomProposal[]; warnings: RoomWarning[] } {
  const k = opts.mmPerPt;
  const axes: WallAxis[] = walls.walls.map((w, i) => ({
    id: String(i) as Id,
    startNode: String(w.start) as Id,
    endNode: String(w.end) as Id,
    a: walls.nodes[w.start]!,
    b: walls.nodes[w.end]!,
    thicknessMm: w.thicknessMm,
  }));
  const regions = detectRooms(axes).rooms;
  const table = parseRoomTable(texts, opts.headers ?? DEFAULT_ROOM_TABLE_HEADERS);
  const rowByNumber = new Map(table.map((r) => [r.number, r]));

  const crop = opts.crop;
  const inCrop = (p: Vec2) =>
    !crop || (p.x >= crop.x0 && p.x <= crop.x1 && p.y >= crop.y0 && p.y <= crop.y1);
  const labels = texts
    .filter((t) => rowByNumber.has(t.str.trim()))
    .map((t) => ({ number: t.str.trim(), c: textCenter(t) }))
    .filter((l) => inCrop(l.c))
    .map((l) => ({ number: l.number, p: { x: l.c.x * k, y: l.c.y * k } }));

  const rooms: RoomProposal[] = [];
  const warnings: RoomWarning[] = [];
  const found = new Set<string>();
  const unnumbered: RoomProposal[] = [];
  for (const region of regions) {
    const label = labels.find(
      (l) => !found.has(l.number) && pointInPolygon(l.p, region.clearPolygon),
    );
    const row = label ? rowByNumber.get(label.number) : undefined;
    if (!label || !row) {
      if (region.areaM2 < MIN_UNNUMBERED_M2) continue;
      const seed = interiorPoint(region.clearPolygon);
      if (!seed) continue;
      const own =
        table.length === 0
          ? roomLabel(
              texts,
              (p) => inCrop(p) && pointInPolygon({ x: p.x * k, y: p.y * k }, region.clearPolygon),
            )
          : null;
      unnumbered.push({
        seed,
        number: own?.number ?? '',
        name: own?.name ?? '',
        type: own?.type ?? 'room',
        clearHeightMm: null,
        areaM2: round2(region.areaM2),
        areaTableM2: null,
        confidence: own ? 0.6 : 0.3,
      });
      continue;
    }
    found.add(row.number);
    // ze sloupců m² ta hodnota, která sedí na plochu oblasti, jinak první (plocha podlahy)
    const fits = (a: number) => Math.abs(region.areaM2 - a) <= ROOM_AREA_TOLERANCE * a;
    const tableM2 = row.areaCandidatesM2.find(fits) ?? row.areaM2;
    const areaOk = tableM2 === null || fits(tableM2);
    const name = roomName(row.name);
    const type = roomTypeFromName(name);
    let confidence = areaOk ? 0.9 : 0.6;
    if (!type.matched) confidence -= 0.2;
    rooms.push({
      seed: label.p,
      number: row.number,
      name,
      type: type.type,
      clearHeightMm: row.clearHeightMm,
      areaM2: round2(region.areaM2),
      areaTableM2: tableM2,
      confidence: round2(confidence),
    });
    if (!areaOk && tableM2 !== null) {
      warnings.push({
        kind: 'roomArea',
        number: row.number,
        areaM2: round2(region.areaM2),
        tableM2,
      });
    }
  }

  // pořadí podle tabulky, oblasti bez čísla nakonec (shora dolů, zleva doprava)
  const order = new Map(table.map((r, i) => [r.number, i]));
  rooms.sort((a, b) => order.get(a.number)! - order.get(b.number)!);
  unnumbered.sort((a, b) => a.seed.y - b.seed.y || a.seed.x - b.seed.x);
  for (const r of table) {
    if (!found.has(r.number))
      warnings.push({ kind: 'roomMissing', number: r.number, name: roomName(r.name) });
  }
  if (table.length > 0) {
    for (const u of unnumbered) warnings.push({ kind: 'roomWithoutNumber', areaM2: u.areaM2 });
  }
  return { rooms: [...rooms, ...unnumbered], warnings };
}
