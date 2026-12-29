/** Druhy objektů, které jde najít; pořadí rozhoduje u stejně dobrých výsledků. */
export const SEARCH_KINDS = [
  'room',
  'panel',
  'circuit',
  'rack',
  'rackDevice',
  'device',
  'unit',
  'address',
  'cable',
  'wall',
  'opening',
] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];
