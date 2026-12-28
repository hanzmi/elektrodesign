import { conduitZ, type Id, type Project, type PathPoint } from '@ed/core';
import { hitsZone } from './protection';
import { openingWallSpan } from './opening';
import { roomFloors } from './resolve';
import { dot, sub, normalize, distance } from './vec2';

// Prostor překladu v souřadnicích stěny, včetně uložení po obou stranách.
export function lintelObstacles(p: Project) {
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
        openingId: o.id,
        wallId: w.id,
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
type Obstacle = ReturnType<typeof lintelObstacles>[number];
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
  // Kolmý vývod z líce směrem ven nemá žádnou délku uvnitř zdi.
  if (
    Math.abs(u.x - v.x) < 1e-6 &&
    a.zMm === b.zMm &&
    u.d * v.d > 0 &&
    Math.min(Math.abs(u.d), Math.abs(v.d)) >= o.half - 1e-6 &&
    Math.max(Math.abs(u.d), Math.abs(v.d)) > o.half + 0.01
  )
    return false;
  const level = o.level((u.x + v.x) / 2, (u.d + v.d) / 2);
  if (!opening && Math.max(a.zMm, b.zMm) <= level + o.top) return false;
  // Hrana ostění a spodní líc překladu jsou přístupné z rámu okna.
  // Ani úsek končící na této hraně nesmí pokračovat dovnitř betonu.
  if (
    opening &&
    (Math.min(a.zMm, b.zMm) >= level + o.top || Math.max(a.zMm, b.zMm) <= level + o.sill)
  )
    return false;
  return clip(
    a.zMm,
    b.zMm,
    level + (opening ? o.sill : o.top),
    level + o.top + (opening ? 0 : o.height),
  );
}
export function avoidLintels(
  p: Project,
  points: readonly PathPoint[],
  allowDetour: boolean,
  surfaceEnds: readonly boolean[] = [],
  freeCeilingEnd = false,
  /** Obejít překlad jen na této straně (po směru osy stěny +1, proti němu −1). */
  side: 1 | -1 | null = null,
) {
  const obs = cache.get(p) ?? lintelObstacles(p);
  cache.set(p, obs);
  const result: PathPoint[] = [];
  let extra = 0;
  const clear = (path: PathPoint[]) =>
    path.every((pt, k) => {
      const next = path[k + 1];
      return (
        !next ||
        (!obs.some((o) => hit(o, pt, next) || hit(o, pt, next, true)) &&
          !Object.values(p.protectionZones).some(
            (zone) => zone.floorId === pt.floorId && hitsZone(zone, pt, next, pt.zMm, next.zMm),
          ))
      );
    });
  let surfaceFeed = false;
  // Jen vývody okenních prvků přímo na líci. Vedení před betonem
  // je návrh ke kontrole, 20 mm je modelový odstup osy od povrchu.
  function windowFeed(path: readonly PathPoint[]) {
    const [end, turn, next] = path;
    if (!end || !turn || distance(end, turn) > 0.01 || turn.zMm === end.zMm) return path;
    const beam = obs.find((o) => hit(o, end, end));
    if (!beam) return path;
    const { x, d } = beam.local(end);
    if (Math.abs(Math.abs(d) - beam.half) > 1e-6) return path;
    const bottom = beam.top + beam.level(x, d);
    const up = turn.zMm > end.zMm;
    if (!up && turn.zMm > bottom) return path;
    const outside = (pt: PathPoint) => ({
      ...pt,
      x: pt.x - 20 * Math.sign(d) * beam.axis.y,
      y: pt.y + 20 * Math.sign(d) * beam.axis.x,
    });
    const frame = { ...end, zMm: up ? turn.zMm : bottom };
    const lead = [end, outside(end), outside(frame)];
    let added = 40;
    let rest = path.slice(1);
    if (up && hit(beam, turn, turn)) {
      if (!next || next.floorId !== end.floorId || next.zMm !== turn.zMm) return path;
      added = 20 + distance(outside(frame), next) - distance(turn, next);
      rest = path.slice(2);
    } else if (!up) lead.push(frame);
    if (!clear([...lead, up ? rest[0]! : frame])) return path;
    surfaceFeed = true;
    extra += added;
    return [...lead, ...rest];
  }
  if (allowDetour && obs.length) {
    if (surfaceEnds[0]) points = windowFeed(points);
    if (surfaceEnds[1]) points = [...windowFeed([...points].reverse())].reverse();
  }
  // Zkontrolujeme celý výstup, i když je roh přípojky už nad překladem.
  // K pevné trase se vracíme až v místnosti, mimo líc zdi.
  function shiftCorner(path: readonly PathPoint[]) {
    const [end, corner, next] = path;
    if (
      !end ||
      !corner ||
      !next ||
      distance(end, corner) > 0.01 ||
      corner.zMm !== next.zMm ||
      end.zMm >= corner.zMm ||
      corner.floorId !== next.floorId
    )
      return path;
    const beam = obs.find((o) => hit(o, end, corner));
    if (!beam) return path;
    const { x, d } = beam.local(end);
    const bottom = beam.top + beam.level(x, d);
    if (end.zMm > bottom) return path;
    const depth = beam.local(next).d;
    if (Math.abs(depth) <= beam.half + 0.01 || d * depth <= 0) return path;
    const turnZ = Math.max(end.zMm, bottom - 50);
    const turn = { ...end, zMm: turnZ };
    const normal = { x: -beam.axis.y, y: beam.axis.x };
    // Kolmou přípojku posuneme celou, aby nevznikla další dvojice ohybů.
    const perpendicular = Math.abs(beam.local(next).x - x) < 1e-6;
    const outward = perpendicular
      ? depth - d
      : Math.sign(d) * Math.min(beam.half + 50, Math.abs(depth)) - d;
    const back = { ...corner, x: corner.x + normal.x * outward, y: corner.y + normal.y * outward };
    for (const side of [beam.lo - 50, beam.hi + 50].sort(
      (a, b) => Math.abs(a - x) - Math.abs(b - x),
    )) {
      if (side < 0 || side > beam.len) continue;
      const shift = (pt: PathPoint) => ({
        ...pt,
        x: pt.x + beam.axis.x * (side - x),
        y: pt.y + beam.axis.y * (side - x),
      });
      const candidate = [
        end,
        ...(turnZ === end.zMm ? [] : [turn]),
        shift(turn),
        shift(corner),
        shift(back),
        ...(perpendicular ? [] : [back]),
        next,
      ];
      if (!clear(candidate)) continue;
      extra +=
        2 * Math.abs(side - x) + Math.abs(outward) + distance(back, next) - distance(corner, next);
      return [...candidate, ...path.slice(3)];
    }
    return path;
  }
  if (allowDetour && obs.length && points.length >= 3) {
    points = shiftCorner(points);
    points = Array.from(shiftCorner([...points].reverse())).reverse();
  }
  for (const [i, a] of points.entries()) {
    result.push(a);
    const b = points[i + 1];
    if (!b) break;
    const beam = obs.find(
      (o) =>
        hit(o, a, b) ||
        (distance(a, b) < 0.01 &&
          hit(o, a, b, true) &&
          Math.max(a.zMm, b.zMm) === o.top + o.level(o.local(a).x, o.local(a).d)),
    );
    if (!beam) continue;
    if (!allowDetour || distance(a, b) > 0.01 || a.zMm === b.zMm) return null;
    const { x, d } = beam.local(a),
      bottom = beam.top + beam.level(x, d);
    // Návrhová rezerva pro osu vedení, nejde o normový odstup.
    const margin = 50;
    const atHead = x >= beam.startMm && x <= beam.endMm && (a.zMm === bottom || b.zMm === bottom);
    const fromFloor = atHead && Math.min(a.zMm, b.zMm) < bottom;
    const low = Math.max(Math.min(a.zMm, b.zMm), bottom - margin);
    const high = Math.min(Math.max(a.zMm, b.zMm), bottom + beam.height + margin);
    const entry = { ...a, zMm: a.zMm < b.zMm ? low : high },
      exit = { ...a, zMm: a.zMm < b.zMm ? high : low };
    const sides = (
      fromFloor
        ? [beam.startMm - margin, beam.endMm + margin]
        : [beam.lo - margin, beam.hi + margin]
    )
      .filter((s) => s >= 0 && s <= beam.len && (side === null || Math.sign(s - x) === side))
      .sort((l, r) => Math.abs(l - x) - Math.abs(r - x));
    let found = false;
    for (const s of sides) {
      const delta = s - x;
      const offset = { x: a.x + delta * beam.axis.x, y: a.y + delta * beam.axis.y };
      // Volný konec plánovaného přívodu určuje jen výšku, nikoli místo ve stropě.
      if (freeCeilingEnd && i === points.length - 2 && a.zMm < b.zMm && a.zMm <= bottom) {
        const turn = atHead ? a : entry;
        const rise = [
          ...(turn.zMm === a.zMm ? [] : [turn]),
          { ...turn, ...offset },
          { ...b, ...offset },
        ];
        if (!clear([a, ...rise])) continue;
        return { points: [...result, ...rise], extra: extra + Math.abs(delta), surfaceFeed };
      }
      // U připojeného kabelu zachováme pevný bod trasy. Návrat patří
      // až do stropní roviny, pokud je celý prodloužený úsek volný.
      const up = a.zMm < b.zMm;
      const ceiling = up ? b : a;
      const adjacent = points[up ? i + 2 : i - 1];
      if (
        !atHead &&
        adjacent?.zMm === ceiling.zMm &&
        adjacent.floorId === ceiling.floorId &&
        ceiling.zMm === conduitZ(p.floors[ceiling.floorId]!, 'ceilingConduit')
      ) {
        const via = up
          ? [a, entry, { ...entry, ...offset }, { ...b, ...offset }, b]
          : [a, { ...a, ...offset }, { ...exit, ...offset }, exit, b];
        if (clear(via)) {
          result.push(...via.slice(1, -1));
          extra += 2 * Math.abs(delta);
          found = true;
          break;
        }
      }
      // Přívod k pohonu vede po ostění a podél horního rámu. Z podlahy
      // odbočí už pod oknem, ze stropu musí minout i uložení překladu.
      const path = atHead
        ? [a, { ...a, ...offset }, { ...b, ...offset }, b]
        : [a, entry, { ...entry, ...offset }, { ...exit, ...offset }, exit, b];
      if (!clear(path)) continue;
      result.push(...path.slice(1, -1));
      extra += 2 * Math.abs(delta);
      found = true;
      break;
    }
    if (!found) return null;
  }
  return { points: result, extra, surfaceFeed };
}
