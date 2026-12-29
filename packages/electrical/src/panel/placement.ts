import { dinProduct } from '@ed/catalog';
import type { Id, PanelDevice, PanelDeviceKind, Project } from '@ed/core';
import { fuseDevice, railDevices } from '../dc-fuse';
import { FUSE_MODULES, firstFreeSlot, fuseOwner, insertInRow, railWidth } from './layout';

/**
 * Osazení přístroje na lištu: jedna odpověď pro příkaz, náhled při tažení i klávesnici. Na
 * obsazeném místě se sousedé rozestoupí; co přístroj zabere, koho posune nebo proč to nejde.
 */

/** Rozměr skříně: počet řad a modulů na řadu; null = nezadaný, neomezuje. */
export interface RailSize {
  rows: number | null;
  perRow: number | null;
}

export interface Placement {
  row: number;
  /** Modul, na kterém přístroj skončí (od 0). */
  index: number;
  /** Šířka v modulech. */
  w: number;
  /** Sousedé, kteří uhnou. */
  moved: { id: Id; label: string; index: number }[];
  /** Místa všech ostatních přístrojů řady po vložení. */
  others: Record<Id, number>;
  /** Proč přístroj na místo nejde; null = jde. */
  refusal: string | null;
}

/** Co o přístroji stačí vědět k osazení. */
export type RailItem = Pick<
  PanelDevice,
  'id' | 'label' | 'panelId' | 'slot' | 'kind' | 'poles' | 'channels' | 'modules'
> &
  Partial<Pick<PanelDevice, 'channelType'>>;

/** Přístroj, který se teprve osazuje; šířku konkrétního výrobku dá technický list. */
export function newRailItem(
  p: Project,
  panelId: Id,
  { kind, modelCode, label }: { kind: PanelDeviceKind; modelCode?: string; label: string },
): RailItem {
  const m = dinProduct(p, modelCode)?.parameters;
  return {
    id: '' as Id,
    label,
    panelId,
    slot: null,
    kind,
    poles: m?.poles ?? null,
    channels: m?.channels ?? null,
    modules: m?.modules ?? null,
    channelType: m?.channelType ?? null,
  };
}

const te = (n: number) => `${n.toLocaleString('cs-CZ')} TE`;

/** Rozměr skříně rozvaděče. */
export const railSize = (p: Project, panelId: Id): RailSize => ({
  rows: p.panels[panelId]?.enclosure.rows ?? null,
  perRow: p.panels[panelId]?.enclosure.modulesPerRow ?? null,
});

/** Přístroj, nebo pojistka aktoru podle `fuseRailId`. */
function railDevice(p: Project, id: Id): PanelDevice | undefined {
  const owner = fuseOwner(id);
  const pd = p.panelDevices[owner ?? id];
  return pd && owner ? fuseDevice(pd) : pd;
}

/**
 * Co se stane, když `pd` dostane místo `index` v řadě. `pd` může být přístroj, který v rozvaděči
 * ještě není. `keep` označí přístroje, které uhnout nesmějí.
 */
export function checkPlacement(
  p: Project,
  pd: RailItem,
  row: number,
  index: number,
  {
    size = railSize(p, pd.panelId),
    keep = (o) => o.locked,
  }: { size?: RailSize; keep?: (o: PanelDevice) => boolean } = {},
): Placement {
  const w = railWidth(pd);
  const label = pd.label || 'Přístroj';
  const { rows, perRow } = size;
  const no = (refusal: string): Placement => ({ row, index, w, moved: [], others: {}, refusal });
  if (
    !Number.isInteger(row) ||
    !Number.isInteger(fuseOwner(pd.id) ? index / FUSE_MODULES : index) ||
    row < 0 ||
    index < 0
  )
    return no('Neplatná poloha.');
  if (rows !== null && row >= rows)
    return no(`${label} se sem nevejde: řada ${row + 1} ve skříni není (počet řad ${rows}).`);
  if (perRow !== null && index + w > perRow)
    return no(
      `${label} se sem nevejde: zabere ${te(w)}, od modulu ${index + 1} zbývá do konce řady ${te(Math.max(0, perRow - index))}.`,
    );
  const neighbours = railDevices(p, pd.panelId).filter(
    (o) => o.id !== pd.id && o.slot?.row === row,
  );
  const items = neighbours.map((o) => ({
    id: o.id,
    index: o.slot!.index,
    w: railWidth(o),
    fixed: keep(o),
  }));
  const from = pd.slot?.row === row ? pd.slot.index : null;
  const r = insertInRow(items, { w, from }, index, perRow ?? Infinity);
  if (!r) {
    const wall = items.find((o) => o.fixed && index < o.index + o.w && o.index < index + w);
    const free = (perRow ?? 0) - items.reduce((s, o) => s + o.w, 0);
    return no(
      wall
        ? `Místo zabírá ${p.panelDevices[fuseOwner(wall.id) ?? wall.id]?.label ?? '?'} a nejde posunout.`
        : free < w
          ? `${label} se sem nevejde, řada je plná: zabere ${te(w)}, volno ${te(free)}.`
          : `${label} se sem nevejde, zamčené přístroje nejdou posunout.`,
    );
  }
  return {
    row,
    index: r.self,
    w,
    moved: neighbours
      .filter((o) => r.others[o.id] !== o.slot!.index)
      .map((o) => ({ id: o.id, label: o.label, index: r.others[o.id]! }))
      .sort((a, b) => a.index - b.index),
    others: r.others,
    refusal: null,
  };
}

export type Direction = 'left' | 'right' | 'up' | 'down';

/**
 * Nejbližší jiné místo ve směru šipky: v řadě první, kde přístroj opravdu změní polohu, mezi
 * řadami co nejblíž nynějšímu modulu. null = dál to nejde.
 */
export function stepPlacement(
  p: Project,
  id: Id,
  dir: Direction,
  size: { rows: number; perRow: number },
): Placement | null {
  const pd = railDevice(p, id);
  if (!pd?.slot) return null;
  const { row, index } = pd.slot;
  const step = fuseOwner(id) ? FUSE_MODULES : 1;
  const last = size.perRow - railWidth(pd);
  if (dir === 'left' || dir === 'right') {
    const by = dir === 'left' ? -step : step;
    for (let i = index + by; i >= 0 && i <= last; i += by) {
      const at = checkPlacement(p, pd, row, i, { size });
      if (!at.refusal && (at.index - index) * by > 0) return at;
    }
    return null;
  }
  const by = dir === 'up' ? -1 : 1;
  for (let r = row + by; r >= 0 && r < size.rows; r += by) {
    const places = Array.from({ length: Math.floor(last / step) + 1 }, (_, i) => i * step).sort(
      (a, b) => Math.abs(a - index) - Math.abs(b - index),
    );
    for (const i of places) {
      const at = checkPlacement(p, pd, r, i, { size });
      if (!at.refusal) return at;
    }
  }
  return null;
}

/** Přívod rozvaděče a co z něj vede dál, skříň a obsazení. */
export interface PanelOverview {
  panelId: Id;
  label: string;
  /** Vývod nadřazeného rozvaděče; `deviceId` null = znám jen rozvaděč. null = přípojka ze sítě. */
  feed: { panelId: Id; deviceId: Id | null } | null;
  /** Rozvaděče napájené odsud. */
  feeds: { panelId: Id; deviceId: Id | null }[];
  rows: number | null;
  perRow: number | null;
  /** Obsazené moduly v řadách skříně. */
  used: number;
  /** null = skříň není zadaná. */
  total: number | null;
  /** Nejdelší souvislé volné místo, TE; null = skříň není zadaná. */
  largestGap: number | null;
  /** Přístroje bez místa na liště. */
  unplaced: Id[];
}

export function panelOverview(p: Project, panelId: Id): PanelOverview {
  const panel = p.panels[panelId]!;
  const { rows, perRow } = railSize(p, panelId);
  const all = railDevices(p, panelId);
  const placed = all.filter((d) => d.slot && (rows === null || d.slot.row < rows));
  const occupied = placed.map((d) => ({ ...d.slot!, w: railWidth(d) }));
  let gap: number | null = null;
  if (rows !== null && perRow !== null)
    for (gap = perRow; gap > 0 && !firstFreeSlot(occupied, rows, perRow, gap);) gap--;
  return {
    panelId,
    label: panel.label,
    feed: panel.fedFrom ? { panelId: panel.fedFrom, deviceId: panel.feedDeviceId } : null,
    feeds: Object.values(p.panels)
      .filter((o) => o.fedFrom === panelId)
      .map((o) => ({ panelId: o.id, deviceId: o.feedDeviceId }))
      .sort((a, b) =>
        p.panels[a.panelId]!.label.localeCompare(p.panels[b.panelId]!.label, 'cs', {
          numeric: true,
        }),
      ),
    rows,
    perRow,
    used: occupied.reduce((s, o) => s + o.w, 0),
    total: rows !== null && perRow !== null ? rows * perRow : null,
    largestGap: gap,
    unplaced: all.filter((d) => !placed.includes(d)).map((d) => d.id),
  };
}
