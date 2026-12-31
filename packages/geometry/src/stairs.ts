import type { Id, Project, Stair } from '@ed/core';
import { areaM2 } from './polygon';
import { lineIntersection } from './segment';
import { type Vec2, add, distance, normalize, perpLeft, rotate, scale, sub } from './vec2';

export interface StairStep {
  polygon: Vec2[];
  /** Výška nášlapu nad podlahou spodního podlaží. */
  topMm: number;
  landing: boolean;
}
export interface StairTakeoff {
  stair: Stair;
  /** null = nad podlažím není další a výška není zadaná; výškové údaje pak chybí. */
  riseMm: number | null;
  riserMm: number | null;
  risers: number;
  /** 2 × výška + šířka stupně. */
  ruleMm: number | null;
  slopeDeg: number | null;
  /** Stupně a podesty od spodku; bez známé výšky mají `topMm` 0. */
  steps: StairStep[];
  /** Obrys celého schodiště. */
  outline: Vec2[];
  /** Výstupní čára od první hrany k poslední. */
  line: Vec2[];
  treadM2: number;
  riserM2: number | null;
  railingM: number | null;
  /** null = bez betonové desky nebo bez známé výšky. */
  concreteM3: number | null;
}

/** Výška od podlahy podlaží k podlaze nejbližšího vyššího; null = žádné není. */
export function floorRiseMm(p: Project, floorId: Id): number | null {
  const el = p.floors[floorId]?.elevationMm;
  if (el === undefined) return null;
  const above = p.floorOrder.flatMap((id) => {
    const z = p.floors[id]?.elevationMm;
    return z !== undefined && z > el ? [z - el] : [];
  });
  return above.length ? Math.min(...above) : null;
}

export function stairTakeoff(p: Project, s: Stair): StairTakeoff {
  const riseMm = s.riseMm ?? floorRiseMm(p, s.floorId);
  const risers = s.flights.reduce((a, b) => a + b, 0);
  const h = riseMm === null ? null : riseMm / risers;
  const w = s.widthMm;
  const b = s.treadMm;
  // výkres má osu y dolů: „vpravo“ ve směru výstupu je kladné otočení
  const right = s.turn === 'right' ? 1 : -1;
  let dir = rotate({ x: 1, y: 0 }, (s.rotationDeg * Math.PI) / 180);
  let at: Vec2 = { x: s.x, y: s.y };
  const line: Vec2[] = [at];
  const steps: StairStep[] = [];
  let done = 0;
  const box = (from: Vec2, d: Vec2, length: number, width = w, shift = 0): Vec2[] => {
    const n = perpLeft(d);
    const [l, r] = [scale(n, shift - width / 2), scale(n, shift + width / 2)];
    const to = add(from, scale(d, length));
    return [add(from, l), add(to, l), add(to, r), add(from, r)];
  };
  s.flights.forEach((n, i) => {
    for (let k = 0; k < n - 1; k++)
      steps.push({
        polygon: box(add(at, scale(dir, k * b)), dir, b),
        topMm: (done + k + 1) * (h ?? 0),
        landing: false,
      });
    at = add(at, scale(dir, (n - 1) * b));
    done += n;
    if (i === s.flights.length - 1) return void line.push(at);
    const depth = s.shape === 'quarter' ? w : (s.landingMm ?? w);
    const across = (s.shape === 'half' ? w + s.gapMm : 0) * right;
    steps.push({
      polygon: box(at, dir, depth, w + Math.abs(across), across / 2),
      topMm: done * (h ?? 0),
      landing: true,
    });
    const mid = add(at, scale(dir, depth / 2));
    if (s.shape === 'straight') at = add(at, scale(dir, depth));
    else if (s.shape === 'quarter') {
      line.push(mid);
      dir = scale(perpLeft(dir), right);
      at = add(mid, scale(dir, w / 2));
    } else {
      const side = scale(perpLeft(dir), across);
      line.push(mid, add(mid, side));
      at = add(at, side);
      dir = scale(dir, -1);
    }
  });
  const treadM2 = steps.reduce((a, x) => a + areaM2(x.polygon), 0);
  const slope = h === null ? null : Math.hypot(b, h);
  const goings = risers - s.flights.length;
  const landings = steps.filter((x) => x.landing).reduce((a, x) => a + areaM2(x.polygon), 0);
  const t = s.slab?.thicknessMm ?? 0;
  return {
    stair: s,
    riseMm,
    riserMm: h,
    risers,
    ruleMm: h === null ? null : 2 * h + b,
    slopeDeg: h === null ? null : (Math.atan2(h, b) * 180) / Math.PI,
    steps,
    outline: s.shape === 'half' ? bounds(steps, s) : corridor(line, w),
    line,
    treadM2,
    riserM2: h === null ? null : (risers * w * h) / 1e6,
    railingM: slope === null ? null : (goings * slope * s.railingSides) / 1000,
    concreteM3:
      slope === null || h === null || !s.slab
        ? null
        : (goings * w * ((b * h) / 2 + slope * t)) / 1e9 + (landings * t) / 1000,
  };
}

/** Obrys pásu kolem lomené čáry, rohy na pokos. */
function corridor(line: readonly Vec2[], width: number): Vec2[] {
  const sides = [1, -1].map((k) =>
    line.map((q, i) => {
      const dirs = [
        i > 0 && normalize(sub(q, line[i - 1]!)),
        i < line.length - 1 && normalize(sub(line[i + 1]!, q)),
      ].filter((d) => !!d);
      const edge = (d: Vec2) => add(q, scale(perpLeft(d), (k * width) / 2));
      const [d, e] = [dirs[0]!, dirs[1] ?? dirs[0]!];
      return lineIntersection(edge(d), d, edge(e), e)?.point ?? edge(d);
    }),
  );
  return [...sides[0]!, ...sides[1]!.reverse()];
}

/** Obdélník kolem všech stupňů natočený podle schodiště. */
function bounds(steps: readonly StairStep[], s: Stair): Vec2[] {
  const rad = (s.rotationDeg * Math.PI) / 180;
  const local = steps.flatMap((x) => x.polygon).map((q) => rotate(q, -rad));
  const [xs, ys] = [local.map((q) => q.x), local.map((q) => q.y)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ].map((q) => rotate(q, rad));
}

/** Osový obdélník obrysu, kterým se schodiště přichytává ke stěnám. */
export function stairBox(outline: readonly Vec2[]) {
  const [xs, ys] = [outline.map((q) => q.x), outline.map((q) => q.y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, widthMm: Math.max(...xs) - x, heightMm: Math.max(...ys) - y };
}

/** Otočení o 90° kolem středu, schodiště zůstane na místě. */
export function stairTurned(p: Project, s: Stair): Pick<Stair, 'x' | 'y' | 'rotationDeg'> {
  const center = (x: Stair) => {
    const b = stairBox(stairTakeoff(p, x).outline);
    return { x: b.x + b.widthMm / 2, y: b.y + b.heightMm / 2 };
  };
  const rotationDeg = (s.rotationDeg + 90) % 360;
  const [a, b] = [center(s), center({ ...s, rotationDeg })];
  return { rotationDeg, x: s.x + a.x - b.x, y: s.y + a.y - b.y };
}

/** Posun, který dá levý horní roh schodiště do levého horního rohu místnosti. */
export function stairIntoRoom(p: Project, s: Stair, room: readonly Vec2[]): Vec2 {
  const box = stairBox(stairTakeoff(p, s).outline);
  // nejbližší roh místnosti k levému hornímu rohu jejího obdélníku
  const target = stairBox(room);
  const corner = room.reduce((a, q) => (distance(q, target) < distance(a, target) ? q : a));
  return { x: s.x + corner.x - box.x, y: s.y + corner.y - box.y };
}
