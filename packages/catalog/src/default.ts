import cz from '../data/cz.json';
import { type Catalog, type CatalogItem, catalogSchema } from './schema';

const base = catalogSchema.parse(cz);
function unifi(
  code: string,
  slug: string,
  w: number,
  speedMbps: number,
  interfaceName: string,
  mounting: 'wall' | 'ceiling',
) {
  const camera = code.startsWith('UVC');
  const generic = base.items.find((i) => i.code === (camera ? 'GEN-KAM' : 'GEN-AP'))!;
  return {
    ...generic,
    code,
    orderCode: code,
    manufacturer: 'Ubiquiti',
    series: 'UniFi',
    mounting,
    name: 'Ubiquiti UniFi ' + code + ' · ' + interfaceName + ' · ' + w + ' W',
    lowVoltage: { ...generic.lowVoltage!, poeW: w, speedMbps },
    datasheetUrl:
      'https://techspecs.ui.com/unifi/' + (camera ? 'cameras-nvrs' : 'wifi') + '/' + slug,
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
