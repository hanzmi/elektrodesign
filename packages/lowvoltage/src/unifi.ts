/** UniFi 19" switches. RJ45 ports first, followed by dedicated uplinks. */
function model(
  code: string,
  copper: number,
  powered: number,
  budgetW: number,
  sfp: number,
  uplinkMbps: number,
  multiGig = 0,
) {
  return {
    code,
    manufacturer: 'Ubiquiti',
    heightU: 1,
    ports: copper + sfp,
    poeBudgetW: budgetW,
    datasheetUrl: 'https://techspecs.ui.com/unifi/switching/' + code.toLowerCase(),
    portSettings: Array.from({ length: copper + sfp }, (_, i) => ({
      port: i + 1,
      sfp: i >= copper,
      poe: i < powered,
      speedMbps: i >= copper ? uplinkMbps : i >= copper - multiGig ? 2500 : 1000,
    })),
  };
}
export const switchModels = [
  model('USW-16-PoE', 16, 8, 42, 2, 1000),
  model('USW-24-PoE', 24, 16, 95, 2, 1000),
  model('USW-48-PoE', 48, 32, 195, 4, 1000),
  model('USW-Pro-24-PoE', 24, 24, 400, 2, 10000),
  model('USW-Pro-48-PoE', 48, 48, 600, 4, 10000),
  model('USW-Pro-Max-24-PoE', 24, 24, 400, 2, 10000, 8),
];

import { extraProducts } from '@ed/catalog';
export function rackModels(project: { catalogItems: readonly { code: string }[] }) {
  return [
    ...switchModels.map((m) => ({ ...m, kind: 'switch' as const })),
    ...extraProducts(project).filter((m) => m.catalog === 'rack'),
  ];
}
