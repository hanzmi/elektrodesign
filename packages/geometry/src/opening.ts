/** Nejmenší šířka otvoru při úpravě tažením (omezení editoru, ne hodnota z normy). */
export const MIN_OPENING_WIDTH_MM = 100;

export interface OpeningSpan {
  wallLengthMm: number;
  /** Střed otvoru měřený od počátečního uzlu stěny. */
  offsetMm: number;
  widthMm: number;
}

/** Kraje otvoru měřené od počátečního uzlu stěny. */
export function openingEdges(o: OpeningSpan): { startMm: number; endMm: number } {
  return { startMm: o.offsetMm - o.widthMm / 2, endMm: o.offsetMm + o.widthMm / 2 };
}

export interface ResizeOpeningEdge extends OpeningSpan {
  edge: 'start' | 'end';
  /** Nová poloha taženého kraje podél stěny (mm od počátečního uzlu). */
  positionMm: number;
  /** Krok zaokrouhlení kraje, výchozí 10 mm. */
  stepMm?: number;
}

/**
 * Nová šířka a střed otvoru po tažení jednoho kraje. Protější kraj zůstává na místě,
 * tažený kraj se zaokrouhlí na krok a omezí na stěnu a minimální šířku.
 */
export function resizeOpeningEdge(p: ResizeOpeningEdge): { offsetMm: number; widthMm: number } {
  const step = p.stepMm ?? 10;
  const { startMm, endMm } = openingEdges(p);
  const pos = Math.round(p.positionMm / step) * step;
  let a = startMm;
  let b = endMm;
  if (p.edge === 'end') b = Math.min(Math.max(pos, a + MIN_OPENING_WIDTH_MM), p.wallLengthMm);
  else a = Math.max(Math.min(pos, b - MIN_OPENING_WIDTH_MM), 0);
  return { offsetMm: (a + b) / 2, widthMm: b - a };
}
