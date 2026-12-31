/** Části montážních listů. Bez závislostí, čte je i konfigurace sestavení. */
export const ASSEMBLY_GROUPS = [
  'strips',
  'bars',
  'blocks',
  'layers',
  'slab',
  'mesh',
  'earthing',
  'pipes',
] as const;
export type SheetGroup = (typeof ASSEMBLY_GROUPS)[number];
