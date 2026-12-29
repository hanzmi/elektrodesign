import { type CatalogItem, DEFAULT_FRAME_PITCH_MM } from '@ed/catalog';

/** Největší velikost značky v mm půdorysu; platí při oddáleném pohledu. */
export const SYMBOL_MM = 240;
/** Velikost značky na obrazovce, kterou si při přibližování drží, než dojde na skutečnou. */
export const SYMBOL_PX = 28;

/** Nejmenší písmo popisku prvku v mm: při největším přiblížení roste s výkresem jako značky. */
export const LABEL_MM = 26;

/** Skříně jsou ve skutečnosti větší než značka, proto se nezmenšují. */
const CABINETS: ReadonlySet<CatalogItem['category']> = new Set(['panel', 'rack', 'alarmPanel']);

/**
 * Skutečná velikost prvku v mm, pod kterou se značka nezmenší. Rozměry prvků katalog nemá, proto
 * platí jedno místo rámečku; člen rámečku má jeho rozteč.
 */
export const realSizeMm = (
  item: Pick<CatalogItem, 'category'> | null,
  framePitchMm: number | null,
): number =>
  framePitchMm ?? (item && CABINETS.has(item.category) ? SYMBOL_MM : DEFAULT_FRAME_PITCH_MM);

/**
 * Velikost značky v mm: v oddáleném pohledu `SYMBOL_MM`, při přibližování se vůči půdorysu zmenšuje
 * (na obrazovce zůstává stejná) až na skutečnou velikost a od ní roste s půdorysem.
 */
export const symbolSizeMm = (mmPerPx: number, realMm: number): number =>
  Math.max(realMm, Math.min(SYMBOL_MM, SYMBOL_PX * mmPerPx));

/** Omezí mm/px na rozsah, ve kterém se velikost značek mění, aby se mimo něj nic nepřepočítávalo. */
export const symbolScaleRange = (mmPerPx: number): number =>
  Math.min(SYMBOL_MM / SYMBOL_PX, Math.max(DEFAULT_FRAME_PITCH_MM / SYMBOL_PX, mmPerPx));
