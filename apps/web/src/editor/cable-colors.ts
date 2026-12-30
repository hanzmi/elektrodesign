import type { Id, Project } from '@ed/core';
import {
  type RoutedCable,
  cableTerminal,
  circuitDevices,
  panelByDevice,
  terminalLabel,
  traceToPanel,
} from '@ed/electrical';

import type { CableColorMode } from '../store';

/** Barvy kabelů v půdorysu (M4b C9): podle druhu (silový / sběrnice), typu kabelu, nebo obvodu. */

/** Rozlišitelné barvy; modrá je vyhrazená zvýraznění, fialová náhledu návrhu. */
const PALETTE = [
  '#e8710a',
  '#099250',
  '#c11574',
  '#7a2e0e',
  '#0e9384',
  '#b54708',
  '#4e5ba6',
  '#667085',
  '#dd2590',
  '#3b7c0f',
];

/** Barva i-tého klíče; za koncem palety další odstíny, ať se obvody neopakují. */
const colorAt = (i: number) =>
  PALETTE[i] ?? `hsl(${Math.round((i * 137.5) % 360)} 70% ${i % 2 ? 32 : 45}%)`;

const cmp = (a: string, b: string) => a.localeCompare(b, 'cs', { numeric: true });

/** Klíč barvy kabelu; null = podle druhu (výchozí barvy vrstvy). */
export function cableColorKey(p: Project, c: RoutedCable, mode: CableColorMode): string | null {
  if (mode === 'kind') return null;
  if (mode === 'type') return c.cableType ?? '?';
  if (c.kind === 'bus') {
    const line = c.lineId ? p.busLines[c.lineId] : undefined;
    return line ? `KNX ${line.area}.${line.line}` : '?';
  }
  if (c.kind === 'data' || c.kind === 'coax')
    return Object.values(p.racks).find((r) => r.deviceId === c.toDeviceId)?.label || 'Rack';
  const t = cableTerminal(p, c.deviceId);
  return t ? terminalLabel(p, t) : '?';
}

/** Legenda: klíč → barva, klíče seřazené (stejný projekt = stejné barvy). */
export function cableColors(
  p: Project,
  cables: readonly RoutedCable[],
  mode: CableColorMode,
): Map<string, string> {
  const keys = new Set<string>();
  for (const c of cables) {
    const k = cableColorKey(p, c, mode);
    if (k !== null) keys.add(k);
  }
  return new Map([...keys].sort(cmp).map((k, i) => [k, colorAt(i)]));
}

/** Popis zvýrazněného obvodu vybraného prvku (od rozvaděče po poslední prvek), nebo null. */
export function highlightedCircuit(
  p: Project,
  deviceId: Id,
): { label: string; devices: number } | null {
  const panel = panelByDevice(p, deviceId);
  if (panel) return null;
  const t = traceToPanel(p, deviceId).terminal;
  if (!t) return null;
  return { label: terminalLabel(p, t), devices: circuitDevices(p, t).length };
}
