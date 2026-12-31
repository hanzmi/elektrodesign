import type { Id } from '@ed/core';
import type { FloorTrade } from '@ed/electrical';
import { create } from 'zustand';
import type { View } from './editor/view';
import { useProjectStore } from './store';

const KEY = 'ed.onsite';
const load = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};

/** Režim na stavbě: výkres jen ke čtení a Řízení. Patří k zařízení, do projektu se neukládá. */
export const useOnSite = create<{
  on: boolean;
  trade: FloorTrade;
  /** Místo podlaží plány základů krok za krokem. */
  foundation: boolean;
  /** Přiblížení výkresu, aby po návratu ze Řízení zůstalo. */
  view: { floorId: Id; at: View } | null;
}>(() => ({ on: load(), trade: 'electrical', foundation: false, view: null }));

export function setOnSite(on: boolean) {
  if (on) {
    const s = useProjectStore.getState();
    s.setTool('select');
    s.setHome(null);
    s.setMainView('plan');
  }
  useOnSite.setState({ on, view: null });
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* Volba platí pro tuto relaci. */
  }
}
