import {
  type Catalog,
  type CatalogItem,
  DEFAULT_CATALOG_CZ,
  LEGACY_CATALOG_CODES,
  mergeCatalog,
  extraProducts,
} from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import { ledChannelCount, projectCatalogItems } from '@ed/electrical';
import { lastResult } from './lastResult';
import { useProjectStore } from './store';

export const editorCatalog = lastResult(
  (library: CatalogItem[], catalogItems: Project['catalogItems']) => {
    const project = { catalogItems };
    const base = mergeCatalog(DEFAULT_CATALOG_CZ, library);
    const byCode = projectCatalogItems(project, base);
    // staré kódy jen pro zobrazení uložených prvků, v nabídce katalogu nejsou
    const items = [...byCode.values()].filter((i) => !(i.code in LEGACY_CATALOG_CODES));
    return {
      catalog: {
        ...base,
        series: [...base.series, ...extraProducts(project).filter((v) => v.catalog === 'series')],
        items,
      },
      byCode,
    };
  },
);
/** Katalog pro UI: trh CZ + knihovna prohlížeče + vlastní položky projektu (M2 Q4). */
export function useCatalog(): { catalog: Catalog; byCode: Map<string, CatalogItem> } {
  const library = useProjectStore((s) => s.library);
  const items = useProjectStore((s) => s.project.catalogItems);
  return editorCatalog(library, items);
}

/** Kód položky motoru žaluzie pro návrh z oken (výchozí katalog). */
export const BLIND_MOTOR_CODE = 'GEN-ZAL-MOTOR';

/** Typ dat při přetažení položky katalogu do půdorysu. */
export const DEVICE_DRAG_TYPE = 'application/x-ed-catalog-code';

/** Kód položky, která se právě táhne z katalogu (dataTransfer ho během tažení neprozradí). */
export const catalogDrag: { code: string | null } = { code: null };

/** Kolik kanálů LED aktoru prvek zabere (RGB 3, RGBW 4…). */
export const ledChannelsIn =
  (p: Project, byCode: ReadonlyMap<string, CatalogItem>) =>
  (deviceId: Id): number =>
    ledChannelCount(byCode.get(p.devices[deviceId]?.catalogCode ?? '') ?? null);

/** Druh prvku projektu podle katalogu (pro pravidla, která na něm závisí). */
export const categoryIn =
  (p: Project, byCode: ReadonlyMap<string, CatalogItem>) =>
  (deviceId: Id): CatalogItem['category'] | null =>
    byCode.get(p.devices[deviceId]?.catalogCode ?? '')?.category ?? null;
