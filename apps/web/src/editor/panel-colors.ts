import type { PanelDeviceKind } from '@ed/core';
import type { Scene3dWireKind } from '@ed/electrical';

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
  terminalN: '#e0f2fe',
  terminalPe: '#d9f99d',
  terminalBlock: '#f5f5f4',
};

export const DEFAULT_DEVICE_COLOR = '#f8fafc';

/** Barvy vodičů ve 3D podle druhu (přívod, propojka, napájení, vývod). */
export const WIRE_COLOR: Record<Scene3dWireKind, string> = {
  incoming: '#7c2d12',
  wire: '#a16207',
  supply: '#475569',
  output: '#111827',
};

/** Barva svorky podle vodiče: N modrá, PE zelená, ostatní šedá. */
export const terminalColor = (c: string) =>
  c === 'BK'
    ? '#1f2937'
    : c === 'BN'
      ? '#8b4513'
      : c === 'N'
        ? '#3b82f6'
        : c === 'PE' || c === 'PEN'
          ? '#84cc16'
          : '#9ca3af';
