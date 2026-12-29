import type { Command, Id, Project } from '@ed/core';
import type { CatalogItem } from '@ed/catalog';
import { updateDevice } from '@ed/geometry';
import {
  connectToDeviceRule,
  connectToPanelDeviceRule,
  isExtraLowVoltage,
  ledChannelCount,
} from './connections';
import type { ItemOf } from './led';
import { ledVoltages } from './switch-wiring';

/** Proč výrobek na prvek použít nejde. */
export const SWAP_REFUSALS = [
  'locked',
  'same',
  'category',
  'mounting',
  'frame',
  'keys',
  'links',
] as const;
export type SwapRefusal = (typeof SWAP_REFUSALS)[number];

/** Pásky mají vlastní výměnu (`planStripSwap`), rozvaděče a racky nejsou jen výrobek. */
export const isSwappable = (item: CatalogItem | null) =>
  !!item &&
  item.category !== 'panel' &&
  item.category !== 'rack' &&
  !(item.led?.role === 'strip' && isExtraLowVoltage(item));

/** Jde výrobek nabídnout místo jiného: stejný druh prvku a stejná úloha v LED osvětlení. */
export const sameUse = (a: CatalogItem, b: CatalogItem) =>
  a.category === b.category && a.led?.role === b.led?.role && isSwappable(b);

/** Hodnoty prvku zadané v projektu, které výměna výrobku nemění. */
export const SWAP_KEEPS = ['label', 'heightMm', 'light', 'socketLoad', 'supplyW'] as const;

export interface DeviceSwap {
  refusal: SwapRefusal | null;
  command: Command | null;
  /** Vlastní hodnoty prvku, které zůstanou. */
  kept: (typeof SWAP_KEEPS)[number][];
}

/**
 * Změna výrobku použitého prvku. Poloha, označení, zapojení i vlastní hodnoty zůstávají; výrobek,
 * který by některé z nich porušil, se nepoužije a řekne proč.
 */
export function planDeviceSwap(p: Project, itemOf: ItemOf, id: Id, code: string): DeviceSwap {
  const d = p.devices[id];
  const kept = SWAP_KEEPS.filter((k) => d?.[k] != null && d[k] !== '');
  const no = (refusal: SwapRefusal): DeviceSwap => ({ refusal, command: null, kept });
  if (!d || d.locked) return no('locked');
  if (d.catalogCode === code) return no('same');
  const from = itemOf(d.catalogCode);
  const to = itemOf(code);
  if (!from || !to || !isSwappable(from) || !sameUse(from, to)) return no('category');
  if (from.mounting !== to.mounting) return no('mounting');
  if (d.placement.kind === 'assembly' && from.frameSlots !== to.frameSlots) return no('frame');
  const keys = to.knx?.channels ?? null;
  if (
    keys !== null &&
    Object.values(p.controlLinks).some((l) => l.controllerId === id && (l.binding?.key ?? 0) > keys)
  )
    return no('keys');

  const next: Project = {
    ...p,
    devices: { ...p.devices, [id]: { ...d, catalogCode: code } },
  };
  const at = (x: Project, other: Id) => itemOf(x.devices[other]?.catalogCode ?? '');
  // vadí jen spojení, které výměnou přestane vyhovovat
  const broken = Object.values(p.connections).some((c) => {
    if (c.to.kind === 'device') {
      const target = c.to.deviceId;
      if (c.deviceId !== id && target !== id) return false;
      const ok = (x: Project) =>
        connectToDeviceRule(at(x, c.deviceId), at(x, target)).ok &&
        ledVoltages(x, itemOf, c.deviceId, target).size <= 1;
      return ok(p) && !ok(next);
    }
    if (c.deviceId !== id) return false;
    const pd = p.panelDevices[c.to.panelDeviceId];
    return (
      !!pd &&
      ((connectToPanelDeviceRule(from, pd).ok && !connectToPanelDeviceRule(to, pd).ok) ||
        ledChannelCount(from) !== ledChannelCount(to))
    );
  });
  if (broken) return no('links');
  return { refusal: null, command: updateDevice({ id, catalogCode: code }), kept };
}
