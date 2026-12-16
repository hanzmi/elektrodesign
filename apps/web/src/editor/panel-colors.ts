import type { PanelDeviceKind } from '@ed/core';

/** Barvy přístrojů podle druhu – společné pro čelní pohled a 3D. */
export const KIND_COLOR: Partial<Record<PanelDeviceKind, string>> = {
  rcd: '#dbeafe',
  rcbo: '#e0e7ff',
  breaker: '#f1f5f9',
  mainSwitch: '#fee2e2',
  spd: '#fef3c7',
  meter: '#ecfccb',
  knxPsu: '#dcfce7',
  knxIp: '#dcfce7',
  knxActuator: '#dcfce7',
  knxBinaryInput: '#dcfce7',
  knxCoupler: '#dcfce7',
  knxUsb: '#dcfce7',
  knxLogic: '#dcfce7',
  knxGateway: '#dcfce7',
  afdd: '#e0e7ff',
  dcSupply: '#ffedd5',
  transformer: '#ffedd5',
  terminalN: '#e0f2fe',
  terminalPe: '#d9f99d',
  terminalBlock: '#f5f5f4',
};

export const DEFAULT_DEVICE_COLOR = '#f8fafc';

/** Barvy žil podle ČSN EN 60445: L1 hnědá, L2 černá, L3 šedá, N modrá, PE zelená. */
const CORE_COLOR: Record<string, string> = {
  L: '#8b4513',
  L1: '#8b4513',
  BN: '#8b4513',
  L2: '#111827',
  BK: '#111827',
  L3: '#6b7280',
  N: '#2563eb',
  PE: '#16a34a',
  // zdroj 12/24 V: plus červená, GND šedomodrá (ať se neplete s N ani s L2)
  'V+': '#dc2626',
  GND: '#334155',
  // kabel sběrnice KNX
  KNX: '#65a30d',
};
/** Vodič, u kterého fáze není určená. */
export const UNKNOWN_CORE_COLOR = '#94a3b8';

export const wireColor = (core: string) => CORE_COLOR[core] ?? UNKNOWN_CORE_COLOR;

/** Izolace hřebenové propojky. */
export const COMB_COLOR = '#cbd5e1';

/** Barva svorky podle žíly, PEN a MET jako PE. */
export const terminalColor = (c: string) => wireColor(c === 'PEN' || c === 'MET' ? 'PE' : c);
