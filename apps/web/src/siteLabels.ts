import { type Id, type Project, isId } from '@ed/core';
import { type Vec2, placeAt, resolveDevice } from '@ed/geometry';
import type { Selection } from './store';

const PARAM = 'prvek';
/** Adresa ve štítku: jen ID prvku, žádný údaj o stavbě. */
export const labelUrl = (origin: string, id: Id) => `${origin}/?${PARAM}=${id}`;

export interface LabelTarget {
  selection: NonNullable<Selection>;
  floorId: Id;
  point: Vec2 | null;
}
/** Prvek ze štítku; null = adresa žádný štítek nemá, missing = v této stavbě není. */
export function findLabel(p: Project, search: string): LabelTarget | 'missing' | null {
  const id = new URLSearchParams(search).get(PARAM);
  if (id === null) return null;
  if (!isId(id)) return 'missing';
  const device = p.devices[id];
  if (device)
    return {
      selection: { kind: 'device', id },
      floorId: device.floorId,
      point: resolveDevice(p, device)?.pose ?? null,
    };
  const unit = p.units[id];
  return unit
    ? { selection: { kind: 'unit', id }, floorId: unit.floorId, point: { x: unit.x, y: unit.y } }
    : 'missing';
}

/** Místo prvku pro fotky a kontroly: stěna, na které je, jinak místnost. */
export function recordPlace(p: Project, floorId: Id, point: Vec2, wallId?: Id) {
  if (wallId) return { wallId };
  const { roomId } = placeAt(p, floorId, point);
  return roomId ? { roomId } : null;
}
