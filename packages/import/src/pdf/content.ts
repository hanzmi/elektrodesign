import { isSheetFrame } from '../profile/styles';
import type { PdfPage } from './types';

/** Nejmenší počet cest (bez rámečku a pozadí listu), aby stránka byla vektorovým výkresem. */
const MIN_VECTOR_PATHS = 5;

/**
 * Má stránka vektorový výkres? Sken nebo obrázek vytištěný do PDF obsahuje jen obrázek
 * (a nanejvýš pozadí listu), takže z něj stěny ani otvory z čar nevzniknou – průvodce ho
 * pak nabídne vložit jako podklad s kalibrovaným měřítkem.
 */
export function hasVectorDrawing(page: PdfPage): boolean {
  const paths = page.paths.filter((p) => !isSheetFrame(p, page));
  return paths.length >= MIN_VECTOR_PATHS || page.texts.length > 0;
}
