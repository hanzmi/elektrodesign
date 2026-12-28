import type { Id, PathPoint, Project, Wall } from '@ed/core';
import { avoidLintels } from './lintel-routing';
import { akuProfile, masonryCorners, masonryPlan } from './masonry';
import { masonryRun } from './masonry-run';
import { roomFloors } from './resolve';
import { distance, dot, normalize, sub } from './vec2';

/** Průměr otvoru pro přístrojovou krabici, stejný jako v pohledu na stěnu. */
export const BOX_DIAMETER_MM = 73;
/** Největší posun krabice, který doporučíme: jedna rozteč kanálů. Dál už jde o jiné místo. */
const MAX_BOX_MOVE_MM = 125;
/** Spáry mezi řadami kanál nepřeruší. */
const JOINT_MM = 20;
const EPS = 0.01;

type Span = [number, number];

/** Svislé kanály v uloženém kladečském plánu stěny; null = tvárnice bez kanálů nebo bez plánu. */
function channelsOf(p: Project, wall: Wall, levels: ReturnType<typeof roomFloors>) {
  const run = masonryRun(p, wall);
  const m = run.settings;
  if (!m || !akuProfile(m)) return null;
  const openings = run.openings.map((o) => {
    const source = p.openings[o.id]!;
    return {
      ...o,
      floorMm: levels.at(p.walls[o.wallId]!, source.offsetMm, source.floorRoomId),
    };
  });
  let plan: ReturnType<typeof masonryPlan>;
  try {
    plan = masonryPlan(
      run.length,
      wall.heightMm,
      openings,
      m,
      masonryCorners(run.context, run.wall, m),
      levels.base,
    );
  } catch {
    // neplatný plán hlásí dialog zdiva; trasa se vede jako ve stěně bez kanálů
    return null;
  }
  if (!plan.aligned) return null;
  const start = p.wallNodes[run.wall.startNode]!;
  const axis = normalize(sub(p.wallNodes[run.wall.endNode]!, start));
  const normal = { x: -axis.y, y: axis.x };
  const rows = new Map<number, Span[]>();
  for (const piece of plan.pieces)
    for (const x of piece.channels ?? []) {
      const list = rows.get(x) ?? [];
      list.push([piece.y, piece.y + piece.h]);
      rows.set(x, list);
    }
  const channels = [...rows].map(([x, list]) => {
    // zakládací spára a věnec: kabel jimi projde ve stejné ose
    if (plan.ring) list.push([plan.ring.y, plan.ring.y + plan.ring.h]);
    const spans: Span[] = [];
    for (const [lo, hi] of list.sort((a, b) => a[0] - b[0])) {
      const last = spans.at(-1);
      if (last && lo - last[1] <= JOINT_MM) last[1] = Math.max(last[1], hi);
      else spans.push([lo <= (m.baseJoint ?? 0) + EPS ? 0 : lo, hi]);
    }
    return { x, spans };
  });
  const level = (along: number, d: number) =>
    levels.adjacent(run.wall, along, d < 0 ? 'left' : 'right')[0]?.mm ?? levels.base;
  /** Poloha v kladečském plánu. */
  const local = (pt: PathPoint) => {
    const v = sub(pt, start);
    const along = dot(v, axis);
    return { x: along + plan.left, y: pt.zMm + level(along, dot(v, normal)) - m.base };
  };
  return {
    rise: plan.rise,
    axis,
    channels,
    blocks: [...plan.holes, ...plan.lintels, ...plan.pockets],
    local,
  };
}

type Cached = {
  deps: unknown[];
  walls: Map<Id, ReturnType<typeof channelsOf>>;
  levels: Map<Id, ReturnType<typeof roomFloors>>;
};
const cache = new WeakMap<object, Cached>();
/** Plán zdiva je drahý, proto se počítá znovu jen po změně stěn, otvorů nebo podlah. */
function wallChannels(p: Project, wallId: Id) {
  const wall = p.walls[wallId];
  if (!wall || wall.type === 'drywall') return null;
  const deps = [p.wallNodes, p.openings, p.rooms, p.floors];
  let hit = cache.get(p.walls);
  if (!hit || hit.deps.some((d, i) => d !== deps[i]))
    cache.set(p.walls, (hit = { deps, walls: new Map(), levels: new Map() }));
  let found = hit.walls.get(wallId);
  if (found === undefined) {
    let levels = hit.levels.get(wall.floorId);
    if (!levels) hit.levels.set(wall.floorId, (levels = roomFloors(p, wall.floorId)));
    found = channelsOf(p, wall, levels);
    hit.walls.set(wallId, found);
  }
  return found;
}

/** Části svislého úseku, které vedou kanálem ve zdivu (tam se neseká drážka). */
export function channelParts(p: Project, wallId: Id, a: PathPoint, b: PathPoint): Span[] {
  const c = wallChannels(p, wallId);
  if (!c || distance(a, b) > EPS) return [];
  const { x, y } = c.local(a);
  const shift = a.zMm - y;
  const lo = Math.min(a.zMm, b.zMm),
    hi = Math.max(a.zMm, b.zMm);
  return (c.channels.find((v) => Math.abs(v.x - x) < 0.5)?.spans ?? []).flatMap(
    ([u, v]): Span[] => {
      const from = Math.max(lo, u + shift),
        to = Math.min(hi, v + shift);
      return to > from ? [[from, to]] : [];
    },
  );
}

export interface WallRiser {
  /** Body od krabice po patu svislého úseku (včetně obou). Dál kabel vede svisle k trase. */
  points: PathPoint[];
  /** Délka vedení mezi krabicí a patou svislého úseku, mm. */
  lengthMm: number;
  /** Kabel stoupá nebo klesá kanálem ve tvárnicích. */
  channel: boolean;
  /** Osa kanálu leží v krabici, drážka není potřeba. */
  touches: boolean;
  /** Doporučený posun krabice na osu kanálu ve směru stěny; null = není potřeba nebo je daleko. */
  move: { x: number; y: number } | null;
}

/**
 * Kudy po stěně povede svislý přívod krabice do roviny trasy: nejbližším průběžným kanálem ve
 * tvárnicích, a kde kanály nejsou, vedle překladu. null = svisle přímo nad (pod) krabicí.
 */
export function wallRiser(
  p: Project,
  wallId: Id,
  box: PathPoint,
  planeZ: number,
  /** `channels: false` = jen obchůzka překladu; `side` = strana obchůzky ve směru osy stěny. */
  { channels = true, side = null }: { channels?: boolean; side?: 1 | -1 | null } = {},
): WallRiser | null {
  if (Math.abs(planeZ - box.zMm) < EPS) return null;
  const direct = avoidLintels(p, [box, { ...box, zMm: planeZ }], true, [], true, side);
  const c = channels ? wallChannels(p, wallId) : null;
  if (c) {
    const { x, y } = c.local(box);
    const plane = y + planeZ - box.zMm;
    const lo = Math.max(0, Math.min(y, plane)),
      hi = Math.min(c.rise, Math.max(y, plane));
    const near = c.channels
      .filter(
        (v) =>
          v.spans.some(([from, to]) => from <= lo + EPS && to >= hi - EPS) &&
          !c.blocks.some(
            (b) =>
              b.y < y - EPS &&
              b.y + b.h > y + EPS &&
              b.x < Math.max(x, v.x) - EPS &&
              b.x + b.w > Math.min(x, v.x) + EPS,
          ),
      )
      .sort((u, v) => Math.abs(u.x - x) - Math.abs(v.x - x))[0];
    const dx = near ? near.x - x : 0;
    // delší drážka ke kanálu, než je celý svislý přívod, by práci neušetřila
    if (near && hi > lo && (Math.abs(dx) < hi - lo || !direct || direct.extra > 0)) {
      const move = { x: c.axis.x * dx, y: c.axis.y * dx };
      const foot = { ...box, x: box.x + move.x, y: box.y + move.y };
      // jen dotek hran by kabel neprotáhl: osa kanálu musí ležet v krabici
      const touches = Math.abs(dx) <= BOX_DIAMETER_MM / 2;
      return {
        points: Math.abs(dx) < EPS ? [box] : [box, foot],
        lengthMm: Math.abs(dx),
        channel: true,
        touches,
        move: touches || Math.abs(dx) > MAX_BOX_MOVE_MM ? null : move,
      };
    }
  }
  if (!direct?.extra || planeZ < box.zMm) return null;
  const points = direct.points.slice(0, -1);
  const foot = points.at(-1)!;
  if (points.length < 2 || distance(foot, direct.points.at(-1)!) > EPS || distance(foot, box) < EPS)
    return null;
  return {
    points,
    lengthMm: points
      .slice(1)
      .reduce((sum, q, i) => sum + Math.hypot(distance(q, points[i]!), q.zMm - points[i]!.zMm), 0),
    channel: false,
    touches: false,
    move: null,
  };
}
