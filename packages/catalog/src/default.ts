import cz from '../data/cz.json';
import { type Catalog, type CatalogItem, catalogSchema } from './schema';

/** Výchozí katalog pro ČR (data/cz.json, M2 Q2: typové položky bez objednacích kódů a cen). */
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
