import { absoluteTime } from '@ed/geometry';
import { create } from 'zustand';
import type { Backend } from './visual-three';

export interface VisualStats {
  firstMs: number;
  frameMs: number | null;
  geometries: number;
  textures: number;
  triangles: number;
}
export interface VisualState {
  /** Okamžik scény. Neukládá se do projektu, takže nemění historii ani výkaz. */
  utcMs: number;
  exposure: number;
  backend: Backend;
  lowPower: boolean;
  background: boolean;
  roof: boolean;
  ceilings: boolean;
  /** Okolní stavby, ploty a zeleň; jen obraz a stín. */
  around: boolean;
  furniture: boolean;
  /** Odkrýt zvolené podlaží shora. */
  open: boolean;
  stats: VisualStats | null;
  set: (v: Partial<Omit<VisualState, 'set'>>) => void;
}
/** Výchozí čas je letní odpoledne letošního roku, ať je hned vidět stín. */
const start = () =>
  absoluteTime({ date: `${new Date().getFullYear()}-06-21`, time: '15:00' }, 'Europe/Prague')!
    .utcMs;
/** Dočasný stav zobrazení, oddělený od projektu. */
export const useVisualState = create<VisualState>()((set) => ({
  utcMs: start(),
  exposure: 1,
  backend: 'webgl',
  lowPower: false,
  background: true,
  roof: true,
  ceilings: true,
  around: true,
  furniture: true,
  open: false,
  stats: null,
  set: (v) => set(v),
}));
