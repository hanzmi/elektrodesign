/**
 * Typy zatížení zásuvek. Příkon a soudobost jsou orientační odhady běžných spotřebičů pro bilanci,
 * ne hodnoty z normy ani od výrobce. Do dimenzování kabelů nevstupují, tam platí proud jističe.
 * Spotřebiče s vlastním přívodem (lednice, pračka, trouba, přímotop…) sem nepatří.
 */
export const SOCKET_LOAD_TYPES = [
  'unused',
  'light',
  'cleaning',
  'media',
  'pc',
  'network',
  'robotVacuum',
  'hotDrinks',
  'foodProcessor',
  'cooking',
  'hairIron',
  'workshop',
] as const;
export type SocketLoadType = (typeof SOCKET_LOAD_TYPES)[number];

export const SOCKET_LOADS: Record<SocketLoadType, { powerW: number; demandFactor: number }> = {
  unused: { powerW: 100, demandFactor: 0.1 },
  light: { powerW: 100, demandFactor: 0.5 },
  cleaning: { powerW: 900, demandFactor: 0.2 },
  media: { powerW: 500, demandFactor: 0.6 },
  pc: { powerW: 500, demandFactor: 0.6 },
  network: { powerW: 100, demandFactor: 1 },
  robotVacuum: { powerW: 1000, demandFactor: 0.1 },
  hotDrinks: { powerW: 3600, demandFactor: 0.3 },
  foodProcessor: { powerW: 1000, demandFactor: 0.2 },
  cooking: { powerW: 2000, demandFactor: 0.3 },
  hairIron: { powerW: 2200, demandFactor: 0.2 },
  workshop: { powerW: 2000, demandFactor: 0.3 },
};
