/** Import PDF a obrázků (Web Worker, pdf.js, OpenCV.js) přibude v M1 a M6. */
export const SUPPORTED_IMPORT_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const;
export type ImportMimeType = (typeof SUPPORTED_IMPORT_TYPES)[number];

export function isSupportedImport(mime: string): mime is ImportMimeType {
  return (SUPPORTED_IMPORT_TYPES as readonly string[]).includes(mime);
}
