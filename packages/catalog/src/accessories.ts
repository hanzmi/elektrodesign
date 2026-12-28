import accessories from '../data/accessories.json';
import { extraProduct, extraProducts } from './schema';
import type { z } from 'zod';

export type PanelAccessory = Extract<z.output<typeof extraProduct>, { catalog: 'accessory' }>;

/** Příslušenství rozvaděče konkrétních výrobců s údaji opsanými z technických listů. */
export const PANEL_ACCESSORIES: readonly PanelAccessory[] = accessories.map((raw) => {
  const item = extraProduct.parse(raw);
  if (item.catalog !== 'accessory') throw Error('Neplatné příslušenství ' + item.code);
  return item;
});

/** Vestavěné příslušenství a vlastní položky projektu; stejný kód v projektu má přednost. */
export function panelAccessories(p: Parameters<typeof extraProducts>[0]) {
  const all = new Map(PANEL_ACCESSORIES.map((v) => [v.code, v]));
  for (const v of extraProducts(p)) if (v.catalog === 'accessory') all.set(v.code, v);
  return all;
}
