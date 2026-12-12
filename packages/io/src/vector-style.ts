/** Styl vektorových výkresů (M8a) – sdílí obrazovka, SVG i PDF; bez závislosti na pdf-lib. */

export type VectorStroke =
  'bus' | 'wire' | 'n' | 'pe' | 'thin' | 'frame' | 'wall' | 'symbol' | 'route' | 'hidden';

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
};
export const VECTOR_FONT = "'Noto Sans', Arial, sans-serif";
