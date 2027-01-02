import type { EarthLeadItemKind, Id, Project } from '@ed/core';
import { type EarthJoint, earthingNetwork, protectionLayers, protectionUse } from '@ed/services';
import { cutStock } from './cut-stock';

/** Klíč řádku výkazu; pod ním je i cena. */
export const earthJointKey = (
  kind: 'clamp' | 'protection' | EarthLeadItemKind,
  name: string,
  code: string,
  unit: 'ks' | 'g' | 'm',
) => 'earthJoint:' + JSON.stringify([kind, name, code, unit]);

export interface EarthPurchaseLine {
  kind: 'clamp' | 'protection';
  name: string;
  code: string;
  unit: 'ks' | 'g' | 'm';
  /** Počet spojů, na které položka jde. */
  joints: number;
  nodeIds: Id[];
  /** Spotřeba podle spojů; stejný výrobek ve dvou vrstvách má na spoj dva kusy. */
  each: (number | null)[];
  /** Spotřeba; null = u některého detailu není zadaná. */
  qty: number | null;
  /** Balení k nákupu a zbytek; null = balení není zadané nebo je spotřeba neúplná. */
  packs: { size: number; count: number; rest: number } | null;
  /** Kus na spoj je delší než role a z jednoho kusu nejde vyrobit. */
  tooLong: boolean;
}
export interface EarthPurchase {
  lines: EarthPurchaseLine[];
  /** Spoje podle druhu a kolik z nich má vše určené. */
  counts: { kind: EarthJoint['kind']; count: number; ready: number }[];
}

/** Svorky a ochrana spojů. Balení se zaokrouhlí až po sečtení stejného výrobku. */
export function earthingPurchase(p: Project): EarthPurchase {
  const { joints } = earthingNetwork(p);
  const rows = new Map<
    string,
    Omit<EarthPurchaseLine, 'packs' | 'tooLong' | 'joints' | 'each'> & {
      packSize: number | null;
      each: { id: Id; qty: number | null }[];
    }
  >();
  const add = (
    row: Pick<EarthPurchaseLine, 'kind' | 'name' | 'code' | 'unit'> & { packSize: number | null },
    id: Id,
    qty: number | null,
  ) => {
    const key = JSON.stringify([row.kind, row.name, row.code, row.unit, row.packSize]);
    const old = rows.get(key) ?? { ...row, nodeIds: [], qty: 0, each: [] };
    // dvě vrstvy stejného výrobku jsou dva kusy na jednom spoji
    if (old.nodeIds.at(-1) !== id) old.nodeIds.push(id);
    old.each.push({ id, qty });
    old.qty = old.qty === null || qty === null ? null : old.qty + qty;
    rows.set(key, old);
  };
  const counts = new Map<EarthJoint['kind'], { count: number; ready: number }>();
  for (const j of joints) {
    const c = counts.get(j.kind) ?? { count: 0, ready: 0 };
    counts.set(j.kind, { count: c.count + 1, ready: c.ready + (j.issues.length ? 0 : 1) });
    const clamp = j.detail?.clamp;
    // objednává se to, co je v nákresu osazené; chybějící svorku hlásí spoj
    if (clamp) add({ kind: 'clamp', unit: 'ks', ...pick(clamp) }, j.nodeId, j.clamps.fitted);
    for (const x of protectionLayers(j.detail))
      add(
        { kind: 'protection', ...pick(x), unit: x.unit },
        j.nodeId,
        protectionUse(j.detail!, x)?.qty ?? null,
      );
  }
  return {
    counts: [...counts].map(([kind, c]) => ({ kind, ...c })),
    lines: [...rows.values()].map(({ each, packSize, ...row }) => {
      const known = each.flatMap((x) => (x.qty === null ? [] : [{ id: x.id, mm: x.qty }]));
      // páska na spoj je jeden nepřerušený kus, proto rozhoduje skutečné dělení rolí
      const tooLong =
        row.unit === 'm' && packSize !== null && known.some((x) => x.mm > packSize + 1e-9);
      let packs: EarthPurchaseLine['packs'] = null;
      if (packSize !== null && row.qty !== null && !tooLong) {
        const count =
          row.unit === 'm'
            ? cutStock(
                known.map((x) => ({ ...x, mm: x.mm * 1000 })),
                packSize * 1000,
              ).units
            : Math.ceil(row.qty / packSize - 1e-9);
        packs = { size: packSize, count, rest: count * packSize - row.qty };
      }
      return { ...row, joints: row.nodeIds.length, each: each.map((x) => x.qty), packs, tooLong };
    }),
  };
}
const pick = (x: { name: string; code?: string; packSize: number | null }) => ({
  name: x.name,
  code: x.code ?? '',
  packSize: x.packSize,
});
