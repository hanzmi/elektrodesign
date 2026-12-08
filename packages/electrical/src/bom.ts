import {
  type Catalog,
  type CatalogItem,
  LEGACY_CATALOG_CODES,
  catalogItemSchema,
} from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import { resolveDevice } from '@ed/geometry';

/** Řádek soupisu prvků (C8). `item` null = kód, který katalog ani projekt nezná. */
export interface BomDeviceRow {
  code: string;
  item: CatalogItem | null;
  count: number;
}

export interface BomFrameRow {
  /** Počet míst rámečku. */
  slots: number;
  orientation: 'horizontal' | 'vertical';
  /** Výrobce a řada prvního člena (rámeček se objednává k řadě). */
  manufacturer: string | null;
  series: string | null;
  count: number;
}

export interface BomBoxRow {
  boxType: string | null;
  count: number;
}

export interface BillOfMaterials {
  devices: BomDeviceRow[];
  frames: BomFrameRow[];
  boxes: BomBoxRow[];
}

/** Katalog trhu + vlastní položky projektu (vlastní mají přednost). */
export function projectCatalogItems(project: Project, base: Catalog): Map<string, CatalogItem> {
  const map = new Map(base.items.map((i) => [i.code, i]));
  // staré kódy (katalog podle výrobců) ukazují na obecnou položku
  for (const [old, code] of Object.entries(LEGACY_CATALOG_CODES)) {
    const item = map.get(code);
    if (item && !map.has(old)) map.set(old, { ...item, code: old });
  }
  for (const raw of project.catalogItems) {
    const parsed = catalogItemSchema.safeParse(raw);
    if (parsed.success) map.set(parsed.data.code, parsed.data);
  }
  return map;
}

const CATEGORY_ORDER: Record<CatalogItem['category'], number> = {
  socket: 0,
  socket400: 1,
  fixedOutlet: 2,
  switch: 3,
  knxPushbutton: 4,
  luminaire: 5,
  blind: 6,
  windowContact: 7,
  knxSensor: 8,
  panel: 9,
  other: 10,
};

/**
 * Soupis prvků (C8): počty položek, rámečky podle počtu míst a řady, krabice pro nástěnné
 * prvky (jedna na místo; na sádrokartonové stěně krabice do SDK z nastavení projektu).
 * `floorIds` omezí soupis na podlaží; bez něj celý projekt.
 */
export function billOfMaterials(
  project: Project,
  catalog: Catalog,
  floorIds?: readonly Id[],
): BillOfMaterials {
  const items = projectCatalogItems(project, catalog);
  const onFloor = (floorId: Id) => !floorIds || floorIds.includes(floorId);
  const devices = Object.values(project.devices).filter((d) => onFloor(d.floorId));

  const counts = new Map<string, number>();
  for (const d of devices) counts.set(d.catalogCode, (counts.get(d.catalogCode) ?? 0) + 1);
  const deviceRows = [...counts].map(([code, count]) => ({
    code,
    item: items.get(code) ?? null,
    count,
  }));
  deviceRows.sort(
    (a, b) =>
      (a.item ? CATEGORY_ORDER[a.item.category] : 99) -
        (b.item ? CATEGORY_ORDER[b.item.category] : 99) ||
      (a.item?.name ?? a.code).localeCompare(b.item?.name ?? b.code, 'cs') ||
      a.code.localeCompare(b.code),
  );

  const frames = new Map<string, BomFrameRow>();
  for (const a of Object.values(project.assemblies)) {
    if (!onFloor(a.floorId)) continue;
    const first = project.devices[a.members[0]!];
    const item = first ? items.get(first.catalogCode) : undefined;
    const row: BomFrameRow = {
      slots: a.members.reduce(
        (s, m) => s + (items.get(project.devices[m]?.catalogCode ?? '')?.frameSlots ?? 1),
        0,
      ),
      orientation: a.orientation,
      manufacturer: item?.manufacturer ?? null,
      series: item?.series ?? null,
      count: 0,
    };
    const key = JSON.stringify([row.slots, row.orientation, row.manufacturer, row.series]);
    const prev = frames.get(key) ?? row;
    prev.count += 1;
    frames.set(key, prev);
  }

  const boxes = new Map<string | null, number>();
  for (const d of devices) {
    if (d.mounting !== 'wall') continue;
    const item = items.get(d.catalogCode);
    const pose = resolveDevice(project, d)?.pose;
    const wall = pose?.wallId ? project.walls[pose.wallId] : undefined;
    const box =
      item?.boxType ??
      (wall?.type === 'drywall'
        ? project.placementDefaults.drywallBoxType
        : project.placementDefaults.boxType);
    const slots = item?.frameSlots ?? 1;
    boxes.set(box, (boxes.get(box) ?? 0) + slots);
  }

  return {
    devices: deviceRows,
    frames: [...frames.values()].sort(
      (a, b) => a.slots - b.slots || a.orientation.localeCompare(b.orientation),
    ),
    boxes: [...boxes].map(([boxType, count]) => ({ boxType, count })),
  };
}
