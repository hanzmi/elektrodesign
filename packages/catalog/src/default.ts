import cz from '../data/cz.json';
import { type Catalog, type CatalogItem, catalogSchema } from './schema';

const base = catalogSchema.parse(cz);
/**
 * Výkon vysílače (dBm) a zisk antény (dBi) po pásmech z technických listů. Venkovní AP U7 mají
 * směrové antény, všesměrový odhad by pro ně neplatil, a proto tu chybí.
 */
const RADIO: Record<string, NonNullable<NonNullable<CatalogItem['lowVoltage']>['wifi']>> = {
  'U6+': { '2.4': { txDbm: 26, gainDbi: 3 }, '5': { txDbm: 26, gainDbi: 5.4 } },
  'U6-Pro': { '2.4': { txDbm: 22, gainDbi: 4 }, '5': { txDbm: 26, gainDbi: 6 } },
  'U6-Mesh': { '2.4': { txDbm: 22, gainDbi: 3 }, '5': { txDbm: 26, gainDbi: 5 } },
  'U7-Pro': {
    '2.4': { txDbm: 23, gainDbi: 4 },
    '5': { txDbm: 26, gainDbi: 6 },
    '6': { txDbm: 23, gainDbi: 5.8 },
  },
  'U7-Pro-Max': {
    '2.4': { txDbm: 23, gainDbi: 4 },
    '5': { txDbm: 29, gainDbi: 6 },
    '6': { txDbm: 23, gainDbi: 5.9 },
  },
  'U7-Pro-Wall': {
    '2.4': { txDbm: 22, gainDbi: 4 },
    '5': { txDbm: 26, gainDbi: 5 },
    '6': { txDbm: 23, gainDbi: 6 },
  },
};
function unifi(
  code: string,
  slug: string,
  w: number,
  speedMbps: number,
  interfaceName: string,
  mounting: 'wall' | 'ceiling',
) {
  const camera = code.startsWith('UVC') && !code.includes('Doorbell');
  const access = code.startsWith('UA-') || code.includes('Doorbell');
  const generic = base.items.find((i) => i.code === (camera || access ? 'GEN-KAM' : 'GEN-AP'))!;
  const section = code.startsWith('UA-')
    ? 'door-access'
    : /G5-(Bullet|Dome|Turret)/.test(code)
      ? 'cameras-nvrs'
      : camera || access
        ? 'physical-security'
        : 'wifi';
  return {
    ...generic,
    ...(access ? { category: 'access' as const, symbol: 'access' } : {}),
    code,
    orderCode: code,
    manufacturer: 'Ubiquiti',
    series: 'UniFi',
    mounting,
    name: 'Ubiquiti UniFi ' + code + ' · ' + interfaceName + ' · ' + w + ' W',
    lowVoltage: {
      ...generic.lowVoltage!,
      poeW: w,
      speedMbps,
      ...(RADIO[code] && { wifi: RADIO[code] }),
    },
    datasheetUrl: 'https://techspecs.ui.com/unifi/' + section + '/' + slug,
  };
}
export const DEFAULT_CATALOG_CZ: Catalog = catalogSchema.parse({
  ...base,
  items: [
    ...base.items,
    unifi('U6+', 'u6-plus', 9, 1000, '1 GbE PoE', 'ceiling'),
    unifi('U6-Pro', 'u6-pro', 13, 1000, '1 GbE PoE', 'ceiling'),
    unifi('U6-Mesh', 'u6-mesh', 13, 1000, '1 GbE PoE', 'wall'),
    unifi('U7-Pro', 'u7-pro', 21, 2500, '2,5 GbE PoE+', 'ceiling'),
    unifi('U7-Pro-Max', 'u7-pro-max', 25, 2500, '2,5 GbE PoE+', 'ceiling'),
    unifi('U7-Pro-Wall', 'u7-pro-wall', 22, 2500, '2,5 GbE PoE+', 'wall'),
    unifi('U7-Outdoor', 'u7-outdoor', 19, 2500, '2,5 GbE PoE+ · venkovní', 'wall'),
    unifi('U7-Pro-Outdoor', 'u7-pro-outdoor-us', 21, 2500, '2,5 GbE PoE+ · venkovní', 'wall'),
    unifi('UVC-G6-Bullet', 'uvc-g6-bullet', 9.9, 100, '100 Mb/s PoE', 'wall'),
    unifi('UVC-G6-Turret', 'uvc-g6-turret', 12.5, 100, '100 Mb/s PoE', 'ceiling'),
    // 12,95 W platí s přísvitem Enhancer
    unifi('UVC-G5-Pro', 'uvc-g5-pro', 10, 100, '100 Mb/s PoE', 'wall'),
    // příkon s výstupy PoE; bez nich 30 W a 19 W
    unifi('UA-Hub-Door', 'ua-hub-door', 50, 1000, 'řídicí jednotka dveří · PoE++', 'wall'),
    unifi(
      'UA-Hub-Door-Mini',
      'ua-hub-door-mini',
      50,
      1000,
      'řídicí jednotka dveří · PoE++',
      'wall',
    ),
    unifi('UA-Reader-Lite', 'ua-reader-lite', 6, 100, 'čtečka · PoE', 'wall'),
    unifi('UA-G2', 'ua-g2', 5, 100, 'čtečka · PoE', 'wall'),
    unifi('UA-G2-Pro', 'ua-g2-pro', 6, 1000, 'čtečka · PoE', 'wall'),
    unifi('UA-G3-Pro', 'ua-g3-pro', 6, 1000, 'čtečka · PoE', 'wall'),
    unifi('UA-Intercom', 'ua-intercom', 13, 1000, 'interkom · PoE', 'wall'),
    // gong ze sady má vlastní přívod PoE a 3 W
    unifi(
      'UVC-G4-Doorbell-Pro-PoE-Kit',
      'uvc-g4-doorbell-pro-poe-kit',
      7,
      1000,
      'zvonek s kamerou · PoE',
      'wall',
    ),
    unifi('UVC-G5-Bullet', 'uvc-g5-bullet', 4, 100, '100 Mb/s PoE', 'wall'),
    unifi('UVC-G5-Dome', 'uvc-g5-dome', 5, 100, '100 Mb/s PoE', 'ceiling'),
    unifi('UVC-G5-Turret-Ultra', 'uvc-g5-turret-ultra', 4, 100, '100 Mb/s PoE', 'ceiling'),
  ],
});

/**
 * Sloučí katalog trhu s vlastními položkami (projekt, knihovna prohlížeče). Vlastní položka se
 * stejným kódem nahradí položku trhu.
 */
export function mergeCatalog(base: Catalog, own: readonly CatalogItem[]): Catalog {
  const byCode = new Map(base.items.map((i) => [i.code, i]));
  for (const item of own) byCode.set(item.code, item);
  return { ...base, items: [...byCode.values()] };
}

/**
 * Kódy položek z dřívější verze katalogu (podle výrobců) → obecná položka. Projekt uložený se
 * starým kódem tak dál zobrazí správnou položku a značku.
 */
export const LEGACY_CATALOG_CODES: Readonly<Record<string, string>> = Object.fromEntries([
  ...['SU', 'LG'].flatMap((m) => [
    [`${m}-ZAS-1`, 'GEN-ZAS-1'],
    [`${m}-ZAS-2`, 'GEN-ZAS-2'],
    [`${m}-ZAS-USB`, 'GEN-ZAS-USB'],
    [`${m}-ZAS-IP44`, 'GEN-ZAS-IP44'],
    [`${m}-ZAS-SP`, 'GEN-ZAS-SP'],
    [`${m}-VYP-1`, 'GEN-SP-1'],
    [`${m}-VYP-5`, 'GEN-SP-5'],
    [`${m}-VYP-6`, 'GEN-SP-6'],
    [`${m}-VYP-7`, 'GEN-SP-7'],
    [`${m}-TL`, 'GEN-OVL'],
    [`${m}-STM`, 'GEN-STM'],
    [`${m}-ZAL`, 'GEN-SP-ZAL'],
  ]),
  ...['TL1', 'TL2', 'TL4', 'TL8', 'TERM'].map((k) => [`JUNG-KNX-${k}`, `GEN-KNX-${k}`]),
  ...['TL4', 'DISP', 'PIR', 'PRIT', 'TEP', 'CO2', 'METEO'].map((k) => [
    `MDT-KNX-${k}`,
    `GEN-KNX-${k}`,
  ]),
]);
