import { reviewRoute } from './review';
import { endpointKey, cablesByEndpoint } from './specs';
import { segmentResolver } from './segments';
import { penetrationCounts } from './penetrations';
import { chaseLengths } from './chases';
import type { CableKind, Id, Project } from '@ed/core';
import { circuitLabels, terminalLabel, cableTerminal } from '../connections';
import { overfullEdges } from './occupancy';
import { type CableFinding, type RoutedCable, type RoutingOptions, routeAll } from './route';

/** Řádek kabelové tabulky (SPEC Výstupy: ID kabelu, typ, od–do, obvod, délka, trasa). */
export interface CableRow {
  review?: ReturnType<typeof reviewRoute>;
  purchaseMm?: number | null;
  /**
   * ID kabelu: označení prvku v obvodu (RP/FA1.2), u sběrnice fyzická adresa (KNX 1.1.2), u
   * slaboproudu port v racku (DR1/P1.07, DR1/TV1.02).
   */
  id: string;
  deviceId: Id;
  kind: CableKind;
  port: number;
  cableType: string | null;
  from: string;
  to: string;
  /** Obvod (RP/FA1), linie (1.1), u slaboproudu rack (DR1). */
  circuit: string;
  /** Celková délka zaokrouhlená na mm; null = bez trasy. */
  lengthMm: number | null;
  sleeveMm?: number;
  penetrations?: number;
  chases?: { vertical: number; horizontal: number };
  /** Typy uložení po cestě (drážka, žlab…), v pořadí. */
  layings: string[];
  /** Označení tras po cestě (T1, S1…), v pořadí. */
  routes: string[];
  status: RoutedCable['status'] | 'direct';
  segments?: ReturnType<ReturnType<typeof segmentResolver>>;
  toDeviceId?: Id;
  reserveMm?: number;
  findings: CableFinding[];
  locked: boolean;
}

export interface CableTotal {
  purchaseMm?: number;
  cableType: string | null;
  count: number;
  lengthMm: number;
  /** Kabely tohoto typu bez délky (bez trasy). */
  missing: number;
}

export interface CableTable {
  rows: CableRow[];
  totals: CableTotal[];
}

const cmp = new Intl.Collator('cs', { numeric: true }).compare;

export function cableTable(
  p: Project,
  opts: RoutingOptions,
  cables = routeAll(p, opts),
): CableTable {
  const resolve = segmentResolver(p);
  const panels = new Map(Object.values(p.panels).map((v) => [v.deviceId, v.label]));
  const racks = new Map(Object.values(p.racks).map((v) => [v.deviceId, v.label]));
  const links = new Map(Object.values(p.portLinks).map((v) => [endpointKey(v), v]));
  const alarmLinks = new Map(Object.values(p.alarmLinks).map((v) => [v.deviceId, v]));
  const alarmUnits = new Map(Object.values(p.alarmUnits).map((v) => [v.deviceId, v]));
  const entities = cablesByEndpoint(p);
  const overfull = overfullEdges(p, cables);
  const labels = circuitLabels(p, (id) => {
    const d = p.devices[id];
    return d ? (opts.itemOf(d.catalogCode)?.category ?? null) : null;
  });
  const name = (id: Id) => {
    const d = p.devices[id];
    if (!d) return '?';
    return (
      panels.get(id) ??
      racks.get(id) ??
      alarmUnits.get(id)?.label ??
      labels.get(id) ??
      (d.label || opts.itemOf(d.catalogCode)?.name || '?')
    );
  };
  const physical = new Map<Id, string>();
  for (const m of Object.values(p.busMembers)) {
    const line = p.busLines[m.lineId];
    if (line && m.member.kind === 'device')
      physical.set(m.member.deviceId, `${line.area}.${line.line}.${m.index}`);
  }
  const penetrations = penetrationCounts(p, cables);
  const chases = chaseLengths(p, cables);
  const rows = cables.map((c, index): CableRow => {
    let id: string;
    let circuit: string;
    if (c.kind === 'power' || c.kind === 'signal') {
      const t = cableTerminal(p, c.deviceId);
      circuit = t ? terminalLabel(p, t) : '–';
      id = labels.get(c.deviceId) ?? name(c.deviceId);
    } else if (c.kind === 'data' || c.kind === 'coax') {
      const l = links.get(endpointKey(c));
      const rd = l ? p.rackDevices[l.rackDeviceId] : undefined;
      const rack = rd ? p.racks[rd.rackId] : undefined;
      circuit = rack?.label ?? '–';
      id =
        rack && rd && l
          ? `${rack.label}/${rd.label}.${String(l.rackPort + 1).padStart(2, '0')}`
          : '?';
    } else if (c.kind === 'alarm') {
      const l = alarmLinks.get(c.deviceId);
      const own = alarmUnits.get(c.deviceId);
      const unit = p.alarmUnits[l?.unitId ?? own?.panelId ?? ('' as Id)];
      const zone = l?.zoneId ? p.alarmZones[l.zoneId] : undefined;
      circuit = unit?.label ?? '–';
      id =
        l?.input != null
          ? `${circuit}.${String(l.input + 1).padStart(2, '0')}`
          : (own?.label ?? (zone ? `${circuit}/Z${zone.number}` : `EZS ${name(c.deviceId)}`));
    } else {
      const line = c.lineId ? p.busLines[c.lineId] : undefined;
      circuit = line ? `${line.area}.${line.line}` : '–';
      id = `KNX ${physical.get(c.deviceId) ?? '?'}`;
    }
    const layings: string[] = [];
    const routes: string[] = [];
    const segments = resolve(c);
    for (const segment of segments)
      if (layings.at(-1) !== segment.laying) layings.push(segment.laying);
    for (const e of c.edgeIds) {
      const edge = p.routeEdges[e];

      const r = edge ? p.routes[edge.routeId]?.label : undefined;
      if (r && routes.at(-1) !== r) routes.push(r);
    }
    const entity = entities.get(endpointKey(c));
    return {
      id,
      review: reviewRoute(p, c),
      deviceId: c.deviceId,
      kind: c.kind,
      port: c.port,
      cableType: c.cableType,
      from: name(c.deviceId),
      to: name(c.toDeviceId),
      circuit,
      penetrations: penetrations[index]!,
      chases: chases[index]!,
      sleeveMm: c.sleeves?.reduce((sum, v) => sum + v.lengthMm, 0) ?? 0,
      purchaseMm:
        c.lengthMm === null
          ? null
          : Math.ceil((c.lengthMm * (100 + (p.cableReserves.purchasePct ?? 10))) / 100),
      lengthMm: c.lengthMm === null ? null : Math.round(c.lengthMm),
      layings,
      routes,
      status: c.status === 'route' && !routes.length ? 'direct' : c.status,
      segments,
      toDeviceId: c.toDeviceId,
      reserveMm: c.reserveMm,
      findings: c.edgeIds.some((e) => overfull.has(e)) ? [...c.findings, 'overfull'] : c.findings,
      locked: entity?.locked ?? false,
    };
  });
  rows.sort((a, b) => cmp(a.circuit, b.circuit) || cmp(a.id, b.id) || a.kind.localeCompare(b.kind));
  return summarizeCables(rows);
}

export function summarizeCables(rows: CableRow[]): CableTable {
  const totals = new Map<string, CableTotal>();
  for (const r of rows) {
    const key = r.cableType ?? '';
    const t: CableTotal = totals.get(key) ?? {
      cableType: r.cableType,
      count: 0,
      lengthMm: 0,
      missing: 0,
    };
    t.count += 1;
    if (r.lengthMm === null) t.missing += 1;
    else {
      t.lengthMm += r.lengthMm;
      t.purchaseMm = (t.purchaseMm ?? 0) + (r.purchaseMm ?? r.lengthMm);
    }
    totals.set(key, t);
  }
  return {
    rows,
    totals: [...totals.values()].sort((a, b) =>
      a.cableType === null ? 1 : b.cableType === null ? -1 : cmp(a.cableType, b.cableType),
    ),
  };
}
