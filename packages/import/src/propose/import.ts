import type { WallsFromOutlines } from '@ed/geometry';
import { scaleDenominator } from '../pdf/calibrate';
import { checkScaleByDimensions } from '../pdf/dimensions';
import type { PdfPage } from '../pdf/types';
import { type RoomProposal, type RoomWarning, proposeRooms } from '../rooms/propose';
import type { ImportProfile } from '../profile/styles';
import { type OpeningProposal, type OpeningWarning, proposeOpeningsFromPage } from './openings';
import { type ProposeWallsOptions, proposeWalls } from './walls';

/** Dvojice líců vyřazené, protože jejich tloušťka nesedí na žádnou skladbu profilu. */
export interface WallsRejectedWarning {
  kind: 'wallsRejected';
  count: number;
  /** Zaokrouhlené tloušťky (mm), vzestupně, bez opakování. */
  thicknessesMm: number[];
}

/**
 * Konce kolmých stěn, které se k sobě blíží, ale jsou od průsečíku os dál, než import
 * sám uzavře (1 m, M1c Q4). Uživatel roh zkontroluje a případně dokreslí.
 */
export interface OpenCornerWarning {
  kind: 'openCorner';
  /** Průsečík os (mm listu). */
  x: number;
  y: number;
  gapMm: number;
}

/** Kóty neodpovídají zvolenému měřítku (M1c Q5): návrh s tlačítkem, nic se nemění samo. */
export interface ScaleMismatchWarning {
  kind: 'scaleMismatch';
  currentDenominator: number;
  suggestedDenominator: number;
  /** Kolik kót návrh podporuje. */
  matched: number;
}

export type ImportWarning =
  ScaleMismatchWarning | OpeningWarning | WallsRejectedWarning | OpenCornerWarning | RoomWarning;

/** Návrh importu jednoho půdorysu: stěny, otvory, místnosti a varování (vše v mm listu). */
export interface ImportProposal {
  walls: WallsFromOutlines;
  openings: OpeningProposal[];
  rooms: RoomProposal[];
  warnings: ImportWarning[];
}

export function proposeImport(
  page: PdfPage,
  profile: ImportProfile,
  opts: ProposeWallsOptions,
): ImportProposal {
  const walls = proposeWalls(page, profile, opts);
  const { openings, warnings } = proposeOpeningsFromPage(page, profile, opts, walls);
  const all: ImportWarning[] = [];
  const scale = checkScaleByDimensions(page, profile, opts);
  if (scale.suggestedDenominator !== null) {
    all.push({
      kind: 'scaleMismatch',
      currentDenominator: scaleDenominator(opts.mmPerPt),
      suggestedDenominator: scale.suggestedDenominator,
      matched: scale.matched,
    });
  }
  all.push(...warnings);
  if (walls.rejected.length > 0) {
    const thicknessesMm = [...new Set(walls.rejected.map((r) => Math.round(r.thicknessMm)))].sort(
      (a, b) => a - b,
    );
    all.push({ kind: 'wallsRejected', count: walls.rejected.length, thicknessesMm });
  }
  for (const c of walls.unclosedCorners) all.push({ kind: 'openCorner', ...c });
  const rooms = proposeRooms(page.texts, walls, {
    ...opts,
    ...(profile.roomTableHeaders ? { headers: profile.roomTableHeaders } : {}),
  });
  all.push(...rooms.warnings);
  return { walls, openings, rooms: rooms.rooms, warnings: all };
}
