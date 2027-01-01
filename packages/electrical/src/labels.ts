import type { Id, PanelDevice, PanelDeviceKind, Project } from '@ed/core';

/** Předpony označení (česká praxe / písmena IEC 81346); uživatel je může přepsat. */
const PREFIX: Record<PanelDeviceKind, string> = {
  rcd: 'FI',
  breaker: 'FA',
  rcbo: 'FA',
  knxActuator: 'AK',
  mainSwitch: 'Q',
  spd: 'FV',
  contactor: 'KM',
  relay: 'K',
  meter: 'P',
  knxPsu: 'G',
  knxBinaryInput: 'BI',
  knxIp: 'IP',
  terminalN: 'XN',
  terminalPe: 'XPE',
  terminalBlock: 'X',
  fuseSwitch: 'FU',
  afdd: 'AFD',
  timer: 'KT',
  voltageRelay: 'KU',
  socketDin: 'XC',
  transformer: 'T',
  dcSupply: 'GD',
  knxCoupler: 'LK',
  knxUsb: 'USB',
  knxLogic: 'LM',
  knxGateway: 'GW',
};

/** Další volné označení s předponou (FA01, FA02…, AK1…), aby šel přístroj hned rozlišit. */
export function nextPanelDeviceLabel(
  p: Project,
  panelId: Id,
  kind: PanelDeviceKind,
  taken: Iterable<string> = [],
): string {
  const prefix = PREFIX[kind];
  const used = new Set([
    ...Object.values(p.panelDevices)
      .filter((d) => d.panelId === panelId)
      .map((d) => d.label),
    ...taken,
  ]);
  const width = kind === 'knxActuator' ? 1 : 2;
  for (let n = 1; ; n++) {
    const label = `${prefix}${String(n).padStart(width, '0')}`;
    if (!used.has(label)) return label;
  }
}

/** Označení kopie přístroje: další volné číslo za původním (FA09 → FA10), jinak výchozí. */
export function copyPanelDeviceLabel(p: Project, source: PanelDevice): string {
  const m = /^(.*?)(\d+)$/.exec(source.label);
  if (!m) return nextPanelDeviceLabel(p, source.panelId, source.kind);
  const used = new Set(
    Object.values(p.panelDevices)
      .filter((d) => d.panelId === source.panelId)
      .map((d) => d.label),
  );
  for (let n = Number(m[2]) + 1; ; n++) {
    const label = `${m[1]}${String(n).padStart(m[2]!.length, '0')}`;
    if (!used.has(label)) return label;
  }
}

/** Výchozí označení nového rozvaděče: RP, pak R2, R3… (uživatel přepíše). */
export const nextPanelLabel = (p: Project): string =>
  freePanelLabel(new Set(Object.values(p.panels).map((x) => x.label)));

export function freePanelLabel(used: ReadonlySet<string>): string {
  if (!used.has('RP')) return 'RP';
  for (let n = 2; ; n++) if (!used.has(`R${n}`)) return `R${n}`;
}
