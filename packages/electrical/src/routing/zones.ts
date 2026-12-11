import type { Id, Project } from '@ed/core';
import { distance } from '@ed/geometry';
import { type RulesOverrides, type RulesProfile, ruleParam } from '@ed/rules';

/** Vodorovný pás zóny (výška nad podlahou) a svislý pás (poloha po ose stěny od počátku). */
export interface WallZoneBands {
  horizontal: { zFrom: number; zTo: number }[];
  vertical: { sFrom: number; sTo: number }[];
}

const KEYS = [
  'topFromCeilingMm',
  'topWidthMm',
  'bottomFromFloorMm',
  'bottomWidthMm',
  'verticalFromEdgeMm',
  'verticalWidthMm',
] as const;

/** Parametry `ZONE.WALL`, nebo null, dokud některý chybí (hodnoty z normy se nevymýšlejí). */
export function zoneParams(
  profile: RulesProfile,
  overrides: RulesOverrides,
): Record<(typeof KEYS)[number], number> | null {
  const out = {} as Record<(typeof KEYS)[number], number>;
  for (const k of KEYS) {
    const v = ruleParam(profile, overrides, 'ZONE.WALL', k);
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (k.endsWith('WidthMm') && v === 0))
      return null;
    out[k] = v;
  }
  return out;
}

/**
 * Instalační zóny stěny (SPEC Modul 4, ČSN 33 2130 ed. 4): vodorovné pod stropem a nad podlahou,
 * svislé od konců stěny (rohy) a od hran otvorů. Null = parametry nezadané.
 */
export function wallZoneBands(
  p: Project,
  wallId: Id,
  profile: RulesProfile,
  overrides: RulesOverrides,
): WallZoneBands | null {
  const z = zoneParams(profile, overrides);
  const w = p.walls[wallId];
  if (!z || !w) return null;
  const a = p.wallNodes[w.startNode];
  const b = p.wallNodes[w.endNode];
  const floor = p.floors[w.floorId];
  if (!a || !b || !floor) return null;
  const len = distance(a, b);
  const h = floor.clearHeightMm;
  const horizontal = [
    { zFrom: h - z.topFromCeilingMm - z.topWidthMm, zTo: h - z.topFromCeilingMm },
    { zFrom: z.bottomFromFloorMm, zTo: z.bottomFromFloorMm + z.bottomWidthMm },
  ];
  const d = z.verticalFromEdgeMm;
  const wd = z.verticalWidthMm;
  const vertical: WallZoneBands['vertical'] = [
    { sFrom: d, sTo: d + wd },
    { sFrom: len - d - wd, sTo: len - d },
  ];
  const openings = Object.values(p.openings)
    .filter((o) => o.wallId === wallId)
    .sort((x, y) => x.offsetMm - y.offsetMm || x.id.localeCompare(y.id));
  for (const o of openings) {
    const l = o.offsetMm - o.widthMm / 2;
    const r = o.offsetMm + o.widthMm / 2;
    vertical.push({ sFrom: l - d - wd, sTo: l - d }, { sFrom: r + d, sTo: r + d + wd });
  }
  return {
    horizontal,
    vertical: vertical
      .map((v) => ({ sFrom: Math.max(0, v.sFrom), sTo: Math.min(len, v.sTo) }))
      .filter((v) => v.sTo > v.sFrom),
  };
}

/** Leží svislý úsek v poloze `s` po stěně v některé svislé zóně? Bez zón vždy ano. */
export function inVerticalZone(bands: WallZoneBands | null, s: number): boolean {
  if (!bands) return true;
  return bands.vertical.some((v) => s >= v.sFrom - 0.5 && s <= v.sTo + 0.5);
}

/** Historická předvolba pro ruční volbu, nikoliv výchozí hodnoty ed. 4.
 * https://www.elektroprumysl.cz/elektroinstalace/zony-umisteni-vedeni-elektrickych-rozvodu-dle-csn-33-2130-ed-3
 */
export const legacyWallZones = {
  topFromCeilingMm: 150,
  topWidthMm: 300,
  bottomFromFloorMm: 150,
  bottomWidthMm: 300,
  verticalFromEdgeMm: 100,
  verticalWidthMm: 200,
} as const;
