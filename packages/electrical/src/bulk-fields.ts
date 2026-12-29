/** Vlastnosti, které jde nastavit více prvkům nebo přenést z jiného. ID, označení, poloha a vazby ne. */
export const BULK_FIELDS = [
  'heightMm',
  'cableEntry',
  'installMode',
  'socketLoad',
  'light',
  'catalogCode',
] as const;
export type BulkField = (typeof BULK_FIELDS)[number];
