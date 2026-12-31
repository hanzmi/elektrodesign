/** Obsah výkresu. `all` = koordinační výkres všech profesí. */
export const FLOOR_TRADES = [
  'electrical',
  'lowVoltage',
  'water',
  'heating',
  'ventilation',
  'earthing',
  'all',
] as const;
export type FloorTrade = (typeof FLOOR_TRADES)[number];
