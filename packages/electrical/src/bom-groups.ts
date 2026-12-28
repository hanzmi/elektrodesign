/** Skupiny řádků společného výkazu. Bez závislostí, čte je i server MCP. */
export const BOM_GROUPS = [
  'device',
  'frame',
  'box',
  'panel',
  'accessory',
  'sleeve',
  'ledPart',
  'cable',
  'rack',
  'patchCord',
  'rackLink',
  'transceiver',
  'drive',
  'masonry',
  'lintel',
  'ring',
  'masonryAux',
  'insulation',
  'layer',
  'work',
] as const;
export type BomGroup = (typeof BOM_GROUPS)[number];
