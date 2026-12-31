import type { Id, Project } from '@ed/core';
import { type FoundationRun, foundationTakeoff } from './foundation';
import { offsetSides } from './foundation-slab';
import type { WallAxis } from './plan';
import { detectRooms } from './rooms';
import { projectOnSegment } from './segment';
import { type Vec2, add, distance, lerp, normalize, perpLeft, scale, sub } from './vec2';

export interface StripPathOptions {
  /** axis = po ose pasu, face = od vnějšího líce dovnitř. */
  from: 'axis' | 'face';
  insetMm: number;
  /** Výška nad dolní hranou pasu. */
  aboveMm: number;
  /** Jen tento úsek pasu; bez něj obvod. */
  runId?: Id | undefined;
}
export interface StripPath {
  floorId: Id;
  /** Výšky jsou nad podlahou podlaží, jako u uzlů tras. */
  points: (Vec2 & { zMm: number })[];
  closed: boolean;
}
type Line = { run: FoundationRun; a: Vec2; b: Vec2 };

/** Osa zemniče podle pasů. V místě stupně vznikne svislý přechod. */
export function stripPaths(p: Project, o: StripPathOptions): StripPath[] {
  const lines = foundationTakeoff(p).strips.flatMap(({ runs }) =>
    runs.map((run): Line => {
      if (!run.offsetMm) return { run, a: run.a, b: run.b };
      const by = scale(perpLeft(normalize(sub(run.b, run.a))), run.offsetMm);
      return { run, a: add(run.a, by), b: add(run.b, by) };
    }),
  );
  if (o.runId) {
    const one = lines.find((x) => x.run.id === o.runId);
    return one ? [rise(p, one.run.floorId, [one.a, one.b], false, [one], o.aboveMm)] : [];
  }
  return [...new Set(lines.map((x) => x.run.floorId))].flatMap((floorId) => {
    const own = lines.filter((x) => x.run.floorId === floorId);
    const axes = own.map(({ run, a, b }, i): WallAxis => ({
      id: `${run.id}:${i}` as Id,
      startNode: `${run.id}:${i}a` as Id,
      endNode: `${run.id}:${i}b` as Id,
      a,
      b,
      thicknessMm: o.from === 'axis' ? 0 : run.widthMm,
    }));
    return detectRooms(axes).outlines.flatMap((outline) => {
      const ring = o.from === 'axis' ? outline : offsetSides(outline, () => -o.insetMm);
      return ring ? [rise(p, floorId, ring, true, own, o.aboveMm)] : [];
    });
  });
}

/** Doplní výšky podle pasu, nad kterým místo leží. */
function rise(
  p: Project,
  floorId: Id,
  ring: readonly Vec2[],
  closed: boolean,
  lines: readonly Line[],
  aboveMm: number,
): StripPath {
  const zAt = (v: Vec2) => {
    const [best] = lines
      .map((x) => ({ x, d: projectOnSegment(v, x.a, x.b).distance }))
      .sort((a, b) => a.d - b.d);
    return best!.x.run.bottomMm + aboveMm - (p.floors[floorId]?.elevationMm ?? 0);
  };
  const parts: { a: Vec2; b: Vec2; zMm: number }[] = [];
  const count = closed ? ring.length : ring.length - 1;
  for (let i = 0; i < count; i++) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
    const length = distance(a, b);
    // výška se může změnit jen tam, kde končí úsek pasu
    const cuts = lines
      .flatMap((x) => [x.a, x.b])
      .map((v) => projectOnSegment(v, a, b).t)
      .filter((t) => t * length > 1 && (1 - t) * length > 1);
    const ts = [0, ...new Set(cuts), 1].sort((x, y) => x - y);
    for (let k = 1; k < ts.length; k++) {
      const [from, to] = [lerp(a, b, ts[k - 1]!), lerp(a, b, ts[k]!)];
      const zMm = zAt(lerp(from, to, 0.5));
      const prev = parts.at(-1);
      if (k > 1 && prev && Math.abs(prev.zMm - zMm) < 1) prev.b = to;
      else parts.push({ a: from, b: to, zMm });
    }
  }
  const points: StripPath['points'] = [];
  parts.forEach((x, i) => {
    const prev = parts[i - 1] ?? (closed ? parts.at(-1) : undefined);
    if (prev && Math.abs(prev.zMm - x.zMm) >= 1) points.push({ ...x.a, zMm: prev.zMm });
    points.push({ ...x.a, zMm: x.zMm });
  });
  if (!closed) points.push({ ...parts.at(-1)!.b, zMm: parts.at(-1)!.zMm });
  return { floorId, points, closed };
}
