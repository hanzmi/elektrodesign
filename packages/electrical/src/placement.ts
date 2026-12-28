import { type Catalog, type CatalogItem, framePitchMm } from '@ed/catalog';
import type { RulesProfile } from '@ed/rules';
import { wallZoneBands } from './routing/zones';
import type { AnchorPlacement, DeviceMounting, Id, Point, Project } from '@ed/core';
import { WINDOW_OR_DOOR, snapToOpening, snapToWallFace } from '@ed/geometry';

/** Kategorie, které se vážou na okno (C6). */
export const WINDOW_BOUND_CATEGORIES: readonly CatalogItem['category'][] = [
  'windowContact',
  'blind',
  'ezsContact',
];

/**
 * Kategorie bez vlastní výchozí výšky v nastavení projektu převezmou výšku příbuzné kategorie
 * (v2 S1 Q64): datová a TV zásuvka jako zásuvka, klávesnice EZS a čtečka jako spínač.
 */
const HEIGHT_FALLBACK: Partial<Record<CatalogItem['category'], CatalogItem['category']>> = {
  dataOutlet: 'socket',
  tvOutlet: 'socket',
  ezsKeypad: 'switch',
  access: 'switch',
};

/** Výchozí výška kategorie z nastavení projektu (s příbuznou kategorií); chybí-li, null. */
export function categoryHeightMm(
  project: Pick<Project, 'placementDefaults'>,
  category: CatalogItem['category'],
): number | null {
  const h = project.placementDefaults.heightsMm;
  const fb = HEIGHT_FALLBACK[category];
  return h[category] ?? (fb ? h[fb] : null) ?? null;
}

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
  return item.defaultHeightMm ?? categoryHeightMm(project, item.category);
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
  zones?: { profile: RulesProfile; snapMm: number },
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
    const ezs = item.category === 'ezsContact';
    const w = ezs
      ? snapToOpening(project, floorId, at, toleranceMm, WINDOW_OR_DOOR)
      : snapToOpening(project, floorId, at, toleranceMm);
    if (w) {
      const o = project.openings[w.openingId]!;
      return {
        ok: true,
        placement: { kind: 'opening', openingId: w.openingId, alongMm: w.alongMm, side: w.side },
        mounting: 'wall',
        // motor žaluzie a kontakt EZS na horní hraně otvoru (geometrie, ne pravidlo); okenní
        // kontakt KNX podle nastavení
        heightMm:
          item.category === 'blind' || ezs ? o.sillMm + o.heightMm : defaultHeightMm(project, item),
      };
    }
  }
  const face = snapToWallFace(project, floorId, at, toleranceMm);
  if (!face) return { ok: false, reason: 'noWall' };
  let offsetMm = face.offsetMm;
  if (zones && FRAME_CATEGORIES.includes(item.category)) {
    const bands = wallZoneBands(project, face.wallId, zones.profile, project.rulesOverrides);
    let best = zones.snapMm;
    for (const { sFrom, sTo } of bands?.vertical ?? []) {
      const candidate = Math.max(sFrom, Math.min(sTo, face.offsetMm));
      const delta = Math.abs(candidate - face.offsetMm);
      if (delta > best) continue;
      if (
        Object.values(project.openings).some(
          (o) => o.wallId === face.wallId && Math.abs(o.offsetMm - candidate) <= o.widthMm / 2,
        )
      )
        continue;
      offsetMm = candidate;
      best = delta;
    }
  }
  return {
    ok: true,
    placement: { kind: 'wall', wallId: face.wallId, offsetMm, side: face.side },
    mounting: 'wall',
    heightMm: defaultHeightMm(project, item),
  };
}

/** Kategorie, které se dávají do vícenásobných rámečků (zásuvky, vypínače, KNX na stěnu). */
export const FRAME_CATEGORIES: readonly CatalogItem['category'][] = [
  'socket',
  'dataOutlet',
  'tvOutlet',
  'switch',
  'knxPushbutton',
  'knxSensor',
];

export type FrameJoinRule =
  | { ok: true; pitchMm: number; maxSlots: number }
  /** category: prvek do rámečku nepatří; series: jiný výrobce nebo řada než rámeček. */
  | { ok: false; reason: 'category' | 'series' };

/**
 * Smí se prvek `item` přidat do rámečku s prvky `members` (slučování přetažením)? Jen nástěnné
 * prvky rámečkových kategorií a jen stejného výrobce a řady; rozteč a počet míst z řady
 * v katalogu (bez řady 71 mm a 5 míst – M2 Q6).
 */
export function frameJoinRule(
  catalog: Pick<Catalog, 'series'>,
  item: CatalogItem,
  members: readonly CatalogItem[],
): FrameJoinRule {
  const fits = (i: CatalogItem) => i.mounting === 'wall' && FRAME_CATEGORIES.includes(i.category);
  if (!fits(item) || members.length === 0 || !members.every(fits)) {
    return { ok: false, reason: 'category' };
  }
  const same = (i: CatalogItem) =>
    i.manufacturer === item.manufacturer && (i.series ?? null) === (item.series ?? null);
  if (!members.every(same)) return { ok: false, reason: 'series' };
  const series = catalog.series.find(
    (s) => s.manufacturer === item.manufacturer && s.name === item.series,
  );
  return {
    ok: true,
    pitchMm: framePitchMm(catalog, members[0]!),
    maxSlots: series?.maxFrameSlots ?? DEFAULT_MAX_FRAME_SLOTS,
  };
}

/** Nejvíc míst v rámečku, když řada v katalogu chybí. */
export const DEFAULT_MAX_FRAME_SLOTS = 5;
