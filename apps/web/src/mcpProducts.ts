import {
  type CatalogItem,
  DEFAULT_CATALOG_CZ,
  catalogItemSchema,
  extraProducts,
  newProduct,
} from '@ed/catalog';
import type { Project } from '@ed/core';
import { type ItemOf, type RoutingOptions, projectCatalogItems } from '@ed/electrical';
import type { z } from 'zod';
import { products } from './editor/masonryProducts';
import { derivedProduct } from './mcpFeatures';
import { cableOptions } from './networkCables';
import { builtins } from './productRows';

/** Založení výrobků přes MCP: společné pro samostatný návrh i pro dávku s jejich instancemi. */

/**
 * Nastavení pro stav uvnitř dávky. Aplikace zná katalog otevřeného projektu, výrobky založené
 * dřívější operací téže dávky v něm ještě nejsou.
 */
export function scopedOptions(opts: RoutingOptions, base: Project, state: Project): RoutingOptions {
  if (state.catalogItems === base.catalogItems) return opts;
  const known = new Set(base.catalogItems);
  const added = projectCatalogItems(
    { catalogItems: state.catalogItems.filter((v) => !known.has(v)) },
    { ...DEFAULT_CATALOG_CZ, items: [] },
  );
  return { ...opts, itemOf: (code) => added.get(code) ?? opts.itemOf(code) };
}

const takenCodes = (p: Project) => new Set([...p.catalogItems, ...builtins].map((v) => v.code));
function claim(seen: Set<string>, itemOf: ItemOf, code: string) {
  if (seen.has(code) || itemOf(code) || Object.hasOwn(Object.prototype, code))
    throw Error('Obsazený nebo rezervovaný kód ' + code);
  seen.add(code);
}

export type NewProduct = z.infer<typeof newProduct>;
/** Ověří, že nové výrobky nemají obsazený kód ani název. */
export function checkNewProducts(p: Project, itemOf: ItemOf, items: readonly NewProduct[]) {
  const seen = takenCodes(p);
  const names = new Set<string>([
    ...products.map((p) => 'block:' + p.name),
    ...[...cableOptions(p, 'data'), ...cableOptions(p, 'coax')].map((n) => 'cable:' + n),
    ...DEFAULT_CATALOG_CZ.series.map((v) => 'series:' + v.manufacturer + ' / ' + v.name),
  ]);
  for (const v of extraProducts(p)) {
    if (v.catalog === 'series') names.add('series:' + v.manufacturer + ' / ' + v.name);
    if (v.catalog === 'block') names.add('block:' + v.name);
  }
  for (const v of items) {
    claim(seen, itemOf, v.code);
    if ('catalog' in v && !['rack', 'din', 'accessory'].includes(v.catalog)) {
      const key =
        v.catalog + ':' + (v.catalog === 'series' ? v.manufacturer + ' / ' + v.name : v.name);
      if (names.has(key)) throw Error('Duplicitní název ' + key);
      names.add(key);
    }
  }
}

/** Výrobky odvozené od vzoru z katalogu; technické parametry se dědí. */
export function deriveProducts(
  p: Project,
  itemOf: ItemOf,
  items: readonly z.infer<typeof derivedProduct>[],
): CatalogItem[] {
  const seen = takenCodes(p);
  return items.map(
    ({
      baseCode,
      code,
      name,
      manufacturer,
      series,
      orderCode,
      priceCzk,
      datasheetUrl,
      poeW,
      speedMbps,
    }) => {
      claim(seen, itemOf, code);
      const base = itemOf(baseCode);
      if (!base) throw Error('Neznámý vzor ' + baseCode);
      if ((poeW !== undefined || speedMbps !== undefined) && !base.lowVoltage)
        throw Error('Vzor ' + baseCode + ' nemá parametry slaboproudu.');
      return catalogItemSchema.parse({
        ...base,
        code,
        name,
        manufacturer: manufacturer ?? null,
        series: series ?? null,
        orderCode: orderCode ?? null,
        priceCzk: priceCzk ?? null,
        datasheetUrl: datasheetUrl ?? null,
        ...(poeW !== undefined || speedMbps !== undefined
          ? {
              lowVoltage: {
                ...base.lowVoltage,
                ...(poeW !== undefined ? { poeW } : {}),
                ...(speedMbps !== undefined ? { speedMbps } : {}),
              },
            }
          : {}),
      });
    },
  );
}

/** Data operace `create product`: celý výrobek, nebo odvození podle `baseCode`. */
export function productItem(p: Project, itemOf: ItemOf, data: Record<string, unknown>) {
  if ('baseCode' in data) return deriveProducts(p, itemOf, [derivedProduct.parse(data)])[0]!;
  const item = newProduct.parse(data);
  checkNewProducts(p, itemOf, [item]);
  return item;
}
