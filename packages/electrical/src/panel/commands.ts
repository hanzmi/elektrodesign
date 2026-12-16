import {
  CommandError,
  type EnclosureMounting,
  type Id,
  type PanelEnclosure,
  type Project,
  defineCommand,
} from '@ed/core';
import type { Draft } from 'immer';
import { type LayoutDevice, type LayoutResult, defaultModules, planPanelLayout } from './layout';

/**
 * Příkazy rozvaděče z M5a: skříň, automatické rozložení, ruční přesun přístroje a přívod
 * z vývodu nadřazeného rozvaděče. Rozložení spouští uživatel tlačítkem; ruční polohy
 * (`slot.manual`) a zamčené přístroje nemění.
 */

type D = Draft<Project>;

function panelOf(d: D | Project, id: Id) {
  const p = d.panels[id];
  if (!p) throw new CommandError(`Rozvaděč ${id} neexistuje.`);
  return p;
}

/** Vstup pro rozložení: přístroje rozvaděče s příznakem ruční polohy. */
export function layoutInput(project: Project, panelId: Id): LayoutDevice[] {
  return Object.values(project.panelDevices)
    .filter((pd) => pd.panelId === panelId)
    .map((pd) => ({
      id: pd.id,
      kind: pd.kind,
      label: pd.label,
      poles: pd.poles,
      channels: pd.channels,
      channelType: pd.channelType,
      modules: pd.modules,
      rcdId: pd.rcdId,
      slot: pd.slot ? { row: pd.slot.row, index: pd.slot.index } : null,
      pinned: pd.locked || (pd.slot?.manual ?? false),
    }));
}

/** Návrh rozložení rozvaděče bez změny modelu (pro náhled a nálezy). */
export function previewPanelLayout(project: Project, panelId: Id): LayoutResult {
  const panel = panelOf(project, panelId);
  return planPanelLayout(layoutInput(project, panelId), panel.enclosure);
}

export interface EnclosureFields {
  rows?: number | null;
  modulesPerRow?: number | null;
  mounting?: EnclosureMounting | null;
  reservePct?: number | null;
  manufacturer?: string | null;
  type?: string | null;
}

export const updateEnclosure = defineCommand<EnclosureFields & { panelId: Id }>(
  'panel.enclosure',
  (d, { panelId, ...f }) => {
    const p = panelOf(d, panelId);
    const count = (v: number | null | undefined, name: string) => {
      if (v !== undefined && v !== null && !(Number.isInteger(v) && v > 0))
        throw new CommandError(`${name} musí být kladné celé číslo.`);
    };
    count(f.rows, 'Počet řad');
    count(f.modulesPerRow, 'Počet modulů na řadu');
    if (
      f.reservePct !== undefined &&
      f.reservePct !== null &&
      !(f.reservePct >= 0 && f.reservePct <= 100)
    )
      throw new CommandError('Rezerva musí být 0–100 %.');
    const e: PanelEnclosure = p.enclosure;
    for (const [k, v] of Object.entries(f))
      if (v !== undefined)
        (e as unknown as Record<string, unknown>)[k] = typeof v === 'string' ? v.trim() || null : v;
  },
);

/**
 * Automatické rozložení (SPEC Modul 5). Nastaví polohy přístrojů bez ruční polohy; nezadanou
 * skříň doplní nejmenší typickou velikostí. `resetManual` zahodí i ruční polohy (ne zamčené).
 */
export const layoutPanel = defineCommand<{ panelId: Id; resetManual?: boolean }>(
  'panel.layout',
  (d, { panelId, resetManual }) => {
    const p = panelOf(d, panelId);
    if (resetManual)
      for (const pd of Object.values(d.panelDevices))
        if (pd.panelId === panelId && !pd.locked && pd.slot?.manual) pd.slot = null;
    const r = planPanelLayout(layoutInput(d as Project, panelId), p.enclosure);
    if (r.chosenEnclosure && (p.enclosure.rows === null || p.enclosure.modulesPerRow === null)) {
      p.enclosure.rows = r.chosenEnclosure.rows;
      p.enclosure.modulesPerRow = r.chosenEnclosure.modulesPerRow;
    }
    for (const [id, slot] of Object.entries(r.slots)) {
      const pd = d.panelDevices[id as Id]!;
      if (pd.locked || pd.slot?.manual) continue;
      pd.slot = slot ? { ...slot, manual: false } : null;
    }
  },
);

/** Ruční poloha přístroje na řadě a modulu; překryv a výjezd z lišty odmítne. */
export function placeAtSlot(d: D, id: Id, row: number, index: number): void {
  const pd = d.panelDevices[id]!;
  const e = panelOf(d, pd.panelId).enclosure;
  const w = Math.max(1, Math.ceil(defaultModules(pd)));
  if (!Number.isInteger(row) || !Number.isInteger(index) || row < 0 || index < 0)
    throw new CommandError('Neplatná poloha.');
  if (
    (e.rows !== null && row >= e.rows) ||
    (e.modulesPerRow !== null && index + w > e.modulesPerRow)
  )
    throw new CommandError(`${pd.label} se sem nevejde.`);
  for (const o of Object.values(d.panelDevices)) {
    if (o.id === id || o.panelId !== pd.panelId || !o.slot || o.slot.row !== row) continue;
    const ow = Math.max(1, Math.ceil(defaultModules(o)));
    if (index < o.slot.index + ow && o.slot.index < index + w)
      throw new CommandError(`Místo zabírá ${o.label}.`);
  }
  pd.slot = { row, index, manual: true };
}

/** Přesun přístroje myší na řadu a modul; poloha se stane ruční. Překryv a výjezd z lišty odmítne. */
export const movePanelDevice = defineCommand<{ id: Id; row: number; index: number }>(
  'panelDevice.move',
  (d, { id, row, index }) => {
    const pd = d.panelDevices[id];
    if (!pd) throw new CommandError(`Přístroj ${id} neexistuje.`);
    if (pd.locked) throw new CommandError(`${pd.label} je zamčený.`);
    placeAtSlot(d, id, row, index);
  },
);

/** Vrátí přístroj automatickému rozložení (zruší ruční polohu). */
export const unpinPanelDevice = defineCommand<{ id: Id }>('panelDevice.unpin', (d, { id }) => {
  const pd = d.panelDevices[id];
  if (!pd) throw new CommandError(`Přístroj ${id} neexistuje.`);
  if (pd.slot) pd.slot.manual = false;
});

/** Je `ancestor` v řetězu napájení nad `panelId` (nebo jím samým)? */
function feedsInto(d: D, ancestor: Id, panelId: Id): boolean {
  const seen = new Set<Id>();
  let cur: Id | null = ancestor;
  while (cur && !seen.has(cur)) {
    if (cur === panelId) return true;
    seen.add(cur);
    cur = d.panels[cur]?.fedFrom ?? null;
  }
  return false;
}

/**
 * Přívod podružného rozvaděče z vývodu (jistič, RCBO) nadřazeného (M5 Q34). Nastaví i
 * `fedFrom`; null = bez přívodu (hlavní rozvaděč). Cyklus v napájení odmítne.
 */
export const setPanelFeed = defineCommand<{ panelId: Id; feedDeviceId: Id | null }>(
  'panel.feed',
  (d, { panelId, feedDeviceId }) => {
    const p = panelOf(d, panelId);
    if (feedDeviceId === null) {
      p.feedDeviceId = null;
      p.fedFrom = null;
      return;
    }
    const feed = d.panelDevices[feedDeviceId];
    if (!feed) throw new CommandError(`Přístroj ${feedDeviceId} neexistuje.`);
    if (feed.kind !== 'breaker' && feed.kind !== 'rcbo')
      throw new CommandError(`${feed.label} není jistič – přívod musí být z vývodu.`);
    if (feed.panelId === panelId)
      throw new CommandError('Rozvaděč nemůže být napájen sám ze sebe.');
    if (feedsInto(d, feed.panelId, panelId))
      throw new CommandError('Rozvaděč nemůže být napájen sám ze sebe.');
    const taken = Object.values(d.panels).find(
      (o) => o.id !== panelId && o.feedDeviceId === feedDeviceId,
    );
    if (taken) throw new CommandError(`Vývod ${feed.label} už napájí rozvaděč ${taken.label}.`);
    p.feedDeviceId = feedDeviceId;
    p.fedFrom = feed.panelId;
  },
);
