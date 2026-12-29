import type { Id, Phase, Project } from '@ed/core';
import type { CableSizingReport, CableSizingRow } from '../cable-sizing';
import { cableTerminal } from '../connections';
import { type CircuitRow, type CircuitTableOptions, circuitTable } from '../panel/circuits';
import type { RoutedCable } from './route';
import { endpointKey } from './specs';
import type { CableRow } from './table';

/**
 * Jak kabel vede: po pojmenované trase, přímo bez ní, ručně zalomený, podle uložené zamčené cesty,
 * nebo vůbec.
 */
export type CablePath = 'named' | 'direct' | 'manual' | 'locked' | 'missing';

const PATHS = {
  route: 'named',
  direct: 'direct',
  free: 'manual',
  frozen: 'locked',
  noRoute: 'missing',
} as const;

/** Přímé vedení v rovině podlahy nebo stropu není ruční, i když je mimo trasy. */
export const cablePath = (row: Pick<CableRow, 'status' | 'findings'>): CablePath =>
  row.findings.includes('directPlane') ? 'direct' : PATHS[row.status];

/** Souvislá část kabelu se stejným uložením a trasou. */
export interface CablePart {
  laying: string;
  route: string | null;
  lengthMm: number;
}

export function cableParts(p: Project, row: Pick<CableRow, 'segments'>): CablePart[] {
  const out: CablePart[] = [];
  for (const { from, to, laying, route } of row.segments ?? []) {
    const lift =
      (p.floors[to.floorId]?.elevationMm ?? 0) - (p.floors[from.floorId]?.elevationMm ?? 0);
    const lengthMm = Math.hypot(to.x - from.x, to.y - from.y, to.zMm + lift - from.zMm);
    const last = out.at(-1);
    if (last && last.laying === laying && last.route === route) last.lengthMm += lengthMm;
    else out.push({ laying, route, lengthMm });
  }
  return out;
}

export interface CableDetail {
  path: CablePath;
  parts: CablePart[];
  /** Jištění, chránič a fáze obvodu; null = nezadáno, nebo kabel k obvodu nepatří. */
  protection: string | null;
  rcd: string | null;
  phase: Phase | null;
  /** Průřez a úbytek z dimenzování; null = kabel se nedimenzuje. */
  sizing: CableSizingRow | null;
}

/** Vše o jednom kabelu na jednom místě; hodnoty bere z tabulky obvodů a z dimenzování. */
export function cableDetail(
  p: Project,
  row: CableRow,
  opts: CircuitTableOptions,
  sizing: CableSizingReport,
): CableDetail {
  const terminal = row.kind === 'power' ? cableTerminal(p, row.deviceId) : null;
  const panelId = terminal && p.panelDevices[terminal.panelDeviceId]?.panelId;
  const circuit: CircuitRow | undefined = panelId
    ? circuitTable(p, panelId, opts).find((c) => c.circuit === row.circuit)
    : undefined;
  return {
    path: cablePath(row),
    parts: cableParts(p, row),
    protection: circuit?.protection ?? null,
    rcd: circuit?.rcd ?? null,
    phase: circuit?.phase ?? null,
    sizing:
      row.kind === 'power' ? (sizing.rows.find((s) => s.deviceId === row.deviceId) ?? null) : null,
  };
}

/** Kabel, který by návrh změnil. */
export interface CableChange {
  deviceId: Id;
  kind: RoutedCable['kind'];
  port: number;
  /** Null = dosud / potom bez trasy, nebo kabel neexistuje. */
  beforeMm: number | null;
  afterMm: number | null;
}

export interface CableChanges {
  list: CableChange[];
  beforeMm: number;
  afterMm: number;
}

const course = (c: RoutedCable) =>
  c.points
    .map((q) => [q.floorId, Math.round(q.x), Math.round(q.y), Math.round(q.zMm)].join(' '))
    .join(';');

/** Které kabely mají po návrhu jinou délku nebo jiný průběh. Kabely v pořadí návrhu. */
export function cableChanges(
  before: readonly RoutedCable[],
  after: readonly RoutedCable[],
): CableChanges {
  const old = new Map(before.map((c) => [endpointKey(c), c]));
  const fresh = new Set(after.map(endpointKey));
  const sum = (list: readonly RoutedCable[]) => list.reduce((n, c) => n + (c.lengthMm ?? 0), 0);
  const change = (from: RoutedCable | undefined, to: RoutedCable | undefined): CableChange => {
    const { deviceId, kind, port } = (to ?? from)!;
    return {
      deviceId,
      kind,
      port,
      beforeMm: from?.lengthMm ?? null,
      afterMm: to?.lengthMm ?? null,
    };
  };
  const list = after.flatMap((c) => {
    const o = old.get(endpointKey(c));
    return o && o.toDeviceId === c.toDeviceId && course(o) === course(c) ? [] : [change(o, c)];
  });
  for (const c of before) if (!fresh.has(endpointKey(c))) list.push(change(c, undefined));
  return { list, beforeMm: sum(before), afterMm: sum(after) };
}
