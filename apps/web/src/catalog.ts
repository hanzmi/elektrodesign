import { type Catalog, type CatalogItem, DEFAULT_CATALOG_CZ, mergeCatalog } from '@ed/catalog';
import { projectCatalogItems } from '@ed/electrical';
import { useMemo } from 'react';
import { useProjectStore } from './store';

/** Katalog pro UI: trh CZ + knihovna prohlížeče + vlastní položky projektu (M2 Q4). */
export function useCatalog(): { catalog: Catalog; byCode: Map<string, CatalogItem> } {
  const library = useProjectStore((s) => s.library);
  const project = useProjectStore((s) => s.project);
  return useMemo(() => {
    const base = mergeCatalog(DEFAULT_CATALOG_CZ, library);
    const byCode = projectCatalogItems(project, base);
    return { catalog: { ...base, items: [...byCode.values()] }, byCode };
  }, [library, project]);
}

/** Kód položky motoru žaluzie pro návrh z oken (výchozí katalog). */
export const BLIND_MOTOR_CODE = 'GEN-ZAL-MOTOR';

/** Typ dat při přetažení položky katalogu do půdorysu. */
export const DEVICE_DRAG_TYPE = 'application/x-ed-catalog-code';
