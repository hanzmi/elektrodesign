import type { Id } from '@ed/core';
import type { ImportPanelPayload, ImportedDeviceData } from '@ed/electrical';
import type { BreakerPoles, ParsedCable } from './values';
import type { PanelImport } from './parse';

/** Počet pólů přístroje podle zápisu ve výkresu (`1+N` = dvoupólový modul). */
const POLES: Record<BreakerPoles, number> = { '1': 1, '1+N': 2, '2': 2, '3': 3, '3+N': 4, '4': 4 };

export const cableText = (c: ParsedCable) =>
  `${c.type} ${c.cores}x${String(c.crossSectionMm2).replace('.', ',')}`;

/**
 * Výsledek rozpoznání výkresu → data příkazu `importPanel` (M7a). Hlavní vypínač, SPD, chrániče
 * a vývody s jističem; rezerva bez jističe a vývod bez přístroje se přeskočí. Nic se nedomýšlí:
 * co výkres neuvádí, zůstane nezadané.
 */
export function panelImportToPayload(imp: PanelImport, panelId: Id): ImportPanelPayload {
  const devices: ImportedDeviceData[] = [];
  const { mainSwitch, spd, enclosure } = imp.panel;
  if (mainSwitch)
    devices.push({
      label: mainSwitch.designation,
      kind: 'mainSwitch',
      ratedCurrentA: mainSwitch.ratedA,
      poles: mainSwitch.poles,
      reason: 'hlavní vypínač z výkresu',
    });
  if (spd)
    devices.push({
      label: 'FV01',
      kind: 'spd',
      note: `SPD typ ${spd.type}`,
      reason: 'přepěťová ochrana z výkresu (označení doplněno)',
    });
  for (const r of imp.rcds)
    devices.push({
      label: r.designation,
      kind: 'rcd',
      ratedCurrentA: r.ratedA,
      poles: r.poles,
      residualMa: r.residualMa,
      rcdType: r.type,
      reason: `chránič z výkresu, vývody ${r.outputs.join(', ') || '–'}`,
    });
  for (const o of imp.outputs) {
    if (!o.breaker) continue;
    const rcbo = typeof o.rcd === 'object' && o.rcd !== null ? o.rcd : null;
    devices.push({
      label: o.designation,
      kind: rcbo ? 'rcbo' : 'breaker',
      characteristic: o.breaker.curve,
      ratedCurrentA: o.breaker.ratedA,
      poles: POLES[o.breaker.poles],
      breakingKa: o.breaker.breakingKa ?? null,
      ...(rcbo ? { residualMa: rcbo.residualMa, rcdType: rcbo.type } : {}),
      rcdLabel: typeof o.rcd === 'string' ? o.rcd : null,
      description: o.description,
      feederCable: o.cable ? cableText(o.cable) : null,
      note: o.note ?? null,
      reason: o.number ? `vývod ${o.number} z výkresu` : 'vývod z výkresu',
    });
  }
  return {
    panelId,
    enclosure: {
      manufacturer: enclosure.manufacturer,
      type: enclosure.type,
      mounting: enclosure.mounting,
      dimensionsMm: enclosure.dimensionsMm,
      ip: enclosure.ip,
      maxCurrentA: enclosure.maxCurrentA,
      modulesExtra: enclosure.modulesExtra,
      reserveNotes: enclosure.reserveNotes,
    },
    devices,
  };
}
