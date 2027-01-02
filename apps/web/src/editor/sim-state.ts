import type { Id } from '@ed/core';
import type { KnxSimState, KnxSimStep } from '@ed/electrical';
import { create } from 'zustand';
import { useProjectStore } from '../store';

/** Dočasný stav světel, ovládání a dveří. Nepatří do projektu, historie ani exportu. */
export interface SimValues {
  /** Jas v % a poměr kanálů podle společného světla; sdílí ho okno Osvětlení i 3D. */
  levels: Record<string, number>;
  mix: Record<string, number[]>;
  /** Průběh simulace KNX platný pro jednu podobu projektu. */
  knx: { project: unknown; state: KnxSimState; log: KnxSimStep[] } | null;
  /** Prvky, jejichž aktor v simulaci neposílá stav. */
  mute: Id[];
  /** Ručně spuštěné žaluzie v %, podle otvoru. */
  blinds: Record<string, number>;
  /** Otevřené dveře a okna procházky. */
  open: string[];
}
const EMPTY: SimValues = { levels: {}, mix: {}, knx: null, mute: [], blinds: {}, open: [] };
export const useSimState = create<SimValues & { set: (v: Partial<SimValues>) => void }>()(
  (set) => ({ ...EMPTY, set: (v) => set(v) }),
);
export const resetSim = () => useSimState.setState(EMPTY);
useProjectStore.subscribe((s, before) => {
  if (s.project.id !== before.project.id) resetSim();
});
