import type { CatalogItem } from '@ed/catalog';
import type { AnchorPlacement, DeviceMounting, Id, Point, Project } from '@ed/core';
import { snapToOpening, snapToWallFace } from '@ed/geometry';

/** Kategorie, které se vážou na okno (C6). */
export const WINDOW_BOUND_CATEGORIES: readonly CatalogItem['category'][] = [
  'windowContact',
  'blind',
];

export type PlacementProposal =
  | { ok: true; placement: AnchorPlacement; mounting: DeviceMounting; heightMm: number | null }
  /** noWall: nástěnný prvek mimo dosah líce; din: přístroj patří do rozvaděče (M5). */
  | { ok: false; reason: 'noWall' | 'din' };

/**
 * Výchozí výška prvku: z položky katalogu, jinak z nastavení projektu podle kategorie
 * (M2 Q5); strop a podlaha bez výšky. Chybí-li hodnota, je null (TODO – zadá uživatel).
 */
export function defaultHeightMm(
  project: Pick<Project, 'placementDefaults'>,
  item: Pick<CatalogItem, 'category' | 'defaultHeightMm' | 'mounting'>,
): number | null {
  if (item.mounting !== 'wall') return null;
  return item.defaultHeightMm ?? project.placementDefaults.heightsMm[item.category] ?? null;
}

/**
 * Kam prvek z katalogu padne při vložení na bod `at` (C3, C4, C6): nástěnný na nejbližší líc,
 * okenní kontakt a žaluzie k oknu pod kurzorem, stropní a podlahový volně.
 */
export function proposeDevicePlacement(
  project: Project,
  floorId: Id,
  item: CatalogItem,
  at: Point,
  toleranceMm: number,
): PlacementProposal {
  if (item.mounting === 'din') return { ok: false, reason: 'din' };
  if (item.mounting !== 'wall') {
    return {
      ok: true,
      placement: { kind: 'free', x: at.x, y: at.y, rotationDeg: 0 },
      mounting: item.mounting,
      heightMm: null,
    };
  }
  if (WINDOW_BOUND_CATEGORIES.includes(item.category)) {
    const w = snapToOpening(project, floorId, at, toleranceMm);
    if (w) {
      const o = project.openings[w.openingId]!;
      return {
        ok: true,
        placement: { kind: 'opening', openingId: w.openingId, alongMm: w.alongMm, side: w.side },
        mounting: 'wall',
        // motor žaluzie nad oknem (geometrie okna, ne pravidlo); kontakt podle nastavení
        heightMm:
          item.category === 'blind' ? o.sillMm + o.heightMm : defaultHeightMm(project, item),
      };
    }
  }
  const face = snapToWallFace(project, floorId, at, toleranceMm);
  if (!face) return { ok: false, reason: 'noWall' };
  return {
    ok: true,
    placement: { kind: 'wall', wallId: face.wallId, offsetMm: face.offsetMm, side: face.side },
    mounting: 'wall',
    heightMm: defaultHeightMm(project, item),
  };
}
