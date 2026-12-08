import type { Id, Project } from '@ed/core';
import { type Vec2, cross, distance, normalize, sub } from './vec2';

/** Nejmenší šířka otvoru při úpravě tažením (omezení editoru, ne hodnota z normy). */
export const MIN_OPENING_WIDTH_MM = 100;

/**
 * Standardní šířky dveří, na které křídlo při tažení úchytu „zapadne“
 * (požadavek uživatele, ne hodnota z normy). Editor je používá jen pro druh `door`.
 */
export const STANDARD_OPENING_WIDTHS_MM: readonly number[] = [600, 700, 800, 900, 1000];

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
  /** Šířky, na které otvor zapadne, když je výsledná šířka blíž než snapTolMm. */
  snapWidthsMm?: readonly number[];
  snapTolMm?: number;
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
  const tol = p.snapTolMm ?? 0;
  let best: number | null = null;
  for (const w of p.snapWidthsMm ?? []) {
    const fits = p.edge === 'end' ? a + w <= p.wallLengthMm : b - w >= 0;
    const d = Math.abs(b - a - w);
    if (fits && d <= tol && (best === null || d < Math.abs(b - a - best))) best = w;
  }
  if (best !== null) {
    if (p.edge === 'end') b = a + best;
    else a = b - best;
  }
  return { offsetMm: (a + b) / 2, widthMm: b - a };
}

export interface OpeningClearance {
  wallLengthMm: number;
  /** Líc sousední stěny u počátečního uzlu, měřeno podél osy od počátečního uzlu. */
  startFaceMm: number;
  /** Líc sousední stěny u koncového uzlu, měřeno podél osy od počátečního uzlu. */
  endFaceMm: number;
  /** Světlý odstup od líce u počátečního uzlu ke kraji otvoru. */
  beforeMm: number;
  /** Světlý odstup od kraje otvoru k líci u koncového uzlu. */
  afterMm: number;
}

/** Pod tímto sinem úhlu bereme napojenou stěnu jako přímé pokračování, ne jako překážku. */
const COLLINEAR_SIN = 0.1;

/**
 * Vzdálenost od uzlu k líci nejbližší napojené stěny, měřená podél osy stěny `wallId`.
 * Pro stěnu pod úhlem α je to (tloušťka / 2) / sin α. Volný konec dává 0.
 */
function faceOffsetAtNode(project: Project, wallId: Id, nodeId: Id, towards: Vec2): number {
  const node = project.wallNodes[nodeId]!;
  const dir = normalize(sub(towards, node));
  let face = 0;
  for (const other of Object.values(project.walls)) {
    if (other.id === wallId) continue;
    const farId =
      other.startNode === nodeId
        ? other.endNode
        : other.endNode === nodeId
          ? other.startNode
          : null;
    if (!farId) continue;
    const far = project.wallNodes[farId];
    if (!far) continue;
    const sin = Math.abs(cross(dir, normalize(sub(far, node))));
    if (sin < COLLINEAR_SIN) continue;
    face = Math.max(face, other.thicknessMm / 2 / sin);
  }
  return face;
}

/**
 * Světlé odstupy otvoru od líc sousedních stěn na obou koncích jeho stěny.
 * `override` dovolí spočítat odstupy pro rozpracovanou polohu/šířku (během tažení).
 */
export function openingClearance(
  project: Project,
  openingId: Id,
  override?: { offsetMm: number; widthMm: number } | null,
): OpeningClearance | null {
  const o = project.openings[openingId];
  const w = o && project.walls[o.wallId];
  const a = w && project.wallNodes[w.startNode];
  const b = w && project.wallNodes[w.endNode];
  if (!o || !w || !a || !b) return null;
  const len = distance(a, b);
  const { startMm, endMm } = openingEdges({ wallLengthMm: len, ...o, ...override });
  const startFaceMm = faceOffsetAtNode(project, w.id, w.startNode, b);
  const endFaceMm = len - faceOffsetAtNode(project, w.id, w.endNode, a);
  return {
    wallLengthMm: len,
    startFaceMm,
    endFaceMm,
    beforeMm: startMm - startFaceMm,
    afterMm: endFaceMm - endMm,
  };
}

const clampCenter = (center: number, widthMm: number, wallLengthMm: number) =>
  Math.min(Math.max(center, widthMm / 2), wallLengthMm - widthMm / 2);

/** Střed otvoru (offsetMm) pro zadaný světlý odstup od líce na jedné straně. */
export function offsetForClearance(p: {
  wallLengthMm: number;
  startFaceMm: number;
  endFaceMm: number;
  widthMm: number;
  side: 'before' | 'after';
  valueMm: number;
}): number {
  const center =
    p.side === 'before'
      ? p.startFaceMm + p.valueMm + p.widthMm / 2
      : p.endFaceMm - p.valueMm - p.widthMm / 2;
  return clampCenter(center, p.widthMm, p.wallLengthMm);
}

/** Nový střed otvoru při posunu tažením: zaokrouhlený na krok a držený na stěně. */
export function moveOpeningAlongWall(p: {
  wallLengthMm: number;
  widthMm: number;
  positionMm: number;
  stepMm?: number;
}): number {
  const step = p.stepMm ?? 10;
  return clampCenter(Math.round(p.positionMm / step) * step, p.widthMm, p.wallLengthMm);
}
