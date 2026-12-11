import type { Id, LinePhase } from '@ed/core';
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
  // Fáze: počet z pólů výkresu; konkrétní fázi 1F/2F výkres neuvádí (jen „rozdělit rovnoměrně“),
  // proto se navrhne střídáním L1 → L2 → L3 v pořadí výkresu a označí v důvodu (ke kontrole).
  const PH: LinePhase[] = ['L1', 'L2', 'L3'];
  let next = 0;
  const take = (n: 1 | 2): LinePhase[] => {
    const r = Array.from({ length: n }, (_, k) => PH[(next + k) % 3]!).sort();
    next += n;
    return r;
  };
  const PROPOSED = '; fáze navržena (výkres ji neuvádí)';
  const rcdPhases = new Map<string, LinePhase[]>();
  const { mainSwitch, spd, enclosure } = imp.panel;
  if (mainSwitch)
    devices.push({
      label: mainSwitch.designation,
      kind: 'mainSwitch',
      ratedCurrentA: mainSwitch.ratedA,
      poles: mainSwitch.poles,
      ...(mainSwitch.poles !== null && mainSwitch.poles >= 3 ? { phases: [...PH] } : {}),
      reason: 'hlavní vypínač z výkresu',
    });
  if (spd)
    devices.push({
      label: 'FV01',
      kind: 'spd',
      note: `SPD typ ${spd.type}`,
      reason: 'přepěťová ochrana z výkresu (označení doplněno)',
    });
  for (const r of imp.rcds) {
    const one = r.poles !== null && r.poles <= 2;
    const phases = r.poles === null ? null : one ? take(1) : [...PH];
    if (phases) rcdPhases.set(r.designation, phases);
    devices.push({
      label: r.designation,
      kind: 'rcd',
      ratedCurrentA: r.ratedA,
      poles: r.poles,
      ...(phases ? { phases } : {}),
      residualMa: r.residualMa,
      rcdType: r.type,
      reason: `chránič z výkresu, vývody ${r.outputs.join(', ') || '–'}${one ? PROPOSED : ''}`,
    });
  }
  for (const o of imp.outputs) {
    if (!o.breaker) continue;
    const rcbo = typeof o.rcd === 'object' && o.rcd !== null ? o.rcd : null;
    const bp = o.breaker.poles;
    const underRcd = typeof o.rcd === 'string' ? rcdPhases.get(o.rcd) : undefined;
    let phases: LinePhase[];
    let proposed = false;
    if (bp === '3' || bp === '3+N' || bp === '4') phases = [...PH];
    else if (underRcd?.length === 1) phases = [...underRcd];
    else {
      phases = take(bp === '2' ? 2 : 1);
      proposed = true;
    }
    devices.push({
      label: o.designation,
      kind: rcbo ? 'rcbo' : 'breaker',
      characteristic: o.breaker.curve,
      ratedCurrentA: o.breaker.ratedA,
      poles: POLES[bp],
      phases,
      breakingKa: o.breaker.breakingKa ?? null,
      ...(rcbo ? { residualMa: rcbo.residualMa, rcdType: rcbo.type } : {}),
      rcdLabel: typeof o.rcd === 'string' ? o.rcd : null,
      description: o.description,
      feederCable: o.cable ? cableText(o.cable) : null,
      note: o.note ?? null,
      reason:
        (o.number ? `vývod ${o.number} z výkresu` : 'vývod z výkresu') + (proposed ? PROPOSED : ''),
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
