/** Import PDF (M1b) a obrázků (M6). */
export const SUPPORTED_IMPORT_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const;
export type ImportMimeType = (typeof SUPPORTED_IMPORT_TYPES)[number];

export function isSupportedImport(mime: string): mime is ImportMimeType {
  return (SUPPORTED_IMPORT_TYPES as readonly string[]).includes(mime);
}

export * from './pdf/types';
export { extractPdfPage, pdfPageCount, type ExtractOptions } from './pdf/extract';
export { makePdf } from './pdf/make-pdf';
export * from './pdf/scale';
export * from './pdf/calibrate';
export * from './pdf/content';
export * from './profile/styles';
export * from './profile/defaults';
export * from './profile/suggest';
export * from './propose/walls';
export * from './propose/openings';
export * from './propose/import';
export * from './propose/plan';
export * from './rooms/table';
export * from './rooms/names';
export * from './rooms/propose';
export * from './raster/image';
export * from './raster/mask';
export * from './raster/walls';
export * from './raster/openings';
export { flatImage as syntheticFlatImage } from './raster/synthetic';
