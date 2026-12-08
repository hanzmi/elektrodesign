import type { Id, Opening, Project } from '@ed/core';
import { type Vec2, cross, distance, normalize, sub } from './vec2';
import type { WallAxis } from './plan';
import { projectOnSegment } from './segment';

/** Nejmenší šířka otvoru při úpravě tažením (omezení editoru, ne hodnota z normy). */
export const MIN_OPENING_WIDTH_MM = 100;

/**
 * Standardní šířky dveří, na které křídlo při tažení úchytu „zapadne“
 * (požadavek uživatele, ne hodnota z normy). Editor je používá jen pro dveře (otočné a do pouzdra).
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

/** Úsek stěny obsazený otvorem (mm od počátečního uzlu). */
export interface OccupiedSpan {
  startMm: number;
  endMm: number;
}

/** Tolerance dotyku dvou otvorů (zaokrouhlení), dotyk krajů je dovolený. */
const TOUCH_EPS_MM = 0.5;

/**
 * Úsek stěny, který otvor obsadí. Dveře do pouzdra navíc zabírají pouzdro vedle otvoru
 * na straně `swing.hinge`; jeho délka je šířka křídla (zjednodušení, ne údaj výrobce).
 */
export function openingWallSpan(
  o: Pick<Opening, 'kind' | 'offsetMm' | 'widthMm' | 'swing'>,
): OccupiedSpan {
  const startMm = o.offsetMm - o.widthMm / 2;
  const endMm = o.offsetMm + o.widthMm / 2;
  if (o.kind !== 'pocketDoor') return { startMm, endMm };
  return o.swing?.hinge === 'end'
    ? { startMm, endMm: endMm + o.widthMm }
    : { startMm: startMm - o.widthMm, endMm };
}

/**
 * Šířka úseku, který otvor i s pouzdrem obsadí, a posun středu otvoru proti středu toho úseku.
 * Editor s nimi umísťuje otvor tak, aby se na stěnu vešlo i pouzdro.
 */
export function openingSpanLayout(o: Pick<Opening, 'kind' | 'widthMm' | 'swing'>): {
  spanWidthMm: number;
  centerShiftMm: number;
} {
  const s = openingWallSpan({ ...o, offsetMm: 0 });
  const mid = (s.startMm + s.endMm) / 2;
  return { spanWidthMm: s.endMm - s.startMm, centerShiftMm: mid === 0 ? 0 : -mid };
}

/** Úseky stěny obsazené ostatními otvory (bez otvoru `exceptId`), seřazené podél stěny. */
export function occupiedOnWall(project: Project, wallId: Id, exceptId?: Id): OccupiedSpan[] {
  return Object.values(project.openings)
    .filter((o) => o.wallId === wallId && o.id !== exceptId)
    .map(openingWallSpan)
    .sort((x, y) => x.startMm - y.startMm);
}

/** Překrývá se úsek a–b s některým obsazeným úsekem? (dotyk krajů nevadí) */
export function overlapsOccupied(a: number, b: number, occupied: readonly OccupiedSpan[]): boolean {
  return occupied.some((o) => a < o.endMm - TOUCH_EPS_MM && b > o.startMm + TOUCH_EPS_MM);
}

/**
 * Nejbližší střed k `desiredMm`, kde se otvor šířky `widthMm` vejde na stěnu mezi ostatní otvory.
 * Vrátí null, když pro něj na stěně není místo.
 */
export function fitOpeningCenter(
  desiredMm: number,
  widthMm: number,
  wallLengthMm: number,
  occupied: readonly OccupiedSpan[],
): number | null {
  const sorted = [...occupied].sort((x, y) => x.startMm - y.startMm);
  const gaps: [number, number][] = [];
  let from = 0;
  for (const o of sorted) {
    if (o.startMm > from) gaps.push([from, o.startMm]);
    from = Math.max(from, o.endMm);
  }
  if (wallLengthMm > from) gaps.push([from, wallLengthMm]);
  let best: number | null = null;
  for (const [g0, g1] of gaps) {
    if (g1 - g0 < widthMm - TOUCH_EPS_MM) continue;
    const c = Math.min(Math.max(desiredMm, g0 + widthMm / 2), g1 - widthMm / 2);
    if (best === null || Math.abs(c - desiredMm) < Math.abs(best - desiredMm)) best = c;
  }
  return best;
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
  /** Ostatní otvory na stěně; tažený kraj se o ně zastaví. */
  occupied?: readonly OccupiedSpan[];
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
  // meze taženého kraje: konec stěny nebo nejbližší sousední otvor
  const occ = p.occupied ?? [];
  const upper = Math.min(
    p.wallLengthMm,
    ...occ.filter((o) => o.startMm >= a).map((o) => o.startMm),
  );
  const lower = Math.max(0, ...occ.filter((o) => o.endMm <= b).map((o) => o.endMm));
  if (p.edge === 'end') b = Math.min(Math.max(pos, a + MIN_OPENING_WIDTH_MM), upper);
  else a = Math.max(Math.min(pos, b - MIN_OPENING_WIDTH_MM), lower);
  const tol = p.snapTolMm ?? 0;
  let best: number | null = null;
  for (const w of p.snapWidthsMm ?? []) {
    const fits = p.edge === 'end' ? a + w <= upper : b - w >= lower;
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
  override?: { wallId?: Id; offsetMm: number; widthMm: number } | null,
): OpeningClearance | null {
  const o = project.openings[openingId];
  const w = o && project.walls[override?.wallId ?? o.wallId];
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
  /** Ostatní otvory na stěně; otvor se mezi ně vejde do nejbližší volné mezery. */
  occupied?: readonly OccupiedSpan[];
}): number | null {
  const step = p.stepMm ?? 10;
  const desired = Math.round(p.positionMm / step) * step;
  if (!p.occupied?.length) return clampCenter(desired, p.widthMm, p.wallLengthMm);
  return fitOpeningCenter(desired, p.widthMm, p.wallLengthMm, p.occupied);
}

/**
 * Stěna a střed otvoru pro bod (kurzor při tažení): nejbližší stěna, jejíž líc je od bodu
 * nejvýš `toleranceMm` a na kterou se otvor šířky `widthMm` vejde. Střed se zaokrouhlí na krok
 * a drží otvor celý na stěně.
 */
export function placeOpeningOnWalls(
  walls: readonly WallAxis[],
  point: Vec2,
  widthMm: number,
  toleranceMm: number,
  /** Obsazené úseky dané stěny (ostatní otvory). */
  occupiedOn: (wallId: Id) => readonly OccupiedSpan[] = () => [],
  stepMm = 10,
): { wallId: Id; offsetMm: number } | null {
  let best: { wallId: Id; offsetMm: number; d: number } | null = null;
  for (const w of walls) {
    const len = distance(w.a, w.b);
    if (len < widthMm) continue;
    const pr = projectOnSegment(point, w.a, w.b);
    const d = pr.distance - w.thicknessMm / 2;
    if (d > toleranceMm || (best && d >= best.d)) continue;
    const offsetMm = moveOpeningAlongWall({
      wallLengthMm: len,
      widthMm,
      positionMm: pr.t * len,
      stepMm,
      occupied: occupiedOn(w.id),
    });
    if (offsetMm === null) continue;
    best = { wallId: w.id, offsetMm, d };
  }
  return best && { wallId: best.wallId, offsetMm: best.offsetMm };
}
