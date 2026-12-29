import type { Command, Device, Id, Project } from '@ed/core';
import {
  applies,
  frameFeed,
  groupFor,
  hitsZone,
  resolvePlacement,
  updateAssembly,
  updateDevice,
} from '@ed/geometry';
import { isPowered } from './connections';
import { type BulkField, BULK_FIELDS } from './bulk-fields';
import { type SwapRefusal, isSwappable, planDeviceSwap } from './device-swap';
import type { ItemOf } from './led';
import { setDeviceInstallMode } from './wiring-commands';

/** Zadané hodnoty; vynechaná vlastnost se nemění, null ji vrátí na výchozí. */
export type BulkValues = {
  [K in BulkField]?: K extends 'heightMm' | 'catalogCode'
    ? Device[K]
    : Exclude<Device[K], undefined> | null;
};
export type BulkRefusal = SwapRefusal | 'field' | 'framePart' | 'frameLocked' | 'height' | 'zone';

const frameOf = (p: Project, d: Device) =>
  d.placement.kind === 'assembly' ? p.assemblies[d.placement.assemblyId] : undefined;

/** Má u prvku vlastnost smysl? */
export function bulkFits(itemOf: ItemOf, d: Device, field: BulkField): boolean {
  const item = itemOf(d.catalogCode);
  switch (field) {
    case 'heightMm':
      return d.mounting === 'wall';
    case 'cableEntry':
      return true;
    case 'installMode':
      return isPowered(item ?? null);
    case 'socketLoad':
      return item?.category === 'socket';
    case 'light':
      return item?.category === 'luminaire' && !item.led;
    case 'catalogCode':
      return isSwappable(item ?? null);
  }
}

/** Současná hodnota; výška a přívod v rámečku patří celému rámečku. */
export function bulkValue<K extends BulkField>(
  p: Project,
  d: Device,
  field: K,
): NonNullable<BulkValues[K]> | null;
export function bulkValue(p: Project, d: Device, field: BulkField) {
  if (field === 'heightMm') return frameOf(p, d)?.heightMm ?? d.heightMm;
  if (field === 'cableEntry') return frameFeed(p, d.id).entry;
  return d[field] ?? null;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export interface BulkSummary {
  kinds: { code: string; count: number }[];
  floors: Id[];
  /** Rámečky dotčené výběrem: kolik jejich pozic je vybraných. */
  frames: { id: Id; selected: number; members: Id[] }[];
  locked: Id[];
  /** Kolika prvků se vlastnost týká a jaké mají hodnoty; víc hodnot = různé. */
  fields: { field: BulkField; count: number; values: unknown[] }[];
}
/** Rozsah výběru a společné vlastnosti. */
export function bulkSummary(p: Project, itemOf: ItemOf, ids: readonly Id[]): BulkSummary {
  const devices = [...new Set(ids)].flatMap((id) => p.devices[id] ?? []);
  const kinds = new Map<string, number>();
  const frames = new Map<Id, number>();
  for (const d of devices) {
    kinds.set(d.catalogCode, (kinds.get(d.catalogCode) ?? 0) + 1);
    const frame = frameOf(p, d);
    if (frame) frames.set(frame.id, (frames.get(frame.id) ?? 0) + 1);
  }
  return {
    kinds: [...kinds].map(([code, count]) => ({ code, count })),
    floors: [...new Set(devices.map((d) => d.floorId))],
    frames: [...frames].map(([id, selected]) => ({
      id,
      selected,
      members: p.assemblies[id]!.members,
    })),
    locked: devices.filter((d) => d.locked).map((d) => d.id),
    fields: BULK_FIELDS.flatMap((field) => {
      const fit = devices.filter((d) => bulkFits(itemOf, d, field));
      if (!fit.length) return [];
      const values = new Map(
        fit.map((d) => bulkValue(p, d, field)).map((v) => [JSON.stringify(v), v]),
      );
      return [{ field, count: fit.length, values: [...values.values()] }];
    }),
  };
}

export interface BulkRow {
  id: Id;
  changes: { field: BulkField; from: unknown; to: unknown }[];
  /** Proč prvek zadání nesplní; dokud ve výběru je, dávka se neprovede. */
  refusal: { field: BulkField | null; reason: BulkRefusal } | null;
}
export interface BulkPlan {
  rows: BulkRow[];
  /** Prvky, které se změní. */
  changed: Id[];
  /** Prvky, kvůli kterým dávka provést nejde. */
  refused: Id[];
  /** Prázdné, dokud něco nejde použít: dávka je celá, nebo žádná. */
  commands: Command[];
}

/**
 * Nastaví vlastnosti více prvkům najednou. Stejný výpočet pro editor i MCP. Nic neprovede jen
 * zčásti: nepoužitelný nebo zamčený prvek vrátí důvod a příkazy jsou prázdné.
 */
export function planBulk(
  p: Project,
  itemOf: ItemOf,
  ids: readonly Id[],
  values: BulkValues,
): BulkPlan {
  const chosen = new Set(ids.filter((id) => p.devices[id]));
  const fields = BULK_FIELDS.filter((f) => values[f] !== undefined);
  const commands: Command[] = [];
  const frames = new Set<string>();
  /** Výměna výrobku počítá s už vyměněnými prvky téže dávky. */
  let swapped = p;
  const rows = [...chosen].map((id): BulkRow => {
    const d = p.devices[id]!;
    const frame = frameOf(p, d);
    const changes: BulkRow['changes'] = [];
    let refusal: BulkRow['refusal'] = null;
    const refuse = (field: BulkField | null, reason: BulkRefusal) => {
      refusal ??= { field, reason };
    };
    for (const field of fields) {
      const to = values[field];
      if (!bulkFits(itemOf, d, field)) {
        refuse(field, 'field');
        continue;
      }
      const from = bulkValue(p, d, field);
      if (same(from, to)) continue;
      changes.push({ field, from, to });
      if (d.locked) refuse(null, 'locked');
      const shared =
        frame &&
        (field === 'heightMm' || (field === 'cableEntry' && frame.placement.kind === 'wall'));
      if (shared) {
        if (frame.members.some((m) => !chosen.has(m))) refuse(field, 'framePart');
        else if (frame.members.some((m) => p.devices[m]?.locked)) refuse(field, 'frameLocked');
      }
      const once = `${field} ${frame?.id}`;
      const first = !shared || !frames.has(once);
      if (shared) frames.add(once);
      if (field === 'heightMm') {
        const reason = heightRefusal(p, itemOf, d, values.heightMm ?? null);
        if (reason) refuse(field, reason);
        if (!first) continue;
        const heightMm = values.heightMm ?? null;
        commands.push(
          frame ? updateAssembly({ id: frame.id, heightMm }) : updateDevice({ id, heightMm }),
        );
      } else if (field === 'cableEntry') {
        if (first) commands.push(updateDevice({ id, cableEntry: values.cableEntry ?? null }));
      } else if (field === 'installMode')
        commands.push(setDeviceInstallMode({ deviceId: id, mode: values.installMode ?? null }));
      else if (field === 'socketLoad')
        commands.push(updateDevice({ id, socketLoad: values.socketLoad ?? null }));
      else if (field === 'light') {
        if (values.light) commands.push(updateDevice({ id, light: values.light }));
      } else {
        const swap = planDeviceSwap(swapped, itemOf, id, values.catalogCode!);
        if (!swap.command) refuse(field, swap.refusal!);
        else {
          commands.push(swap.command);
          const next = { ...swapped.devices[id]!, catalogCode: values.catalogCode! };
          swapped = { ...swapped, devices: { ...swapped.devices, [id]: next } };
        }
      }
    }
    return { id, changes, refusal };
  });
  const refused = rows.filter((r) => r.refusal).map((r) => r.id);
  return {
    rows,
    changed: rows.filter((r) => r.changes.length && !r.refusal).map((r) => r.id),
    refused,
    commands: refused.length ? [] : commands,
  };
}

function heightRefusal(
  p: Project,
  itemOf: ItemOf,
  d: Device,
  height: number | null,
): BulkRefusal | null {
  if (height === null) return 'height';
  const frame = frameOf(p, d);
  const place = frame?.placement ?? d.placement;
  const wallId =
    place.kind === 'wall'
      ? place.wallId
      : place.kind === 'opening'
        ? p.openings[place.openingId]?.wallId
        : undefined;
  const limit = Math.min(
    p.floors[d.floorId]!.clearHeightMm,
    (wallId && p.walls[wallId]?.heightMm) ?? Infinity,
  );
  // svislý rámeček má výšku ve středu
  const i = frame?.members.indexOf(d.id) ?? 0;
  const own =
    frame?.orientation === 'vertical'
      ? height + ((frame.members.length - 1) / 2 - i) * frame.pitchMm
      : height;
  if (!Number.isFinite(own) || own <= 0 || own > limit) return 'height';
  const pose = resolvePlacement(p, place.kind === 'assembly' ? frame!.placement : place);
  if (!pose) return null;
  const target = groupFor(itemOf(d.catalogCode)?.category ?? 'other');
  return Object.values(p.protectionZones).some(
    (z) => z.floorId === d.floorId && applies(z, target) && hitsZone(z, pose, pose, own),
  )
    ? 'zone'
    : null;
}

/** Přenositelné vlastnosti prvku pro vložení jinam. */
export function bulkSource(p: Project, itemOf: ItemOf, id: Id): BulkValues {
  const d = p.devices[id];
  if (!d) return {};
  const out: Record<string, unknown> = {};
  for (const field of BULK_FIELDS) {
    if (!bulkFits(itemOf, d, field)) continue;
    const value = bulkValue(p, d, field);
    // bez výšky nebo vlastního svícení není co přenést
    if (value === null && (field === 'heightMm' || field === 'light')) continue;
    out[field] = value;
  }
  return structuredClone(out) as BulkValues;
}
