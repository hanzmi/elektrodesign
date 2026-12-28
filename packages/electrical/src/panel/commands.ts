import {
  dropDrawnCables,
  type CommandContext,
  CommandError,
  type EnclosureMounting,
  type Id,
  type PanelDevice,
  type PanelEnclosure,
  type Project,
  defineCommand,
  isId,
} from '@ed/core';
import { type PanelAccessoryKind, panelAccessories } from '@ed/catalog';
import type { Draft } from 'immer';
import { z } from 'zod';
import { dcFuse, fuseDevice, railDevices } from '../dc-fuse';
import {
  type LayoutDevice,
  type LayoutResult,
  FUSE_MODULES,
  MODULE_WIDTH_MM,
  fuseOwner,
  railWidth,
  insertInRow,
  planPanelLayout,
} from './layout';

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
  return railDevices(project, panelId).map((pd) => ({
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

/** Příslušenství, které zabírá místo na DIN liště. */
const RAIL_ACCESSORIES: readonly PanelAccessoryKind[] = [
  'block',
  'terminal',
  'endClamp',
  'partition',
];

/** Místo na lištách pro svorky a držáky z příslušenství, moduly po polovinách nahoru. */
export function accessoryModules(p: Project, panelId: Id): number {
  const used = Object.entries(p.panels[panelId]?.accessories ?? {});
  if (!used.length) return 0;
  const products = panelAccessories(p);
  const mm = used.reduce((n, [code, qty]) => {
    const v = products.get(code);
    return v && RAIL_ACCESSORIES.includes(v.kind) ? n + qty * (v.technical?.widthMm ?? 0) : n;
  }, 0);
  return Math.ceil((mm / MODULE_WIDTH_MM) * 2 - 1e-9) / 2;
}

const layoutEnclosure = (p: Project, panelId: Id) => ({
  ...panelOf(p, panelId).enclosure,
  extraModules: accessoryModules(p, panelId),
});

/** Návrh rozložení rozvaděče bez změny modelu (pro náhled a nálezy). */
export function previewPanelLayout(project: Project, panelId: Id): LayoutResult {
  return planPanelLayout(layoutInput(project, panelId), layoutEnclosure(project, panelId));
}

export interface EnclosureFields {
  rows?: number | null;
  modulesPerRow?: number | null;
  mounting?: EnclosureMounting | null;
  reservePct?: number | null;
  manufacturer?: string | null;
  type?: string | null;
  /** Vnější rozměry skříně (šířka, výška, hloubka), mm. */
  dimensionsMm?: [number, number, number] | null;
  /** Ztráty, které skříň podle výrobce odvede, W, a oteplení, pro které to platí, K. */
  maxLossW?: number | null;
  maxRiseK?: number | null;
}

export const updateEnclosure = defineCommand<EnclosureFields & { panelId: Id }>(
  'panel.enclosure',
  (d, { panelId, ...f }) => {
    const p = panelOf(d, panelId);
    if (p.locked) throw new CommandError(`Rozvaděč ${p.label} je zamčený.`);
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
    for (const v of [f.maxLossW, f.maxRiseK, ...(f.dimensionsMm ?? [])])
      if (v !== undefined && v !== null && !(Number.isFinite(v) && v > 0))
        throw new CommandError('Rozměry, ztráty a oteplení skříně musí být kladné.');
    const e: PanelEnclosure = p.enclosure;
    for (const [k, v] of Object.entries(f))
      if (v !== undefined)
        (e as unknown as Record<string, unknown>)[k] = typeof v === 'string' ? v.trim() || null : v;
  },
);

/**
 * Počet kusů příslušenství v rozvaděči (hřeben, blok, záslepka, dutinka…); null = odebrat.
 * Neznámý kód jde jen odebrat nebo přepočítat, aby šel opravit projekt se smazaným výrobkem.
 */
export const setPanelAccessory = defineCommand<{ panelId: Id; code: string; qty: number | null }>(
  'panel.setAccessory',
  (d, { panelId, code, qty }) => {
    const p = panelOf(d, panelId);
    if (p.locked) throw new CommandError(`Rozvaděč ${p.label} je zamčený.`);
    const next: Record<string, number> = { ...p.accessories };
    if (qty === null) delete next[code];
    else {
      if (!Object.hasOwn(next, code) && !panelAccessories(d).has(code))
        throw new CommandError('Neznámé příslušenství ' + code);
      if (!Number.isInteger(qty) || qty < 1)
        throw new CommandError('Počet kusů musí být kladné celé číslo.');
      next[code] = qty;
    }
    if (Object.keys(next).length) p.accessories = next;
    else delete p.accessories;
  },
  z.strictObject({
    panelId: z.string().refine((v): v is Id => isId(v), 'Neplatné ID'),
    code: z.string().min(1),
    qty: z.int().positive().max(100_000).nullable(),
  }),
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
      for (const pd of Object.values(d.panelDevices)) {
        if (pd.panelId !== panelId || pd.locked) continue;
        if (pd.slot?.manual) pd.slot = null;
        if (pd.fuseSlot) pd.fuseSlot = null;
      }
    const r = planPanelLayout(
      layoutInput(d as Project, panelId),
      layoutEnclosure(d as Project, panelId),
    );
    if (r.chosenEnclosure && (p.enclosure.rows === null || p.enclosure.modulesPerRow === null)) {
      p.enclosure.rows = r.chosenEnclosure.rows;
      p.enclosure.modulesPerRow = r.chosenEnclosure.modulesPerRow;
    }
    for (const [id, slot] of Object.entries(r.slots)) {
      const pd = d.panelDevices[id as Id];
      // pojistky na liště mají vždy ruční polohu
      if (!pd || pd.locked || pd.slot?.manual) continue;
      pd.slot = slot ? { ...slot, manual: false } : null;
    }
  },
);

/**
 * Ruční poloha přístroje na řadě a modulu. Na obsazeném místě se sousedé rozestoupí (zamčené
 * a pro automatiku i ruční zůstanou); když se do řady nevejde, příkaz ji odmítne.
 */
export function placeAtSlot(d: D, id: Id, row: number, index: number, ctx: CommandContext): void {
  const owner = fuseOwner(id);
  const pd = owner ? fuseDevice(d.panelDevices[owner] as PanelDevice) : d.panelDevices[id]!;
  const e = panelOf(d, pd.panelId).enclosure;
  const w = railWidth(pd);
  if (
    !Number.isInteger(row) ||
    !Number.isInteger(owner ? index / FUSE_MODULES : index) ||
    row < 0 ||
    index < 0
  )
    throw new CommandError('Neplatná poloha.');
  if (
    (e.rows !== null && row >= e.rows) ||
    (e.modulesPerRow !== null && index + w > e.modulesPerRow)
  )
    throw new CommandError(`${pd.label} se sem nevejde.`);
  const items = railDevices(d as Project, pd.panelId)
    .filter((o) => o.id !== id && o.slot?.row === row)
    .map((o) => ({
      id: o.id,
      index: o.slot!.index,
      w: railWidth(o),
      fixed: o.locked || (ctx.actor === 'automation' && (o.origin === 'manual' || o.slot!.manual)),
    }));
  const from = pd.slot?.row === row ? pd.slot.index : null;
  const r = insertInRow(items, { w, from }, index, e.modulesPerRow ?? Infinity);
  if (!r) {
    const wall = items.find((o) => o.fixed && index < o.index + o.w && o.index < index + w);
    throw new CommandError(
      wall
        ? `Místo zabírá ${d.panelDevices[fuseOwner(wall.id) ?? wall.id]!.label} a nejde posunout.`
        : `${pd.label} se sem nevejde, řada je plná.`,
    );
  }
  for (const o of items) {
    const of = fuseOwner(o.id);
    const slot = of ? d.panelDevices[of]!.fuseSlot! : d.panelDevices[o.id]!.slot!;
    if (slot.index !== r.others[o.id]) slot.index = r.others[o.id]!;
  }
  const slot = { row, index: r.self, manual: true };
  if (owner) d.panelDevices[owner]!.fuseSlot = slot;
  else d.panelDevices[id]!.slot = slot;
}

/**
 * Přesun přístroje nebo pojistky (`fuseRailId`) myší na řadu a modul; poloha se stane ruční
 * a sousedé se rozestoupí.
 */
export const movePanelDevice = defineCommand<{ id: Id; row: number; index: number }>(
  'panelDevice.move',
  (d, { id, row, index }, ctx) => {
    const owner = fuseOwner(id);
    const pd = d.panelDevices[owner ?? id];
    if (!pd) throw new CommandError(`Přístroj ${id} neexistuje.`);
    if (owner && !dcFuse(d as Project, pd as PanelDevice)?.fitted)
      throw new CommandError(`${pd.label} nemá v přívodu pojistku.`);
    if (pd.locked) throw new CommandError(`${pd.label} je zamčený.`);
    placeAtSlot(d, id, row, index, ctx);
  },
);

/** Vrátí pojistku aktoru z lišty přístrojů mezi řadové svorky. */
export const parkPanelFuse = defineCommand<{ id: Id }>('panelDevice.parkFuse', (d, { id }) => {
  const pd = d.panelDevices[id];
  if (!pd) throw new CommandError(`Přístroj ${id} neexistuje.`);
  if (pd.locked) throw new CommandError(`${pd.label} je zamčený.`);
  pd.fuseSlot = null;
});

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
    const parent = feedDeviceId === null ? null : d.panelDevices[feedDeviceId]?.panelId;
    if (feedDeviceId === null) {
      dropDrawnCables(d, p.deviceId);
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
    if (p.fedFrom !== parent) dropDrawnCables(d, p.deviceId);
    p.feedDeviceId = feedDeviceId;
    p.fedFrom = feed.panelId;
  },
);
