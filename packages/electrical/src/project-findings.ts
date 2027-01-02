import type { CableKind, Id, Project } from '@ed/core';
import { resolveDevice, roomFinder } from '@ed/geometry';
import type { Finding, FindingSeverity } from '@ed/rules';
import { circuitTable } from './panel/circuits';
import { isPowered, terminalLabel, traceToPanel } from './connections';
import { collectFindings, type FindingsOptions } from './findings';
import { type CableRow, type RoutingOptions, routingHeight, staleRoutes } from './routing';

/** Nálezy kabelu; zadržený překlad vysvětluje, proč trasa chybí, proto ji nahradí. */
export function cableIssues(c: CableRow): { code: string; severity: FindingSeverity }[] {
  const codes = new Set<string>(c.findings);
  if (c.status === 'noRoute') codes.add('noRoute');
  if (codes.has('lintelConflict')) codes.delete('noRoute');
  return [...codes].map((code) => ({
    code,
    severity:
      code === 'noRoute' || code === 'lintelConflict'
        ? 'error'
        : code === 'free' || code === 'directPlane'
          ? 'info'
          : 'warning',
  }));
}

/** Všechny nálezy projektu. Jediný výčet pro Kontroly v aplikaci i `validate_project` v MCP. */
export function projectFindings(
  p: Project,
  opts: RoutingOptions & FindingsOptions,
  rows: readonly CableRow[],
): Finding[] {
  // přetížení počítá tabulka obvodů, dimenzování zná jen obvody s kabelem
  const all = collectFindings(p, { ...opts, cables: rows }).filter((f) => f.code !== 'overloaded');
  for (const c of rows)
    for (const { code, severity } of cableIssues(c))
      all.push({
        ruleId: 'CABLE',
        code,
        params: { label: c.id, kind: c.kind },
        entity: { kind: 'device', id: c.deviceId },
        severity,
      });
  for (const s of staleRoutes(p, rows)) {
    const edge = p.routeEdges[s.edgeId]!;
    all.push({
      ruleId: 'ROUTE',
      code: s.code,
      params: {
        route: p.routes[s.routeId]?.label ?? '',
        ...(s.code === 'routeUnused'
          ? { m: (s.lengthMm / 1000).toFixed(1).replace('.', ',') }
          : {}),
      },
      entity: { kind: 'routeEdge', id: edge.id, floorId: p.routeNodes[edge.a]!.floorId },
      severity: s.code === 'routeUnused' ? 'info' : 'warning',
    });
  }
  const connected = new Set<Id>();
  for (const panel of Object.values(p.panels))
    for (const r of circuitTable(p, panel.id, {
      itemOf: opts.itemOf,
      voltageV: opts.profile.defaults.voltageV,
      cables: rows,
    })) {
      for (const id of r.deviceIds) connected.add(id);
      const pd = p.panelDevices[r.panelDeviceId]!;
      const rating = pd.kind === 'breaker' || pd.kind === 'rcbo' ? pd.ratedCurrentA : null;
      if (rating && r.ibA !== null && r.ibA > rating)
        all.push({
          ruleId: 'CABLE.COORDINATION',
          code: 'overloaded',
          params: { circuit: r.circuit },
          entity: { kind: 'circuit', panelDeviceId: r.panelDeviceId, channel: r.channel },
          severity: 'error',
        });
    }
  for (const d of Object.values(p.devices)) {
    const item = opts.itemOf(d.catalogCode);
    const add = (code: string) =>
      all.push({
        ruleId: 'DEVICE',
        code,
        params: { label: d.label.trim() || item?.name || d.catalogCode },
        entity: { kind: 'device', id: d.id },
        severity: 'warning',
      });
    if (routingHeight(p, d, resolveDevice(p, d)?.heightMm ?? null, opts).heightUnknown)
      add('missingHeight');
    if (isPowered(item) && !connected.has(d.id)) add('missingCircuit');
  }
  return all;
}

export const FINDING_AREAS = ['plan', 'cables', 'panel', 'knx', 'project'] as const;
export type FindingArea = (typeof FINDING_AREAS)[number];

/** Čím se nález prvku opraví: umístěním ve vlastnostech, nebo oknem Připojit k. */
export type FindingSection = 'place' | 'connect';

/** Místo, kde se nález opraví. */
export type FindingTarget =
  | {
      area: 'plan';
      floorId: Id;
      select: { kind: 'room' | 'device' | 'routeEdge'; id: Id } | null;
      points: { x: number; y: number }[];
      section: FindingSection | null;
    }
  | { area: 'cables'; deviceId: Id | null; cable: CableKind | null }
  | {
      area: 'panel';
      panelId: Id;
      panelDeviceId: Id | null;
      sub: 'front' | 'circuits' | 'protection';
    }
  /** `entityId` je přístroj nebo prvek na lince. */
  | { area: 'knx'; entityId: Id | null }
  /** Údaj celé stavby: hodnoty pravidel v přehledu norem. */
  | { area: 'project'; ruleId: string };

const SECTION: Record<string, FindingSection> = {
  missingHeight: 'place',
  oddSwitchHeight: 'place',
  missingCircuit: 'connect',
  buttonUnlinked: 'connect',
  blindUnlinked: 'connect',
  linkNoTarget: 'connect',
  knxMissingAddress: 'connect',
  ownCircuit: 'connect',
};
/** Skupinové a fyzické adresy a centrální funkce se upravují v záložce KNX. */
const IN_KNX = /^(ga|fn|pa)[A-Z]/;

/** Kam nález vede. Null: objekt už v projektu není. */
export function findingTarget(p: Project, f: Finding): FindingTarget | null {
  const e = f.entity;
  if (IN_KNX.test(f.code)) {
    const id = 'id' in e ? (e.id as Id) : null;
    if (id && !p.devices[id] && !p.panelDevices[id]) return null;
    return { area: 'knx', entityId: id };
  }
  switch (e.kind) {
    case 'rule': {
      if (e.ruleId === 'KNX') return { area: 'knx', entityId: null };
      if (f.code === 'sizingUnknown') return { area: 'cables', deviceId: null, cable: null };
      const panel = Object.values(p.panels)[0];
      if (f.code === 'protectionUnknown' && panel)
        return { area: 'panel', panelId: panel.id, panelDeviceId: null, sub: 'protection' };
      return { area: 'project', ruleId: e.ruleId };
    }
    case 'room': {
      const room = p.rooms[e.id as Id];
      return room
        ? {
            area: 'plan',
            floorId: room.floorId,
            select: { kind: 'room', id: room.id },
            points: [],
            section: null,
          }
        : null;
    }
    case 'routeEdge': {
      const edge = p.routeEdges[e.id as Id];
      const a = edge && p.routeNodes[edge.a];
      const b = edge && p.routeNodes[edge.b];
      return a && b
        ? {
            area: 'plan',
            floorId: a.floorId,
            select: { kind: 'routeEdge', id: edge.id },
            points: [a, b].map(({ x, y }) => ({ x, y })),
            section: null,
          }
        : null;
    }
    case 'circuitLabel': {
      const l = p.circuitLabels[e.id as Id];
      return l
        ? {
            area: 'plan',
            floorId: l.floorId,
            select: null,
            points: l.x !== null && l.y !== null ? [{ x: l.x, y: l.y }] : [],
            section: null,
          }
        : null;
    }
    case 'panel':
      return p.panels[e.id as Id]
        ? { area: 'panel', panelId: e.id as Id, panelDeviceId: null, sub: 'front' }
        : null;
    case 'panelDevice':
    case 'circuit': {
      const pd = p.panelDevices[(e.kind === 'circuit' ? e.panelDeviceId : e.id) as Id];
      return pd
        ? {
            area: 'panel',
            panelId: pd.panelId,
            panelDeviceId: pd.id,
            sub: e.kind === 'circuit' ? 'circuits' : 'front',
          }
        : null;
    }
    case 'device': {
      const d = p.devices[e.id as Id];
      if (!d) return null;
      if (f.ruleId.startsWith('CABLE'))
        return {
          area: 'cables',
          deviceId: d.id,
          cable: f.ruleId === 'CABLE' ? ((f.params['kind'] as CableKind) ?? null) : null,
        };
      const pose = resolveDevice(p, d)?.pose;
      return {
        area: 'plan',
        floorId: d.floorId,
        select: { kind: 'device', id: d.id },
        points: pose ? [{ x: pose.x, y: pose.y }] : [],
        section: SECTION[f.code] ?? null,
      };
    }
  }
}

export interface FindingPlace {
  /** Označení nebo výrobek; null u nálezu bez objektu. */
  object: string | null;
  floorId: Id | null;
  roomId: Id | null;
  /** Například RP/FA08.3. */
  circuit: string | null;
}

/** Objekt, místnost a obvod nálezu. `find` se u seznamu předává jeden pro celý projekt. */
export function findingPlace(
  p: Project,
  f: Finding,
  itemOf: RoutingOptions['itemOf'],
  find: ReturnType<typeof roomFinder> = roomFinder(p),
): FindingPlace {
  const e = f.entity;
  const none: FindingPlace = { object: null, floorId: null, roomId: null, circuit: null };
  if (e.kind === 'device') {
    const d = p.devices[e.id as Id];
    if (!d) return none;
    const { terminal } = traceToPanel(p, d.id);
    return {
      object: d.label.trim() || itemOf(d.catalogCode)?.name || d.catalogCode,
      floorId: d.floorId,
      roomId: find(d.id),
      circuit: terminal ? terminalLabel(p, terminal) : null,
    };
  }
  if (e.kind === 'room') {
    const r = p.rooms[e.id as Id];
    return r ? { ...none, floorId: r.floorId, roomId: r.id } : none;
  }
  if (e.kind === 'routeEdge')
    return { ...none, floorId: p.routeEdges[e.id as Id] ? (e.floorId as Id) : null };
  if (e.kind === 'panel') return { ...none, object: p.panels[e.id as Id]?.label || null };
  if (e.kind === 'panelDevice') {
    const pd = p.panelDevices[e.id as Id];
    return pd
      ? { ...none, object: [p.panels[pd.panelId]?.label, pd.label].filter(Boolean).join('/') }
      : none;
  }
  if (e.kind === 'circuit' && p.panelDevices[e.panelDeviceId as Id])
    return {
      ...none,
      circuit: terminalLabel(p, { panelDeviceId: e.panelDeviceId as Id, channel: e.channel }),
    };
  if (e.kind === 'circuitLabel') {
    const l = p.circuitLabels[e.id as Id];
    return l ? { ...none, object: l.text, floorId: l.floorId } : none;
  }
  return none;
}

/** Stejný nález před opravou a po přepočtu, i když se mezitím změnila naměřená hodnota. */
export const findingKey = (f: Finding): string =>
  JSON.stringify([
    f.ruleId,
    f.code,
    f.entity,
    ...['label', 'kind', 'circuit', 'param', 'address', 'target'].map((k) => f.params[k] ?? null),
  ]);
