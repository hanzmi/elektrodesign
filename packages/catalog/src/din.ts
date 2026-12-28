import din from '../data/din.json';
import { extraProduct, extraProducts } from './schema';
import type { z } from 'zod';

export type DinProduct = Extract<z.output<typeof extraProduct>, { catalog: 'din' }>;

/** Přístroje a svorky konkrétních výrobců s údaji opsanými z technických listů. */
export const DIN_PRODUCTS: readonly DinProduct[] = din.map((raw) => {
  const item = extraProduct.parse(raw);
  if (item.catalog !== 'din') throw Error('Neplatná položka DIN ' + item.code);
  return item;
});
const builtin = new Map(DIN_PRODUCTS.map((v) => [v.code, v]));

type OwnItems = Parameters<typeof extraProducts>[0];

/** Vestavěné přístroje a vlastní položky projektu; stejný kód v projektu má přednost. */
export function dinProducts(p: OwnItems): DinProduct[] {
  const all = new Map(builtin);
  for (const v of extraProducts(p)) if (v.catalog === 'din') all.set(v.code, v);
  return [...all.values()];
}

export function dinProduct(p: OwnItems, code: string | undefined): DinProduct | undefined {
  if (!code) return undefined;
  const own = p.catalogItems.filter((v) => v.code === code);
  const found = own.length ? extraProducts({ catalogItems: own }) : [];
  return found.find((v): v is DinProduct => v.catalog === 'din') ?? builtin.get(code);
}
