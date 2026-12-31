/** Styl vektorových výkresů (M8a) – sdílí obrazovka, SVG i PDF; bez závislosti na pdf-lib. */

import type { PipeStroke } from '@ed/core';

export type VectorStroke =
  | 'bus'
  | 'wire'
  | 'n'
  | 'pe'
  | 'thin'
  | 'frame'
  | 'wall'
  | 'symbol'
  | 'route'
  | 'hidden'
  | 'mask'
  | 'shade'
  | 'shadeDark'
  | PipeStroke;

/** Tloušťka (mm), barva a čárkování čar; stejné pro obrazovku, SVG i PDF. */
export const VECTOR_STROKES: Record<
  VectorStroke,
  { width: number; color: string; dash: number[] | null }
> = {
  bus: { width: 0.7, color: '#101828', dash: null },
  wire: { width: 0.25, color: '#101828', dash: null },
  thin: { width: 0.18, color: '#344054', dash: null },
  frame: { width: 0.35, color: '#101828', dash: null },
  n: { width: 0.25, color: '#1d4ed8', dash: [2, 1] },
  pe: { width: 0.25, color: '#15803d', dash: [3, 1, 0.6, 1] },
  // výkres podlaží (M8b): stěna v řezu (s výplní), značka prvku, trasa, pomocná čára (otevírání dveří)
  wall: { width: 0.35, color: '#344054', dash: null },
  symbol: { width: 0.25, color: '#b42318', dash: null },
  route: { width: 0.35, color: '#b42318', dash: [3, 1.5] },
  hidden: { width: 0.13, color: '#667085', dash: [1.5, 1] },
  // bílý podklad pod značkou, aby její zkratku neškrtala čára ani stěna
  mask: { width: 0.1, color: '#ffffff', dash: null },
  // výplně montážních listů, rozlišitelné i v černobílém tisku
  shade: { width: 0.1, color: '#eceff3', dash: null },
  shadeDark: { width: 0.1, color: '#c3c9d2', dash: null },
  // potrubí a vodiče uzemnění; stejná média se liší i čárkou, aby šla rozeznat v černobílém tisku
  cold: { width: 0.5, color: '#0b78d0', dash: null },
  hot: { width: 0.5, color: '#c92a2a', dash: [5, 1.5] },
  circulation: { width: 0.35, color: '#c2255c', dash: [4, 1, 0.6, 1] },
  irrigation: { width: 0.5, color: '#0c8599', dash: [2, 1] },
  sewage: { width: 0.9, color: '#6b4a2b', dash: null },
  supplyAir: { width: 0.9, color: '#1c7ed6', dash: null },
  extractAir: { width: 0.9, color: '#b86a00', dash: [6, 1.8] },
  outdoorAir: { width: 0.9, color: '#2b8a3e', dash: [6, 1.6, 1, 1.6] },
  exhaustAir: { width: 0.9, color: '#7a4b1f', dash: [2.5, 1.6] },
  electrode: { width: 0.7, color: '#4d7c0f', dash: [6, 1.5, 1, 1.5] },
  airTermination: { width: 0.5, color: '#7a5af8', dash: null },
  downConductor: { width: 0.7, color: '#155eef', dash: null },
  bonding: { width: 0.35, color: '#5f6c00', dash: [2, 1] },
  // bez zadaného média
  water: { width: 0.5, color: '#0b78d0', dash: [1, 1] },
  heating: { width: 0.5, color: '#c4320a', dash: null },
  ventilation: { width: 0.9, color: '#4a6b7c', dash: [1, 1.5] },
  gas: { width: 0.5, color: '#a88400', dash: null },
  earthing: { width: 0.5, color: '#4d7c0f', dash: [1, 1] },
};
export const VECTOR_FONT = "'Noto Sans', Arial, sans-serif";
