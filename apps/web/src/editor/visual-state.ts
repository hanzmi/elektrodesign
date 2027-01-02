import type { BuildPart, Id } from '@ed/core';
import type { BuildMoment, HiddenLayer } from '@ed/electrical';
import { WALK, type WalkBlock, absoluteTime } from '@ed/geometry';
import { create } from 'zustand';
import { useProjectStore } from '../store';
import type { Backend } from './visual-three';

export interface VisualStats {
  firstMs: number;
  frameMs: number | null;
  geometries: number;
  textures: number;
  triangles: number;
}
/** Postava procházky v souřadnicích projektu; směr 0 = vpravo ve výkresu, 90 = dolů. */
export interface Walker {
  x: number;
  y: number;
  feetMm: number;
  yawDeg: number;
  pitchDeg: number;
}
export interface HiddenView {
  layers: readonly HiddenLayer[];
  /** Krytí stavby, 1 = plná. */
  opacity: number;
  finishes: boolean;
  furniture: boolean;
  /** Výška vodorovného řezu nad ±0; null = bez řezu. */
  sectionMm: number | null;
  picked: string | null;
  isolate: boolean;
}
export const FINISHED: HiddenView = {
  ...{ layers: [], opacity: 1, finishes: true, furniture: true },
  ...{ sectionMm: null, picked: null, isolate: false },
};
/** Místo v čase stavby a části, které jsou dočasně odkryté. */
export interface BuildSel {
  at: BuildMoment;
  lifted: readonly BuildPart[];
}
export interface VisualState {
  /** day = slunce a obloha, lamps = jen svítidla, lux = mapa osvětlenosti na plochách. */
  light: 'day' | 'lamps' | 'lux';
  camera: 'orbit' | 'walk' | 'fly';
  walker: Walker | null;
  walkBlock: WalkBlock | null;
  eyeMm: number;
  fovDeg: number;
  speedMs: number;
  /** Značky ovladačů a světel ve scéně. */
  control: boolean;
  /** Ovladač vybraný kliknutím ve scéně. */
  controller: Id | null;
  hidden: HiddenView;
  /** null = hotový dům. */
  build: BuildSel | null;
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
  ...{ light: 'day', camera: 'orbit', walker: null, walkBlock: null },
  ...{ eyeMm: WALK.eyeMm, fovDeg: 70, speedMs: 1.4 },
  ...{ control: false, controller: null, hidden: FINISHED, build: null },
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
// místa a výběr patří jednomu projektu
useProjectStore.subscribe((s, before) => {
  if (s.project.id !== before.project.id)
    useVisualState.setState({
      ...{ camera: 'orbit', walker: null, walkBlock: null, controller: null, hidden: FINISHED },
      build: null,
    });
});
