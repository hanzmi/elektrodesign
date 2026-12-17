import {
  CommandError,
  type EnclosureMounting,
  type Id,
  type LinePhase,
  type PanelDevice,
  type PanelDeviceKind,
  type PanelEnclosure,
  type Project,
  defineCommand,
} from '@ed/core';
import type { Draft } from 'immer';
import { applyFields, placeOnFreeSlot } from '../connection-commands';
import { layoutInput } from './commands';
import { planPanelLayout } from './layout';

/**
 * Import rozvaděče z výkresu (M7a, Q39). Data jsou čistá (bez vazby na parser PDF): přístroje
 * se párují s existujícími v rozvaděči podle označení (n-tý výskyt s n-tým, aby prošlo i
 * dvojí označení z výkresu). Nové vznikají jako `origin: auto` + `review: pending`; navržené
 * se aktualizují; ruční a zamčené zůstanou a rozdíl vrátí `planPanelImport`. Přístroje, které
 * ve výkresu nejsou, se nemažou. Údaje skříně se jen doplní tam, kde nejsou zadané.
 */

export interface ImportedDeviceData {
  label: string;
  kind: PanelDeviceKind;
  characteristic?: string | null;
  ratedCurrentA?: number | null;
  poles?: number | null;
  /** Fáze přístroje (seřazené); 3F = L1–L3. */
  phases?: LinePhase[] | null;
  residualMa?: number | null;
  rcdType?: string | null;
  description?: string | null;
  breakingKa?: number | null;
  feederCable?: string | null;
  note?: string | null;
  /** Označení chrániče, pod kterým přístroj je (musí být v importu nebo v rozvaděči). */
  rcdLabel?: string | null;
  confidence?: number | null;
  reason?: string | null;
}

export interface ImportedEnclosureData {
  manufacturer?: string | null;
  type?: string | null;
  mounting?: EnclosureMounting | null;
  dimensionsMm?: [number, number, number] | null;
  ip?: string | null;
  maxCurrentA?: number | null;
  modulesExtra?: number | null;
  reserveNotes?: string[];
}

export interface ImportPanelPayload {
  panelId: Id;
  enclosure?: ImportedEnclosureData;
  devices: ImportedDeviceData[];
}

/** Údaje přístroje, které import porovnává a zapisuje. */
const DEVICE_FIELDS = [
  'kind',
  'characteristic',
  'ratedCurrentA',
  'poles',
  'phases',
  'residualMa',
  'rcdType',
  'description',
  'breakingKa',
  'feederCable',
  'note',
] as const;

export interface PanelImportPlan {
  /** Indexy `payload.devices`, které vzniknou jako nové přístroje. */
  create: number[];
  /** Navržené přístroje, které import aktualizuje. */
  update: { id: Id; index: number }[];
  /** Ruční nebo zamčené přístroje, které import nezmění; `fields` = údaje, které se liší. */
  kept: { id: Id; index: number; label: string; reason: 'manual' | 'locked'; fields: string[] }[];
  /** Zadané údaje skříně, které se liší od výkresu a zůstanou. */
  enclosureKept: string[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function matchDevices(p: Project, payload: ImportPanelPayload): (PanelDevice | null)[] {
  const byLabel = new Map<string, PanelDevice[]>();
  for (const d of Object.values(p.panelDevices))
    if (d.panelId === payload.panelId) {
      const list = byLabel.get(d.label) ?? [];
      list.push(d);
      byLabel.set(d.label, list);
    }
  return payload.devices.map((x) => byLabel.get(x.label.trim())?.shift() ?? null);
}

/** Co import udělá – pro náhled v průvodci (bez změny modelu). */
export function planPanelImport(p: Project, payload: ImportPanelPayload): PanelImportPlan {
  const panel = p.panels[payload.panelId];
  if (!panel) throw new CommandError(`Rozvaděč ${payload.panelId} neexistuje.`);
  const plan: PanelImportPlan = { create: [], update: [], kept: [], enclosureKept: [] };
  matchDevices(p, payload).forEach((d, index) => {
    if (!d) return void plan.create.push(index);
    if (d.origin === 'auto' && !d.locked) return void plan.update.push({ id: d.id, index });
    const x = payload.devices[index]!;
    const fields = DEVICE_FIELDS.filter((k) => x[k] !== undefined && !same(x[k], d[k]));
    plan.kept.push({
      id: d.id,
      index,
      label: d.label,
      reason: d.locked ? 'locked' : 'manual',
      fields,
    });
  });
  for (const [k, v] of Object.entries(payload.enclosure ?? {})) {
    const cur = panel.enclosure[k as keyof PanelEnclosure];
    if (v === undefined || v === null || filled(cur) === false) continue;
    if (!same(cur, v)) plan.enclosureKept.push(k);
  }
  return plan;
}

const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== null);

function writeDevice(d: Draft<Project>, pd: Draft<PanelDevice>, x: ImportedDeviceData) {
  const { kind, confidence, reason } = x;
  const fields = Object.fromEntries(
    DEVICE_FIELDS.filter((k) => k !== 'kind' && x[k] !== undefined).map((k) => [k, x[k]]),
  );
  pd.kind = kind;
  applyFields(d, pd, fields);
  pd.origin = 'auto';
  pd.review = 'pending';
  if (confidence !== undefined) pd.confidence = confidence;
  if (reason !== undefined) pd.reason = reason;
}

export const importPanel = defineCommand<ImportPanelPayload>('panel.import', (d, payload, ctx) => {
  const panel = d.panels[payload.panelId];
  if (!panel) throw new CommandError(`Rozvaděč ${payload.panelId} neexistuje.`);
  if (panel.locked) throw new CommandError(`Rozvaděč ${panel.label} je zamčený.`);
  const plan = planPanelImport(d as Project, payload);
  const hadDevices = Object.values(d.panelDevices).some((x) => x.panelId === payload.panelId);

  // skříň: jen nezadané údaje
  const e = panel.enclosure as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(payload.enclosure ?? {}))
    if (v !== undefined && v !== null && !filled(e[k])) e[k] = v;

  // přístroje: nové a navržené (vazba na chránič až po vytvoření všech)
  const ids: (Id | null)[] = payload.devices.map(() => null);
  for (const u of plan.update) {
    writeDevice(d, d.panelDevices[u.id]!, { ...payload.devices[u.index]!, rcdLabel: null });
    ids[u.index] = u.id;
  }
  for (const index of plan.create) {
    const x = payload.devices[index]!;
    const id = ctx.ids.next();
    d.panelDevices[id] = {
      id,
      origin: 'auto',
      locked: false,
      panelId: payload.panelId,
      label: x.label.trim(),
      kind: x.kind,
      characteristic: null,
      ratedCurrentA: null,
      poles: null,
      phases: null,
      residualMa: null,
      rcdType: null,
      rcdId: null,
      channelType: null,
      channels: null,
      supplyId: null,
      busCurrentMa: null,
      modules: null,
      slot: null,
      description: null,
      breakingKa: null,
      feederCable: null,
      note: null,
      confidence: null,
      reason: null,
      review: 'pending',
    };
    writeDevice(d, d.panelDevices[id]!, x);
    ids[index] = id;
  }
  const rcdByLabel = (label: string): Id => {
    const own = payload.devices.findIndex((x) => x.label.trim() === label && x.kind === 'rcd');
    if (own >= 0 && ids[own]) return ids[own]!;
    const found = Object.values(d.panelDevices).find(
      (x) => x.panelId === payload.panelId && x.label === label && x.kind === 'rcd',
    );
    if (!found) throw new CommandError(`Chránič ${label} v rozvaděči není.`);
    return found.id;
  };
  payload.devices.forEach((x, i) => {
    const id = ids[i];
    if (!id || x.rcdLabel === undefined) return;
    const rcdId = x.rcdLabel === null ? null : rcdByLabel(x.rcdLabel.trim());
    applyFields(d, d.panelDevices[id]!, { rcdId });
  });

  // rozmístění: prázdný rozvaděč celý, jinak nové přístroje na volná místa
  if (!hadDevices) {
    const r = planPanelLayout(layoutInput(d as Project, payload.panelId), panel.enclosure);
    if (
      r.chosenEnclosure &&
      (panel.enclosure.rows === null || panel.enclosure.modulesPerRow === null)
    ) {
      panel.enclosure.rows = r.chosenEnclosure.rows;
      panel.enclosure.modulesPerRow = r.chosenEnclosure.modulesPerRow;
    }
    for (const [id, slot] of Object.entries(r.slots))
      if (d.panelDevices[id as Id])
        d.panelDevices[id as Id]!.slot = slot ? { ...slot, manual: false } : null;
  } else {
    for (const index of plan.create) placeOnFreeSlot(d, ids[index]!);
  }
});

/** Přijetí importovaných přístrojů po kontrole (vybrané, jinak všechny v rozvaděči). Nezamyká. */
export const acceptPanelReview = defineCommand<{ panelId: Id; ids?: Id[] }>(
  'panel.acceptReview',
  (d, { panelId, ids }) => {
    if (!d.panels[panelId]) throw new CommandError(`Rozvaděč ${panelId} neexistuje.`);
    const only = ids ? new Set(ids) : null;
    for (const pd of Object.values(d.panelDevices))
      if (pd.panelId === panelId && pd.review === 'pending' && (!only || only.has(pd.id)))
        pd.review = 'accepted';
  },
);
