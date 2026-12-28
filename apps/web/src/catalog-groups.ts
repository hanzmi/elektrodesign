import type { CatalogItem } from '@ed/catalog';

type CatalogCategory = CatalogItem['category'];
export type CatalogSystem = 'power' | 'knx' | 'lowVoltage';

/** Skupiny katalogu v pořadí, v jakém se dům navrhuje. */
export const CATALOG_GROUPS: {
  id: string;
  system: CatalogSystem;
  categories: CatalogCategory[];
}[] = [
  { id: 'sockets', system: 'power', categories: ['socket', 'socket400'] },
  { id: 'switches', system: 'power', categories: ['switch'] },
  { id: 'lights', system: 'power', categories: ['luminaire'] },
  { id: 'led', system: 'power', categories: ['luminaire'] },
  { id: 'appliances', system: 'power', categories: ['fixedOutlet'] },
  { id: 'blinds', system: 'power', categories: ['blind', 'windowContact'] },
  { id: 'panels', system: 'power', categories: ['panel'] },
  { id: 'other', system: 'power', categories: ['other'] },
  { id: 'knxControls', system: 'knx', categories: ['knxPushbutton'] },
  { id: 'knxSensors', system: 'knx', categories: ['knxSensor'] },
  { id: 'knxModules', system: 'knx', categories: ['knxModule'] },
  {
    id: 'data',
    system: 'lowVoltage',
    categories: ['dataOutlet', 'tvOutlet', 'wifiAp', 'camera', 'access', 'rack'],
  },
  {
    id: 'security',
    system: 'lowVoltage',
    categories: ['ezsDetector', 'ezsContact', 'ezsKeypad', 'ezsSiren', 'alarmPanel'],
  },
];

/** Skupina katalogu, do které položka patří; svítidla mají dvě (běžná a LED pásky se zdroji). */
export function catalogGroupOf(item: Pick<CatalogItem, 'category' | 'led'>): string {
  if (item.category === 'luminaire') return item.led ? 'led' : 'lights';
  return CATALOG_GROUPS.find((g) => g.categories.includes(item.category))?.id ?? 'other';
}
