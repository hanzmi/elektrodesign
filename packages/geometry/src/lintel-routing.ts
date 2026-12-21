import type { Id, Project, PathPoint } from '@ed/core';
import { hitsZone } from './protection';
import { openingWallSpan } from './opening';
import { roomFloors } from './resolve';
import { dot, sub, normalize, distance } from './vec2';

// Prostor překladu v souřadnicích stěny, včetně uložení po obou stranách.
function obstacles(p: Project) {
  const floors = new Map<Id, ReturnType<typeof roomFloors>>();
  return Object.values(p.openings).flatMap((o) => {
    const w = p.walls[o.wallId];
    if (!w || w.type === 'drywall') return [];
    const a = p.wallNodes[w.startNode]!,
      b = p.wallNodes[w.endNode]!,
      len = distance(a, b);
    if (!len) return [];
    const axis = normalize(sub(b, a)),
      normal = { x: -axis.y, y: axis.x };
    const m = w.masonry,
      size = m?.lintelSizes?.[o.id];
    const { startMm, endMm } = openingWallSpan(o);
    const bearing = size ? (size.length - (endMm - startMm)) / 2 : (m?.bearing ?? 250);
    const levels = floors.get(w.floorId) ?? roomFloors(p, w.floorId);
    floors.set(w.floorId, levels);
    const floor = levels.at(w, o.offsetMm, o.floorRoomId);
    const local = (v: PathPoint) => ({ x: dot(sub(v, a), axis), d: dot(sub(v, a), normal) });
    const top = o.sillMm + o.heightMm;
    return [
      {
        floorId: w.floorId,
        local,
        axis,
        len,
        half: w.thicknessMm / 2,
        lo: startMm - bearing,
        hi: endMm + bearing,
        startMm,
        endMm,
        top,
        sill: o.sillMm,
        height: size?.height ?? m?.lintelHeight ?? 250,
        level: (x: number, d: number) =>
          floor -
          (levels.adjacent(w, Math.max(0, Math.min(x, len)), d < 0 ? 'left' : 'right')[0]?.mm ??
            levels.base),
      },
    ];
  });
}
type Obstacle = ReturnType<typeof obstacles>[number];
const cache = new WeakMap<Project, Obstacle[]>();
// Průnik úsečky s kvádrem, i při šikmém průchodu zdí.
function hit(o: Obstacle, a: PathPoint, b: PathPoint, opening = false) {
  if (a.floorId !== o.floorId || b.floorId !== o.floorId) return false;
  const u = o.local(a),
    v = o.local(b);
  let from = 0,
    to = 1;
  function clip(x: number, y: number, min: number, max: number) {
    if (Math.abs(y - x) < 1e-8) return x >= min && x <= max;
    const s = (min - x) / (y - x),
      t = (max - x) / (y - x);
    from = Math.max(from, Math.min(s, t));
    to = Math.min(to, Math.max(s, t));
    return from <= to;
  }
  if (
    !clip(u.x, v.x, opening ? o.startMm : o.lo, opening ? o.endMm : o.hi) ||
    !clip(u.d, v.d, -o.half - 0.01, o.half + 0.01)
  )
    return false;
  const level = o.level((u.x + v.x) / 2, (u.d + v.d) / 2);
  return clip(
    a.zMm,
    b.zMm,
    level + (opening ? o.sill : o.top),
    level + o.top + (opening ? 0 : o.height),
  );
}
export function avoidLintels(p: Project, points: readonly PathPoint[], allowDetour: boolean) {
  const obs = cache.get(p) ?? obstacles(p);
  cache.set(p, obs);
  const result: PathPoint[] = [];
  let extra = 0;
  for (const [i, a] of points.entries()) {
    result.push(a);
    const b = points[i + 1];
    if (!b) break;
    const beam = obs.find((o) => hit(o, a, b));
    if (!beam) continue;
    if (!allowDetour || distance(a, b) > 0.01 || a.zMm === b.zMm) return null;
    const { x, d } = beam.local(a),
      bottom = beam.top + beam.level(x, d);
    // Návrhová rezerva pro osu vedení, nejde o normový odstup.
    const margin = 50;
    const low = Math.max(Math.min(a.zMm, b.zMm), bottom - margin);
    const high = Math.min(Math.max(a.zMm, b.zMm), bottom + beam.height + margin);
    const entry = { ...a, zMm: a.zMm < b.zMm ? low : high },
      exit = { ...a, zMm: a.zMm < b.zMm ? high : low };
    const sides = [beam.lo - margin, beam.hi + margin]
      .filter((s) => s >= 0 && s <= beam.len)
      .sort((l, r) => Math.abs(l - x) - Math.abs(r - x));
    let found = false;
    for (const s of sides) {
      const delta = s - x;
      const offset = { x: a.x + delta * beam.axis.x, y: a.y + delta * beam.axis.y };
      const path = [a, entry, { ...entry, ...offset }, { ...exit, ...offset }, exit, b];
      if (
        path.some((pt, k) => {
          const next = path[k + 1];
          return (
            next &&
            (obs.some((o) => hit(o, pt, next) || hit(o, pt, next, true)) ||
              Object.values(p.protectionZones).some(
                (zone) => zone.floorId === a.floorId && hitsZone(zone, pt, next, pt.zMm, next.zMm),
              ))
          );
        })
      )
        continue;
      result.push(...path.slice(1, -1));
      extra += 2 * Math.abs(delta);
      found = true;
      break;
    }
    if (!found) return null;
  }
  return { points: result, extra };
}
