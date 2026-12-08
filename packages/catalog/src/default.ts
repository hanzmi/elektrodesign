import cz from '../data/cz.json';
import { type Catalog, type CatalogItem, catalogSchema } from './schema';

/**
 * Výchozí katalog pro ČR (data/cz.json): obecné typy prvků bez výrobců, objednacích kódů a cen
 * (M2 Q2); značky podle české výkresové praxe.
 */
export const DEFAULT_CATALOG_CZ: Catalog = catalogSchema.parse(cz);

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
