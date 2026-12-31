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
  'foundation',
] as const;
export const isSearchKind = (kind: string): kind is SearchKind =>
  (SEARCH_KINDS as readonly string[]).includes(kind);
export type SearchKind = (typeof SEARCH_KINDS)[number];
