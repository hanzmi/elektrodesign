import type { CatalogItem } from '@ed/catalog';
import type { Project } from '@ed/core';
import { searchIndex } from '@ed/electrical';
import type { TFunction } from 'i18next';

/** Objekty projektu s českými názvy druhů; stejné pro Ctrl+K i MCP. */
export const objectIndex = (
  p: Project,
  itemOf: (code: string) => CatalogItem | null | undefined,
  t: TFunction,
) =>
  searchIndex(p, itemOf, {
    unnamed: t('room.unnamed'),
    panelDevice: (k) => t(`panelDevice.kind.${k}`),
    rackDevice: (k) => t(`rack.kind.${k}`),
    unit: (k) => t(`services.kind.${k}`),
    wall: t('search.kind.wall'),
    opening: t('search.kind.opening'),
    cable: t('search.kind.cable'),
    foundation: (k) => t(`search.foundation.${k}`),
    category: (c) => t(`catalog.words.${c}`),
  });
