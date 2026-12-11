import {
  type CircuitLabel,
  type ConnectionTarget,
  type Id,
  type PanelDevice,
  type Project,
  CommandError,
  bridgeLead,
  connectionOfDevice,
  defineCommand,
} from '@ed/core';
import { resolveDevice } from '@ed/geometry';
import { wouldCreateCycle } from './connection-commands';

/**
 * Popisky obvodů z výkresu elektroinstalace (M7b). Popisek „RP/FA20.1“ se páruje s přístrojem
 * FA20 rozvaděče RP; bez protějšku je to nález `LINK.LABEL_WITHOUT_DEVICE`. Volitelně (Q41) se
 * prvek v půdorysu, který leží u popisku (do 1 m, nejbližší), připojí k vývodu v pořadí `.1`, `.2`…
 * Připojují se jen dosud nepřipojené a nezamčené prvky; nic existujícího se nepřepíše.
 */

export interface ImportedCircuitLabel {
  text: string;
  panelLabel: string;
  deviceLabel: string;
  order: number | null;
  /** Poloha v souřadnicích podlaží, mm; null = neznámá. */
  x: number | null;
  y: number | null;
  reason?: string | null;
}

export interface ImportCircuitLabelsPayload {
  floorId: Id;
  labels: ImportedCircuitLabel[];
  /** Připojit prvky u popisků k vývodům (Q41). */
  connect?: boolean;
}

/** Dosah připojení prvku k popisku (Q41: do 1 m). */
export const LABEL_CONNECT_RADIUS_MM = 1000;

/** Přístroj, na který popisek ukazuje (první s tím označením v rozvaděči), nebo null. */
export function labelTarget(
  p: Project,
  l: Pick<CircuitLabel, 'panelLabel' | 'deviceLabel'>,
): PanelDevice | null {
  const panel = Object.values(p.panels).find((x) => x.label === l.panelLabel);
  if (!panel) return null;
  return (
    Object.values(p.panelDevices).find(
      (d) => d.panelId === panel.id && d.label === l.deviceLabel,
    ) ?? null
  );
}

export interface CircuitLabelsPlan {
  /** Indexy popisků se spárovaným přístrojem. */
  matched: number[];
  unmatched: number[];
  /** Připojení, která import založí (jen s volbou connect). */
  connections: { deviceId: Id; to: ConnectionTarget }[];
}

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

/** Co import udělá – pro náhled i pro samotný příkaz (bez změny modelu). */
export function planCircuitLabels(
  p: Project,
  payload: ImportCircuitLabelsPayload,
): CircuitLabelsPlan {
  if (!p.floors[payload.floorId]) throw new CommandError(`Podlaží ${payload.floorId} neexistuje.`);
  const plan: CircuitLabelsPlan = { matched: [], unmatched: [], connections: [] };
  const targets = payload.labels.map((l) => labelTarget(p, l));
  targets.forEach((t, i) => (t ? plan.matched : plan.unmatched).push(i));
  if (!payload.connect) return plan;

  // kandidáti: umístěné prvky podlaží, které nejsou rozvaděčem a ještě nejsou připojené
  const panelDevices = new Set(Object.values(p.panels).map((x) => x.deviceId));
  const free = Object.values(p.devices)
    .filter((d) => d.floorId === payload.floorId && !d.locked && !panelDevices.has(d.id))
    .map((d) => ({ id: bridgeLead(p, d.id), pose: resolveDevice(p, d)?.pose ?? null }))
    .filter((c) => c.pose && !p.devices[c.id]?.locked && !connectionOfDevice(p, c.id));
  const used = new Set<Id>();

  // po vývodech v pořadí popisků (.1, .2…; bez pořadí na konec)
  const byTarget = new Map<Id, number[]>();
  targets.forEach((t, i) => {
    const l = payload.labels[i]!;
    if (!t || (t.kind !== 'breaker' && t.kind !== 'rcbo') || l.x === null || l.y === null) return;
    byTarget.set(t.id, [...(byTarget.get(t.id) ?? []), i]);
  });
  const order = (i: number) => payload.labels[i]!.order ?? Infinity;
  const extra: Project['connections'] = {};
  for (const [targetId, idx] of byTarget) {
    let prev: Id | null = null;
    for (const i of [...idx].sort((a, b) => order(a) - order(b))) {
      const l = payload.labels[i]!;
      let best: { id: Id; d: number } | null = null;
      for (const c of free) {
        if (used.has(c.id)) continue;
        const d = dist(l.x!, l.y!, c.pose!.x, c.pose!.y);
        if (d <= LABEL_CONNECT_RADIUS_MM && (!best || d < best.d)) best = { id: c.id, d };
      }
      if (!best) continue;
      const to: ConnectionTarget = prev
        ? { kind: 'device', deviceId: prev }
        : { kind: 'panelDevice', panelDeviceId: targetId, channel: 1 };
      // smyčka v grafu připojení (s již plánovanými) → přeskočit
      const withPlanned = { ...p, connections: { ...p.connections, ...extra } };
      if (wouldCreateCycle(withPlanned, best.id, to)) continue;
      used.add(best.id);
      extra[`plan-${best.id}` as Id] = {
        id: `plan-${best.id}` as Id,
        origin: 'auto',
        locked: false,
        deviceId: best.id,
        to,
      };
      plan.connections.push({ deviceId: best.id, to });
      prev = best.id;
    }
  }
  return plan;
}

export const importCircuitLabels = defineCommand<ImportCircuitLabelsPayload>(
  'circuitLabels.import',
  (d, payload, ctx) => {
    const plan = planCircuitLabels(d as Project, payload);
    // navržené popisky podlaží nahradí nový import; ruční a zamčené zůstanou
    for (const l of Object.values(d.circuitLabels))
      if (l.floorId === payload.floorId && l.origin === 'auto' && !l.locked)
        delete d.circuitLabels[l.id];
    for (const l of payload.labels) {
      const id = ctx.ids.next();
      d.circuitLabels[id] = {
        id,
        origin: 'auto',
        locked: false,
        floorId: payload.floorId,
        text: l.text.trim(),
        panelLabel: l.panelLabel,
        deviceLabel: l.deviceLabel,
        order: l.order,
        x: l.x,
        y: l.y,
        confidence: null,
        reason: l.reason ?? null,
        review: 'pending',
      };
    }
    for (const c of plan.connections) {
      const id = ctx.ids.next();
      d.connections[id] = { id, origin: 'auto', locked: false, deviceId: c.deviceId, to: c.to };
    }
  },
);

/** Přijetí popisků po kontrole (vybrané, jinak všechny na podlaží). Nezamyká. */
export const acceptCircuitLabels = defineCommand<{ floorId: Id; ids?: Id[] }>(
  'circuitLabels.accept',
  (d, { floorId, ids }) => {
    const only = ids ? new Set(ids) : null;
    for (const l of Object.values(d.circuitLabels))
      if (l.floorId === floorId && l.review === 'pending' && (!only || only.has(l.id)))
        l.review = 'accepted';
  },
);
