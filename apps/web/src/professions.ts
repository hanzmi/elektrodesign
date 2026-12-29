import { create } from 'zustand';
import type { RouteDiscipline, UnitKind } from '@ed/core';
import type { Tool, ToolSettings } from './store';

export const PROFESSIONS = ['plan', 'wiring', 'water', 'heating', 'ventilation'] as const;
export type Profession = (typeof PROFESSIONS)[number];

export function unitProfession(kind: UnitKind): Profession {
  switch (kind) {
    case 'manifold':
      return 'heating';
    case 'ahu':
    case 'supplyVent':
    case 'extractVent':
    case 'outdoorGrille':
    case 'exhaustGrille':
      return 'ventilation';
    case 'airRod':
    case 'earthRod':
    case 'testJoint':
      return 'wiring';
    default:
      return 'water';
  }
}

export function routeProfession(d?: RouteDiscipline): Profession {
  switch (d) {
    case 'water':
    case 'waste':
      return 'water';
    case 'ventilation':
      return 'ventilation';
    case 'heating':
    case 'gas':
      return 'heating';
    default:
      return 'wiring';
  }
}

export function toolProfession(tool: Tool, settings: ToolSettings): Profession | undefined {
  switch (tool) {
    case 'service':
      return unitProfession(settings.unitKind);
    case 'route':
      return routeProfession(settings.routePipe?.discipline);
    case 'riser':
    case 'device':
      return 'wiring';
    case 'wall':
    case 'opening':
    case 'room':
    case 'equipment':
    case 'protect':
      return 'plan';
    default:
      return undefined;
  }
}

// Nastavení nového tahu, nikdy úprava trasy uložené v projektu.
export function professionDefaults(
  area: Profession,
  settings: ToolSettings,
): Partial<ToolSettings> {
  const update: Partial<ToolSettings> = {};
  if (area === 'plan') return update;
  if (area !== 'wiring' && unitProfession(settings.unitKind) !== area)
    update.unitKind =
      area === 'heating' ? 'manifold' : area === 'water' ? 'waterInlet' : 'supplyVent';
  if (
    routeProfession(settings.routePipe?.discipline) !== area ||
    (area === 'wiring' && settings.routePipe)
  ) {
    update.routePipe =
      area === 'water'
        ? { discipline: 'water', medium: 'cold' }
        : area === 'ventilation'
          ? { discipline: 'ventilation', medium: 'supplyAir' }
          : area === 'heating'
            ? { discipline: 'heating', medium: null }
            : null;
    update.routeTargetId = null;
  }
  return update;
}

export const MODULES = [...PROFESSIONS, 'budget', 'site'] as const;
export type ModuleId = (typeof MODULES)[number];
const KEY = 'ed.disabledModules';
export function readDisabled(raw: string | null): ModuleId[] {
  try {
    const data: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(data)) return MODULES.filter((m) => data.includes(m));
  } catch {
    /* Neplatná volba nezablokuje vstup do editoru. */
  }
  return [];
}
function loadDisabled() {
  try {
    return readDisabled(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}
export const useModules = create<{ disabled: ModuleId[]; active: Profession; saved: boolean }>(
  () => ({
    disabled: loadDisabled(),
    active: 'plan',
    saved: true,
  }),
);
export function setDisabled(disabled: ModuleId[]) {
  let saved = true;
  try {
    localStorage.setItem(KEY, JSON.stringify(disabled));
  } catch {
    saved = false;
  }
  useModules.setState({ disabled, saved });
}
export function useEnabled(id: ModuleId) {
  return useModules((s) => !s.disabled.includes(id));
}
