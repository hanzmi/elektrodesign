import type { WallsFromOutlines } from '@ed/geometry';
import type { PdfPage } from '../pdf/types';
import type { ImportProfile } from '../profile/styles';
import { type OpeningProposal, type OpeningWarning, proposeOpeningsFromPage } from './openings';
import { type ProposeWallsOptions, proposeWalls } from './walls';

/** Návrh importu jednoho půdorysu: stěny, otvory a varování (vše v mm listu). */
export interface ImportProposal {
  walls: WallsFromOutlines;
  openings: OpeningProposal[];
  warnings: OpeningWarning[];
}

export function proposeImport(
  page: PdfPage,
  profile: ImportProfile,
  opts: ProposeWallsOptions,
): ImportProposal {
  const walls = proposeWalls(page, profile, opts);
  const { openings, warnings } = proposeOpeningsFromPage(page, profile, opts, walls);
  return { walls, openings, warnings };
}
