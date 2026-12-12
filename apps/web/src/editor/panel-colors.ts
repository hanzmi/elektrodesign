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
  terminalN: '#e0f2fe',
  terminalPe: '#d9f99d',
  terminalBlock: '#f5f5f4',
};

export const DEFAULT_DEVICE_COLOR = '#f8fafc';
