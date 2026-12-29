import {
  DIN_PRODUCTS,
  PANEL_ACCESSORIES,
  extraProducts,
  textMatcher,
  type CatalogItem,
} from '@ed/catalog';
import type { Project } from '@ed/core';
import { unifiModels } from '@ed/lowvoltage';
import { products } from './editor/masonryProducts';
import { DATA_CABLE_TYPES, COAX_CABLE_TYPES } from './networkCables';
const slug = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '-');
/** Kód tvárnice: vlastní položka má svůj, vestavěná podle názvu. */
export const blockCode = (v: { name: string; code?: string }) => v.code ?? 'BLOCK-' + slug(v.name);
export const builtins = [
  ...products.map((p) => ({
    ...p,
    catalog: 'block',
    code: blockCode(p),
    datasheetUrl: p.url,
  })),
  ...[...DATA_CABLE_TYPES, ...COAX_CABLE_TYPES].map((name) => ({
    name,
    code: 'CABLE-' + slug(name),
    catalog: 'cable',
    type: DATA_CABLE_TYPES.includes(name) ? 'data' : 'coax',
  })),
  ...unifiModels.map((m) => ({
    ...m,
    catalog: 'rack',
    name: m.code,
    orderCode: m.code,
  })),
  ...DIN_PRODUCTS,
  ...PANEL_ACCESSORIES,
];
export function productRows(p: Project, items: CatalogItem[], search = '', catalog?: string) {
  const match = textMatcher(search);
  const rows = [
    ...builtins,
    ...items.map((i) => ({ ...i, catalog: i.led ? 'led' : 'electrical' })),
    ...extraProducts(p),
  ];
  return rows
    .map((v) => {
      const { code } = v;
      const name = v.name ?? code;
      const unit = v.catalog === 'cable' || ('led' in v && v.led?.role === 'strip') ? 'm' : 'ks';
      return {
        code,
        name,
        catalog: v.catalog,
        unit,
        manufacturer: 'manufacturer' in v ? (v.manufacturer ?? null) : null,
        orderCode: 'orderCode' in v ? (v.orderCode ?? null) : null,
        priceCzk: 'priceCzk' in v ? (v.priceCzk ?? null) : null,
        sourceUrl: 'sourceUrl' in v ? (v.sourceUrl ?? null) : null,
        datasheetUrl:
          ('datasheetUrl' in v ? v.datasheetUrl : null) ?? ('url' in v ? v.url : null) ?? null,
        parameters: v,
      };
    })
    .filter(
      (r) =>
        (!catalog || r.catalog === catalog) && match([r.name, r.code, r.manufacturer, r.orderCode]),
    );
}
