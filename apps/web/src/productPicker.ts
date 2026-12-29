import { type CatalogItem, textMatcher } from '@ed/catalog';
import type { Project } from '@ed/core';
import { create } from 'zustand';
import { catalogGroupOf } from './catalog-groups';
import { productRows } from './productRows';

type Row = ReturnType<typeof productRows>[number];
/** Obecný typ prvku, výrobek konkrétního výrobce, nebo položka, kterou přidal uživatel. */
export type ProductNature = 'generic' | 'product' | 'own';
export interface PickerRow extends Row {
  nature: ProductNature;
  /** Klíč názvu kategorie, například `catalog.group.sockets`. */
  group: string;
  /** Název kategorie, aby šlo hledat i „jistič OEZ“. */
  groupName: string;
}

const groupKey = ({ parameters: v }: Row): string => {
  switch (v.catalog) {
    case 'din':
      return `panelDevice.kind.${(v as { kind: string }).kind}`;
    case 'accessory':
      return `accessory.kind.${(v as { kind: string }).kind}`;
    case 'rack':
      return `rack.kind.${(v as { kind: string }).kind}`;
    case 'cable':
      return `picker.cable.${(v as { type: string }).type}`;
    case 'block':
      return 'picker.block';
    default:
      return `catalog.group.${catalogGroupOf(v as CatalogItem)}`;
  }
};

/** Všechny položky, které jde vybrat; vlastní nahradí vestavěnou se stejným kódem. */
export function pickerRows(
  p: Pick<Project, 'catalogItems'>,
  items: CatalogItem[],
  library: readonly { code: string }[],
  name: (group: string) => string,
): PickerRow[] {
  const own = new Set([...p.catalogItems, ...library].map((i) => i.code));
  const rows = new Map<string, PickerRow>();
  for (const r of productRows(p as Project, items)) {
    if (r.catalog === 'series') continue;
    const group = groupKey(r);
    rows.set(r.code, {
      ...r,
      nature: own.has(r.code) ? 'own' : r.manufacturer ? 'product' : 'generic',
      group,
      groupName: name(group),
    });
  }
  return [...rows.values()];
}

export interface PickerQuery {
  search: string;
  /** '' = všechny. */
  group: string;
  manufacturer: string;
  nature: '' | ProductNature;
  only: 'all' | 'star' | 'recent';
}
export const NO_QUERY: PickerQuery = {
  search: '',
  group: '',
  manufacturer: '',
  nature: '',
  only: 'all',
};
export const isFiltered = (q: PickerQuery) =>
  (Object.keys(NO_QUERY) as (keyof PickerQuery)[]).some((k) => q[k].trim() !== NO_QUERY[k]);

export function pickRows<T extends PickerRow>(
  rows: readonly T[],
  q: PickerQuery,
  { favorites, recent }: { favorites: readonly string[]; recent: readonly string[] },
): T[] {
  const match = textMatcher(q.search);
  const found = rows.filter(
    (r) =>
      (!q.group || r.group === q.group) &&
      (!q.manufacturer || r.manufacturer === q.manufacturer) &&
      (!q.nature || r.nature === q.nature) &&
      (q.only !== 'star' || favorites.includes(r.code)) &&
      (q.only !== 'recent' || recent.includes(r.code)) &&
      match([
        r.name,
        r.groupName,
        r.code,
        r.orderCode,
        r.manufacturer,
        (r.parameters as CatalogItem).series,
      ]),
  );
  // naposledy vybrané v pořadí výběru
  return q.only === 'recent'
    ? found.sort((a, b) => recent.indexOf(a.code) - recent.indexOf(b.code))
    : found;
}

/** Technické údaje výrobku: klíč názvu, hodnota a jednotka. Neznámé se nevypisují jako nula. */
export function productFacts(row: PickerRow): { key: string; value: number | string | boolean }[] {
  const out: { key: string; value: number | string | boolean }[] = [];
  const v = row.parameters as unknown as Record<string, unknown>;
  const add = (from: unknown, keys: readonly string[]) => {
    if (!from || typeof from !== 'object') return;
    for (const key of keys) {
      const value = (from as Record<string, unknown>)[key];
      if (typeof value === 'number' || typeof value === 'boolean') out.push({ key, value });
      else if (typeof value === 'string' && value) out.push({ key, value });
    }
  };
  add(v, ['series', 'defaultHeightMm', 'frameSlots', 'defaultCable']);
  add(v['electrical'], ['powerW', 'phases', 'ownCircuit', 'rcdRequired']);
  const strip = v['stripProfile'] as { cool?: unknown } | undefined;
  add(strip, ['watts', 'lumens']);
  add(v['led'], ['voltageV', 'channels', 'digital']);
  add(v['knx'], ['busCurrentMa', 'channels']);
  add(v['lowVoltage'], ['dataPorts', 'coaxPorts', 'poeW', 'speedMbps']);
  add(v['parameters'], [
    'modules',
    'poles',
    'ratedCurrentA',
    'characteristic',
    'breakingKa',
    'residualMa',
    'rcdType',
    'channels',
    'busCurrentMa',
    'dcVoltageV',
    'dcPowerW',
    'channelMaxA',
    'inputMaxA',
  ]);
  add(v['technical'], [
    'modules',
    'poles',
    'ratedCurrentA',
    'lengthMm',
    'widthMm',
    'heightMm',
    'depthMm',
    'powerLossW',
    'efficiencyPct',
    'crossSectionMm2',
    'levels',
  ]);
  if (row.catalog === 'rack')
    add(v, ['heightU', 'ports', 'poeBudgetW', 'depthMm', 'powerW', 'driveBays']);
  if (row.catalog === 'block') add(v, ['length', 'height', 'depth']);
  if (row.catalog === 'accessory') add(v, ['packQty']);
  return out;
}

type Fact = string | number | boolean;
/** Údaje, ve kterých se dva výrobky liší; null = výrobek údaj neuvádí. */
export function productChanges(a: PickerRow, b: PickerRow) {
  const of = (r: PickerRow) =>
    new Map<string, Fact | null>([
      ['manufacturer', r.manufacturer],
      ['price', r.priceCzk],
      ...productFacts(r).map(({ key, value }) => [key, value] as const),
    ]);
  const [from, to] = [of(a), of(b)];
  return [...new Set([...from.keys(), ...to.keys()])].flatMap((key) => {
    const [x, y] = [from.get(key) ?? null, to.get(key) ?? null];
    return x === y ? [] : [{ key, from: x, to: y }];
  });
}

interface Kept extends PickerQuery {
  selected: string | null;
  scroll: number;
}
/** Rozepsané hledání a místo v seznamu pro každé místo, odkud se výběr otevírá. */
export const usePickerMemory = create<Record<string, Kept>>(() => ({}));
export const EMPTY_PICK: Kept = { ...NO_QUERY, selected: null, scroll: 0 };
export const keepPick = (place: string, patch: Partial<Kept>) =>
  usePickerMemory.setState((s) => ({ [place]: { ...(s[place] ?? EMPTY_PICK), ...patch } }));
