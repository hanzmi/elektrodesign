import {
  type CommandContext,
  type Floor,
  type Id,
  type ImportProfile,
  type Opening,
  type OpeningKind,
  type Origin,
  type Point,
  type Project,
  type Room,
  type RoomBoundary,
  type ReviewState,
  type RoomType,
  type Underlay,
  type Wall,
  type WallLayer,
  type WallType,
  CommandError,
  defineCommand,
  rememberLostWall,
} from '@ed/core';
import { type Draft, current } from 'immer';
import { floorWalls } from './plan';
import { pointInPolygon } from './polygon';
import { detectRooms, roomAt } from './rooms';
import { interiorPoint } from './interior';
import { occupiedOnWall, openingWallSpan, overlapsOccupied } from './opening';
import { defaultPanels, isSlidingKind, validatePanels } from './sliding';
import { planWallMove } from './wall-move';
import { cross, distance, lerp, normalize, sub } from './vec2';
import { lineIntersection, projectOnSegment, segmentIntersection } from './segment';
import { anchorOwners, releaseOpeningAnchors, releaseWallAnchors } from './device-anchors';
import { joinWallStrips, splitWallStrips, stripCuts } from './foundation-anchors';

/** Příkazy půdorysu. Ruční úprava (actor=user) entitu přepne na origin=manual (M1 Q7). */

type D = Draft<Project>;

const originFor = (ctx: CommandContext, explicit?: Origin): Origin =>
  explicit ?? (ctx.actor === 'automation' ? 'auto' : 'manual');

/** Ruční úprava: entita je ruční práce a návrh, který čekal na kontrolu, je tím přijatý. */
const touch = (entity: { origin: Origin; review?: ReviewState | null }, ctx: CommandContext) => {
  if (ctx.actor !== 'user') return;
  entity.origin = 'manual';
  if (entity.review === 'pending') entity.review = 'accepted';
};

function floorOf(d: D, floorId: Id): Draft<Floor> {
  const f = d.floors[floorId];
  if (!f) throw new CommandError(`Podlaží ${floorId} neexistuje.`);
  return f;
}

function wallOf(d: D, id: Id): Draft<Wall> {
  const w = d.walls[id];
  if (!w) throw new CommandError(`Stěna ${id} neexistuje.`);
  return w;
}

function wallLength(d: D, w: Draft<Wall>): number {
  const a = d.wallNodes[w.startNode]!;
  const b = d.wallNodes[w.endNode]!;
  return distance(a, b);
}

function addNode(d: D, ctx: CommandContext, floorId: Id, p: Point, origin?: Origin): Id {
  const id = ctx.ids.next();
  d.wallNodes[id] = { id, origin: originFor(ctx, origin), locked: false, floorId, x: p.x, y: p.y };
  return id;
}

/** Rozdělí stěnu v parametru t (0..1); otvory přejdou na tu část, kam padne jejich střed. */
function splitWallAt(d: D, ctx: CommandContext, wallId: Id, t: number): Id {
  const w = wallOf(d, wallId);
  if (!(t > 0 && t < 1)) throw new CommandError('Stěnu lze rozdělit jen uvnitř její délky.');
  const a = d.wallNodes[w.startNode]!;
  const b = d.wallNodes[w.endNode]!;
  const len = distance(a, b);
  const nodeId = addNode(d, ctx, w.floorId, lerp(a, b, t), w.origin);
  const newId = ctx.ids.next();
  const cut = len * t;
  d.walls[newId] = {
    ...structuredClone(current(w)),
    id: newId,
    startNode: nodeId,
    endNode: w.endNode,
  };
  w.endNode = nodeId;
  for (const o of Object.values(d.openings)) {
    if (o.wallId !== wallId || o.offsetMm <= cut) continue;
    o.wallId = newId;
    o.offsetMm -= cut;
  }
  for (const { placement: pl } of anchorOwners(d)) {
    if (pl.kind !== 'wall' || pl.wallId !== wallId || pl.offsetMm <= cut) continue;
    pl.wallId = newId;
    pl.offsetMm -= cut;
  }
  splitWallStrips(d, wallId, newId, cut, ctx);
  return nodeId;
}

function removeOrphanNodes(d: D, candidates: Iterable<Id>): void {
  const used = new Set<Id>();
  for (const w of Object.values(d.walls)) {
    used.add(w.startNode);
    used.add(w.endNode);
  }
  for (const n of candidates) if (!used.has(n)) delete d.wallNodes[n];
}

// ---------------------------------------------------------------- stěny

/** Bod lomené čáry: nový bod, existující uzel, nebo místo na stěně (vznikne T-styk). */
export type PolylinePoint = Point | { nodeId: Id } | { wallId: Id; t: number };

export interface AddWallsPayload {
  floorId: Id;
  points: PolylinePoint[];
  closed?: boolean;
  thicknessMm: number;
  heightMm?: number;
  type?: WallType;
  layers?: WallLayer[];
  origin?: Origin;
  confidence?: number | null;
  reason?: string | null;
  review?: ReviewState | null;
  /** Konce otevřené lomené čáry napojit na blízké stěny (roh, T-styk, křížení). */
  autoJoin?: { tolMm: number };
}

export const addWalls = defineCommand<AddWallsPayload>('wall.addPolyline', (d, p, ctx) => {
  const floor = floorOf(d, p.floorId);
  if (p.points.length < 2) throw new CommandError('Stěna potřebuje aspoň dva body.');
  if (!(p.thicknessMm > 0)) throw new CommandError('Tloušťka stěny musí být kladná.');
  const nodes = p.points.map((pt): Id => {
    if ('nodeId' in pt) {
      if (d.wallNodes[pt.nodeId]?.floorId !== p.floorId)
        throw new CommandError(`Uzel ${pt.nodeId} není na podlaží.`);
      return pt.nodeId;
    }
    if ('wallId' in pt) {
      const w = wallOf(d, pt.wallId);
      if (w.floorId !== p.floorId) throw new CommandError(`Stěna ${pt.wallId} není na podlaží.`);
      if (pt.t <= 0) return w.startNode;
      if (pt.t >= 1) return w.endNode;
      return splitWallAt(d, ctx, pt.wallId, pt.t);
    }
    return addNode(d, ctx, p.floorId, pt, p.origin);
  });
  if (p.closed && nodes.length > 2) nodes.push(nodes[0]!);
  const layers = p.layers ?? [];
  if (
    layers.length &&
    Math.abs(layers.reduce((s, l) => s + l.thicknessMm, 0) - p.thicknessMm) > 0.5
  ) {
    throw new CommandError('Součet vrstev neodpovídá tloušťce stěny.');
  }
  for (let i = 0; i + 1 < nodes.length; i++) {
    const [s, e] = [nodes[i]!, nodes[i + 1]!];
    if (s === e || distance(d.wallNodes[s]!, d.wallNodes[e]!) < 1) continue;
    const duplicate = Object.values(d.walls).some(
      (w) => (w.startNode === s && w.endNode === e) || (w.startNode === e && w.endNode === s),
    );
    if (duplicate) continue;
    const id = ctx.ids.next();
    d.walls[id] = {
      id,
      origin: originFor(ctx, p.origin),
      locked: false,
      floorId: p.floorId,
      startNode: s,
      endNode: e,
      thicknessMm: p.thicknessMm,
      // výška se měří od hrubé desky, stěna má dosáhnout ke stropu
      heightMm: p.heightMm ?? floor.clearHeightMm + (floor.conduitLayers?.floor.thicknessMm ?? 0),
      type: p.type ?? 'partition',
      layers: structuredClone(layers),
      confidence: p.confidence ?? null,
      reason: p.reason ?? null,
      review: p.review ?? null,
    };
  }
  if (p.autoJoin && !p.closed) {
    const ends = [0, p.points.length - 1].filter((k) => 'x' in p.points[k]!).map((k) => nodes[k]!);
    for (const n of new Set(ends)) autoJoinEnd(d, ctx, n, p.autoJoin.tolMm);
  }
});

export const moveWallNode = defineCommand<{
  id: Id;
  x: number;
  y: number;
  /** Napojit na uzel/stěnu v novém místě (výchozí ano; náhled tažení ne). */
  join?: boolean;
  /** Tolerance napojení (roh, T-styk, křížení); výchozí jen přesná shoda. */
  joinTolMm?: number;
}>('wallNode.move', (d, { id, x, y, join = true, joinTolMm = JOIN_TOL_MM }, ctx) => {
  const n = d.wallNodes[id];
  if (!n) throw new CommandError(`Uzel ${id} neexistuje.`);
  n.x = x;
  n.y = y;
  touch(n, ctx);
  if (join) autoJoinEnd(d, ctx, id, joinTolMm);
});

/** Vzdálenost, pod kterou se uzel po posunu napojí na jiný uzel nebo stěnu (mm). */
const JOIN_TOL_MM = 1;

/**
 * Po posunu uzlu: leží-li na jiném uzlu stejného podlaží, sloučí se s ním; leží-li na stěně,
 * která ho nepoužívá, stěna se rozdělí (T-styk) a uzel se napojí do místa rozdělení.
 */
function joinAtNode(d: D, ctx: CommandContext, id: Id): boolean {
  const n = d.wallNodes[id]!;
  const other = Object.values(d.wallNodes).find(
    (o) => o.id !== id && o.floorId === n.floorId && distance(o, n) < JOIN_TOL_MM,
  );
  if (other) {
    mergeNodeInto(d, id, other.id);
    return true;
  }
  for (const w of Object.values(d.walls)) {
    if (w.floorId !== n.floorId || w.startNode === id || w.endNode === id) continue;
    const a = d.wallNodes[w.startNode]!;
    const b = d.wallNodes[w.endNode]!;
    const pr = projectOnSegment(n, a, b);
    if (pr.distance < JOIN_TOL_MM && pr.t > 0 && pr.t < 1) {
      const at = splitWallAt(d, ctx, w.id, pr.t);
      mergeNodeInto(d, id, at);
      return true;
    }
  }
  return false;
}

const wallsAt = (d: D, id: Id) =>
  Object.values(d.walls).filter((w) => w.startNode === id || w.endNode === id);
const otherEnd = (w: Draft<Wall>, id: Id) => (w.startNode === id ? w.endNode : w.startNode);

/**
 * Napojení konce stěny po posunu nebo nakreslení (tolerance `tolMm`, typicky tloušťka stěny):
 * 1. přesná shoda s uzlem/stěnou → sloučit / T-styk;
 * 2. roh (L): volný konec u volného konce jiné stěny → oba do průsečíku os a sloučit;
 * 3. T-styk: volný konec před bokem stěny nebo kousek za ním → na osu stěny, stěnu rozdělit;
 * 4. křížení (X): stěny napojené na uzel protínají cizí stěnu → obě rozdělit a propojit.
 * Zamčené cizí stěny se nemění.
 */
function autoJoinEnd(d: D, ctx: CommandContext, id: Id, tolMm: number): void {
  if (!d.wallNodes[id] || joinAtNode(d, ctx, id) || tolMm <= JOIN_TOL_MM) return;
  const n = d.wallNodes[id]!;
  const own = wallsAt(d, id);
  const touched = new Set<Id>(own.map((w) => w.id));
  if (own.length === 1) {
    const A = own[0]!;
    const P = d.wallNodes[otherEnd(A, id)]!;
    // 2. roh
    let corner: { e: Id; x: { x: number; y: number }; dist: number } | null = null;
    for (const E of Object.values(d.wallNodes)) {
      if (E.id === id || E.floorId !== n.floorId || distance(E, n) > tolMm) continue;
      const eWalls = wallsAt(d, E.id);
      if (eWalls.length !== 1) continue;
      const B = eWalls[0]!;
      if (B.id === A.id || B.locked) continue;
      const Q = d.wallNodes[otherEnd(B, E.id)]!;
      const hit = lineIntersection(P, sub(n, P), Q, sub(E, Q));
      if (!hit) continue;
      if (distance(hit.point, n) > tolMm + B.thicknessMm / 2) continue;
      if (distance(hit.point, E) > tolMm + A.thicknessMm / 2) continue;
      const dist = distance(E, n);
      if (!corner || dist < corner.dist) corner = { e: E.id, x: hit.point, dist };
    }
    if (corner) {
      const E = d.wallNodes[corner.e]!;
      for (const w of wallsAt(d, corner.e)) touched.add(w.id);
      n.x = E.x = corner.x.x;
      n.y = E.y = corner.x.y;
      touch(E, ctx);
      mergeNodeInto(d, corner.e, id);
      fitTouched(d, touched);
      return;
    }
    // 3. T-styk
    let tee: { wall: Id; u: number; x: { x: number; y: number }; dist: number } | null = null;
    for (const B of Object.values(d.walls)) {
      if (B.id === A.id || B.floorId !== n.floorId || B.locked) continue;
      if (B.startNode === id || B.endNode === id) continue;
      const a = d.wallNodes[B.startNode]!;
      const b = d.wallNodes[B.endNode]!;
      const hit = lineIntersection(P, sub(n, P), a, sub(b, a));
      if (!hit || hit.s <= 0 || hit.u < 0 || hit.u > 1) continue;
      const dist = distance(hit.point, n);
      if (dist > tolMm + B.thicknessMm / 2) continue;
      if (!tee || dist < tee.dist) tee = { wall: B.id, u: hit.u, x: hit.point, dist };
    }
    if (tee) {
      const B = d.walls[tee.wall]!;
      const len = distance(d.wallNodes[B.startNode]!, d.wallNodes[B.endNode]!);
      touched.add(B.id);
      // průsečík u konce stěny B → napojit do jejího uzlu
      const nearEnd =
        tee.u * len <= tolMm ? B.startNode : (1 - tee.u) * len <= tolMm ? B.endNode : null;
      if (nearEnd) {
        const m = d.wallNodes[nearEnd]!;
        n.x = m.x;
        n.y = m.y;
        mergeNodeInto(d, id, nearEnd);
      } else {
        n.x = tee.x.x;
        n.y = tee.x.y;
        const at = splitWallAt(d, ctx, B.id, tee.u);
        mergeNodeInto(d, id, at);
      }
      fitTouched(d, touched);
      return;
    }
  }
  // 4. křížení
  crossJoin(d, ctx, new Set(own.map((w) => w.id)), touched);
  fitTouched(d, touched);
}

/** Stěny z `mine` protínající uvnitř cizí stěnu: obě se v průsečíku rozdělí a propojí. */
function crossJoin(d: D, ctx: CommandContext, mine: Set<Id>, touched: Set<Id>): void {
  const inside = (t: number, l: number) => t * l > JOIN_TOL_MM && (1 - t) * l > JOIN_TOL_MM;
  for (let guard = 0; guard < 50; guard++) {
    let found: { a: Id; t: number; b: Id; u: number } | null = null;
    for (const aId of mine) {
      const A = d.walls[aId];
      if (!A || found) continue;
      const p1 = d.wallNodes[A.startNode]!;
      const p2 = d.wallNodes[A.endNode]!;
      for (const B of Object.values(d.walls)) {
        if (B.id === A.id || B.floorId !== A.floorId || B.locked) continue;
        if ([B.startNode, B.endNode].some((x) => x === A.startNode || x === A.endNode)) continue;
        const q1 = d.wallNodes[B.startNode]!;
        const q2 = d.wallNodes[B.endNode]!;
        const hit = segmentIntersection(p1, p2, q1, q2);
        if (!hit || !inside(hit.t, distance(p1, p2)) || !inside(hit.u, distance(q1, q2))) continue;
        found = { a: A.id, t: hit.t, b: B.id, u: hit.u };
        break;
      }
    }
    if (!found) return;
    const nb = splitWallAt(d, ctx, found.b, found.u);
    const na = splitWallAt(d, ctx, found.a, found.t);
    for (const w of [...wallsAt(d, nb), ...wallsAt(d, na)]) touched.add(w.id);
    for (const w of wallsAt(d, na)) mine.add(w.id);
    mergeNodeInto(d, na, nb);
  }
}

/** Otvory na stěnách změněných napojením se musí vejít (jinak se příkaz odmítne). */
function fitTouched(d: D, touched: Set<Id>): void {
  for (const o of Object.values(d.openings)) {
    if (touched.has(o.wallId) && d.walls[o.wallId]) checkOpeningFits(d, o, o.id);
  }
}

/** Přepojí stěny z uzlu `from` na `to`; stěny nulové délky a duplicitní stěny zruší. */
function mergeNodeInto(d: D, from: Id, to: Id): void {
  for (const w of Object.values(d.walls)) {
    if (w.startNode === from) w.startNode = to;
    if (w.endNode === from) w.endNode = to;
  }
  const seen = new Set<string>();
  for (const w of Object.values(d.walls)) {
    const key = [w.startNode, w.endNode].sort().join('|');
    if (w.startNode === w.endNode || seen.has(key)) {
      releaseWallAnchors(d, w.id);
      for (const o of Object.values(d.openings)) if (o.wallId === w.id) delete d.openings[o.id];
      rememberLostWall(d, w.id);
      delete d.walls[w.id];
    } else seen.add(key);
  }
  delete d.wallNodes[from];
}

export const setHorizontalDepth = defineCommand<{
  id: Id;
  side: 'left' | 'right';
  depth: number | null;
}>('wall.horizontalDepth', (d, { id, side, depth }, ctx) => {
  const w = wallOf(d, id);
  if (depth === null) {
    if (w.horizontalDepthMm) delete w.horizontalDepthMm[side];
  } else {
    if (!Number.isFinite(depth) || depth <= 0 || depth > w.thicknessMm)
      throw new CommandError('Hloubka musí být kladná a nejvýše rovna tloušťce stěny.');
    (w.horizontalDepthMm ??= {})[side] = depth;
  }
  touch(w, ctx);
});

export const updateWall = defineCommand<{
  masonry?: NonNullable<Wall['masonry']>;
  id: Id;
  thicknessMm?: number;
  heightMm?: number;
  type?: WallType;
  layers?: WallLayer[];
}>('wall.update', (d, { id, ...c }, ctx) => {
  const w = wallOf(d, id);
  if (c.thicknessMm !== undefined) {
    if (!(c.thicknessMm > 0)) throw new CommandError('Tloušťka stěny musí být kladná.');
    w.thicknessMm = c.thicknessMm;
  }
  if (c.heightMm !== undefined) w.heightMm = c.heightMm;
  if (c.type !== undefined) w.type = c.type;
  if (c.masonry) w.masonry = structuredClone(c.masonry);
  if (c.layers !== undefined) {
    w.layers = structuredClone(c.layers);
    delete w.buildUp;
  }
  if (
    w.layers.length &&
    Math.abs(w.layers.reduce((s, l) => s + l.thicknessMm, 0) - w.thicknessMm) > 0.5
  ) {
    throw new CommandError('Součet vrstev neodpovídá tloušťce stěny.');
  }
  touch(w, ctx);
});

export const removeWall = defineCommand<{ id: Id }>('wall.remove', (d, { id }) => {
  const w = wallOf(d, id);
  releaseWallAnchors(d, id);
  for (const o of Object.values(d.openings)) if (o.wallId === id) delete d.openings[o.id];
  rememberLostWall(d, id);
  delete d.walls[id];
  removeOrphanNodes(d, [w.startNode, w.endNode]);
});

/**
 * Posun stěny kolmo o `offsetMm` (viz planWallMove). Otvory na dotčených stěnách zůstanou
 * na svém místě v prostoru; když by se pak na zkrácenou stěnu nevešly, příkaz se odmítne.
 */
export const moveWall = defineCommand<{
  id: Id;
  offsetMm: number;
  /** Napojit posunuté konce na uzel/stěnu v novém místě (výchozí ano; náhled tažení ne). */
  join?: boolean;
  /** Tolerance napojení (roh, T-styk, křížení); výchozí jen přesná shoda. */
  joinTolMm?: number;
}>('wall.move', (d, { id, offsetMm, join = true, joinTolMm = JOIN_TOL_MM }, ctx) => {
  wallOf(d, id);
  const moves = planWallMove(d as Project, id, offsetMm)!;
  const moved = new Set(moves.map((m) => m.nodeId));
  const affected = Object.values(d.walls).filter(
    (w) => moved.has(w.startNode) || moved.has(w.endNode),
  );
  const affectedIds = new Set(affected.map((w) => w.id));
  // světové středy otvorů před posunem
  const centers = Object.values(d.openings)
    .filter((o) => affectedIds.has(o.wallId))
    .map((o) => {
      const w = d.walls[o.wallId]!;
      const a = d.wallNodes[w.startNode]!;
      const b = d.wallNodes[w.endNode]!;
      return { o, c: lerp(a, b, o.offsetMm / distance(a, b)) };
    });
  // světové polohy prvků na dotčených stěnách před posunem
  const anchored = anchorOwners(d).flatMap(({ placement: pl }) => {
    if (pl.kind !== 'wall' || !affectedIds.has(pl.wallId)) return [];
    const w = d.walls[pl.wallId]!;
    const a = d.wallNodes[w.startNode]!;
    const b = d.wallNodes[w.endNode]!;
    return [{ pl, c: lerp(a, b, pl.offsetMm / distance(a, b)) }];
  });
  // stupeň základového pasu zůstane na svém místě
  const cuts = stripCuts(d).flatMap((x) => {
    if (!affectedIds.has(x.wallId)) return [];
    const w = d.walls[x.wallId]!;
    const a = d.wallNodes[w.startNode]!;
    const b = d.wallNodes[w.endNode]!;
    return [{ x, c: lerp(a, b, x.offsetMm / distance(a, b)) }];
  });
  for (const m of moves) {
    const n = d.wallNodes[m.nodeId]!;
    n.x = m.x;
    n.y = m.y;
    touch(n, ctx);
  }
  for (const w of affected) touch(w, ctx);
  for (const { o, c } of centers) {
    const w = d.walls[o.wallId]!;
    const a = d.wallNodes[w.startNode]!;
    const b = d.wallNodes[w.endNode]!;
    const len = distance(a, b);
    o.offsetMm = len === 0 ? 0 : ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / len;
  }
  for (const { pl, c } of anchored) {
    const w = d.walls[pl.wallId]!;
    const a = d.wallNodes[w.startNode]!;
    const b = d.wallNodes[w.endNode]!;
    const len = distance(a, b);
    pl.offsetMm = len === 0 ? 0 : ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / len;
  }
  for (const { x, c } of cuts) {
    const w = d.walls[x.wallId]!;
    const a = d.wallNodes[w.startNode]!;
    const b = d.wallNodes[w.endNode]!;
    const len = distance(a, b);
    x.set(len === 0 ? 0 : ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / len);
  }
  for (const { o } of centers) checkOpeningFits(d, o, o.id);
  if (join)
    for (const nodeId of moved) if (d.wallNodes[nodeId]) autoJoinEnd(d, ctx, nodeId, joinTolMm);
});

export const splitWall = defineCommand<{ id: Id; t: number }>('wall.split', (d, { id, t }, ctx) => {
  splitWallAt(d, ctx, id, t);
});

/** Spojí dvě navazující stěny ve stejném směru a se stejnými vlastnostmi přes uzel stupně 2. */
export const joinWalls = defineCommand<{ nodeId: Id }>('wall.join', (d, { nodeId }, ctx) => {
  const ws = Object.values(d.walls).filter((w) => w.startNode === nodeId || w.endNode === nodeId);
  if (ws.length !== 2) throw new CommandError('Spojit lze jen dvě stěny v uzlu.');
  const [a, b] = ws as [Draft<Wall>, Draft<Wall>];
  if (a.thicknessMm !== b.thicknessMm || a.type !== b.type)
    throw new CommandError('Stěny mají různou tloušťku nebo typ.');
  const farA = a.startNode === nodeId ? a.endNode : a.startNode;
  const farB = b.startNode === nodeId ? b.endNode : b.startNode;
  const n = d.wallNodes[nodeId]!;
  const pa = d.wallNodes[farA]!;
  const pb = d.wallNodes[farB]!;
  if (Math.abs(cross(normalize(sub(n, pa)), normalize(sub(pb, n)))) > 1e-6) {
    throw new CommandError('Stěny neleží v jedné přímce.');
  }
  // a: farA → nodeId, prodloužit na farB; otvory z b přepočítat
  const lenA = distance(pa, n);
  const aStartsAtFar = a.startNode === farA;
  const flipA = (o: Draft<Opening>) => (aStartsAtFar ? o.offsetMm : lenA - o.offsetMm);
  for (const o of Object.values(d.openings)) {
    if (o.wallId === a.id) o.offsetMm = flipA(o);
    if (o.wallId === b.id) {
      o.offsetMm = lenA + (b.startNode === nodeId ? o.offsetMm : distance(n, pb) - o.offsetMm);
      o.wallId = a.id;
    }
  }
  // prvky: stejný přepočet; obrácený směr stěny prohodí i stranu líce
  const flipSide = (side: 'left' | 'right') => (side === 'left' ? 'right' : 'left');
  for (const { placement: pl } of anchorOwners(d)) {
    if (pl.kind !== 'wall') continue;
    if (pl.wallId === a.id && !aStartsAtFar) {
      pl.offsetMm = lenA - pl.offsetMm;
      pl.side = flipSide(pl.side);
    } else if (pl.wallId === b.id) {
      const same = b.startNode === nodeId;
      pl.offsetMm = lenA + (same ? pl.offsetMm : distance(n, pb) - pl.offsetMm);
      if (!same) pl.side = flipSide(pl.side);
      pl.wallId = a.id;
    }
  }
  joinWallStrips(
    d,
    { id: a.id, lengthMm: lenA, flip: !aStartsAtFar },
    { id: b.id, lengthMm: distance(n, pb), flip: b.startNode !== nodeId },
    ctx,
  );
  a.startNode = farA;
  a.endNode = farB;
  delete d.walls[b.id];
  delete d.wallNodes[nodeId];
  touch(a, ctx);
});

// ---------------------------------------------------------------- otvory

const OPENING_DEFAULTS: Record<OpeningKind, { widthMm: number; heightMm: number; sillMm: number }> =
  {
    door: { widthMm: 900, heightMm: 2020, sillMm: 0 },
    window: { widthMm: 1200, heightMm: 1500, sillMm: 900 },
    gate: { widthMm: 2500, heightMm: 2250, sillMm: 0 },
    passage: { widthMm: 900, heightMm: 2020, sillMm: 0 },
    // výchozí rozměry pro kreslení (ne z normy); uživatel je upraví ve vlastnostech
    frenchDoor: { widthMm: 1600, heightMm: 2200, sillMm: 0 },
    pocketDoor: { widthMm: 800, heightMm: 1970, sillMm: 0 },
    liftSlide: { widthMm: 3000, heightMm: 2200, sillMm: 0 },
    tiltSlide: { widthMm: 1800, heightMm: 2200, sillMm: 0 },
  };

const DEFAULT_SWING = { hinge: 'start', side: 'left' } as const;

/** Druhy otvorů s otočným křídlem (kreslí se oblouk otevírání). */
export function hasSwing(kind: OpeningKind): boolean {
  return kind === 'door' || kind === 'frenchDoor';
}

/**
 * Druhy otvorů se stranou křídla (`swing`): otočné dveře, dveře do pouzdra (strana pouzdra)
 * a HST / PSK (`swing.side` = strana stěny, kde je posuvná rovina).
 */
export function hasLeafSide(kind: OpeningKind): boolean {
  return hasSwing(kind) || kind === 'pocketDoor' || isSlidingKind(kind);
}

/** Výchozí rozměry nového otvoru daného druhu. */
export function openingDefaults(kind: OpeningKind): {
  widthMm: number;
  heightMm: number;
  sillMm: number;
} {
  return OPENING_DEFAULTS[kind];
}

function checkOpeningFits(
  d: D,
  o: Pick<Opening, 'wallId' | 'kind' | 'offsetMm' | 'widthMm' | 'swing'>,
  selfId?: Id,
): void {
  const wallId = o.wallId;
  const len = wallLength(d, wallOf(d, wallId));
  if (!(o.widthMm > 0)) throw new CommandError('Šířka otvoru musí být kladná.');
  const { startMm: a, endMm: b } = openingWallSpan(o);
  if (a < -0.5 || b > len + 0.5) {
    throw new CommandError(
      o.kind === 'pocketDoor'
        ? 'Otvor s pouzdrem přesahuje délku stěny.'
        : 'Otvor přesahuje délku stěny.',
    );
  }
  if (overlapsOccupied(a, b, occupiedOnWall(d as Project, wallId, selfId))) {
    throw new CommandError('Otvor se překrývá s jiným otvorem na stěně.');
  }
}

export interface AddOpeningPayload {
  wallId: Id;
  kind: OpeningKind;
  offsetMm: number;
  widthMm?: number;
  heightMm?: number;
  sillMm?: number;
  swing?: Opening['swing'];
  panels?: Opening['panels'];
  code?: string | null;
  blindCode?: string | null;
  origin?: Origin;
  confidence?: number | null;
  reason?: string | null;
  review?: ReviewState | null;
  id?: Id;
}

export const addOpening = defineCommand<AddOpeningPayload>('opening.add', (d, p, ctx) => {
  insertOpening(d, p, ctx);
});

function insertOpening(d: D, p: AddOpeningPayload, ctx: CommandContext): Id {
  const def = OPENING_DEFAULTS[p.kind];
  const widthMm = p.widthMm ?? def.widthMm;
  const swing = p.swing ?? (hasLeafSide(p.kind) ? { ...DEFAULT_SWING } : null);
  checkOpeningFits(d, { wallId: p.wallId, kind: p.kind, offsetMm: p.offsetMm, widthMm, swing });
  const panels = p.panels === undefined ? defaultPanels(p.kind) : p.panels;
  const panelError = validatePanels(p.kind, panels);
  if (panelError) throw new CommandError(panelError);
  const id = p.id ?? ctx.ids.next();
  d.openings[id] = {
    id,
    origin: originFor(ctx, p.origin),
    locked: false,
    wallId: p.wallId,
    kind: p.kind,
    offsetMm: p.offsetMm,
    widthMm,
    heightMm: p.heightMm ?? def.heightMm,
    sillMm: p.sillMm ?? def.sillMm,
    swing,
    panels,
    code: p.code ?? null,
    blindCode: p.blindCode ?? null,
    confidence: p.confidence ?? null,
    reason: p.reason ?? null,
    review: p.review ?? null,
  };
  return id;
}

export const updateOpening = defineCommand<
  { id: Id } & Partial<
    Pick<
      Opening,
      | 'wallId'
      | 'kind'
      | 'offsetMm'
      | 'widthMm'
      | 'heightMm'
      | 'sillMm'
      | 'swing'
      | 'panels'
      | 'code'
      | 'floorRoomId'
      | 'doorSize'
      | 'blindCode'
    >
  >
>('opening.update', (d, { id, ...c }, ctx) => {
  const o = d.openings[id];
  if (!o) throw new CommandError(`Otvor ${id} neexistuje.`);
  if (c.wallId && c.wallId !== o.wallId) {
    // přesun na jinou stěnu: jen v rámci stejného podlaží
    if (wallOf(d, c.wallId).floorId !== wallOf(d, o.wallId).floorId) {
      throw new CommandError('Otvor lze přesunout jen na stěnu stejného podlaží.');
    }
  }
  // Převod na HST odstraní zděný parapet, zachová nadpraží a respektuje explicitní rozměry.
  if (c.kind === 'liftSlide' && o.kind !== 'liftSlide' && c.sillMm === undefined) {
    c.sillMm = 0;
    c.heightMm ??= o.heightMm + o.sillMm;
  }
  Object.assign(o, c);
  if (o.kind !== 'door') delete o.doorSize;
  if (o.doorSize) {
    const { widthMm, heightMm } = o.doorSize;
    if (!(widthMm > 0 && heightMm > 0 && widthMm <= o.widthMm && heightMm <= o.heightMm))
      throw new CommandError('Rozměry dveří musí být kladné a nesmí přesáhnout stavební otvor.');
  }
  // stranu křídla mají jen dveře; při změně druhu ji doplníme nebo odebereme
  if (c.kind && c.swing === undefined) {
    if (!hasLeafSide(c.kind)) o.swing = null;
    else if (!o.swing) o.swing = { ...DEFAULT_SWING };
  }
  // dělení na dílce mají jen HST a PSK; mezi nimi se zachová
  if (c.kind && c.panels === undefined) {
    if (!isSlidingKind(c.kind)) o.panels = null;
    else if (!o.panels) o.panels = defaultPanels(c.kind);
  }
  const panelError = validatePanels(o.kind, o.panels);
  if (panelError) throw new CommandError(panelError);
  checkOpeningFits(d, o, o.id);
  touch(o, ctx);
});

export const removeOpening = defineCommand<{ id: Id }>('opening.remove', (d, { id }) => {
  if (!d.openings[id]) throw new CommandError(`Otvor ${id} neexistuje.`);
  releaseOpeningAnchors(d, id);
  delete d.openings[id];
});

// ---------------------------------------------------------------- místnosti

export interface AddRoomPayload {
  floorId: Id;
  boundary: RoomBoundary;
  number?: string;
  name?: string;
  type?: RoomType;
  clearHeightMm?: number;
  areaTableM2?: number | null;
  origin?: Origin;
  confidence?: number | null;
  reason?: string | null;
  review?: ReviewState | null;
}

export const addRoom = defineCommand<AddRoomPayload>('room.add', (d, p, ctx) => {
  const floor = floorOf(d, p.floorId);
  if (p.boundary.kind === 'manual' && p.boundary.polygon.length < 3) {
    throw new CommandError('Místnost potřebuje aspoň tři body.');
  }
  const id = ctx.ids.next();
  d.rooms[id] = {
    id,
    origin: originFor(ctx, p.origin),
    locked: false,
    floorId: p.floorId,
    boundary: structuredClone(p.boundary),
    number: p.number ?? '',
    name: p.name ?? '',
    type: p.type ?? 'room',
    clearHeightMm: p.clearHeightMm ?? floor.clearHeightMm,
    areaTableM2: p.areaTableM2 ?? null,
    confidence: p.confidence ?? null,
    reason: p.reason ?? null,
    review: p.review ?? null,
  };
});

export const updateRoom = defineCommand<
  { id: Id } & Partial<
    Pick<
      Room,
      | 'ceilingBuildUpMm'
      | 'floorBuildUpMm'
      | 'lighting'
      | 'lightScenes'
      | 'number'
      | 'name'
      | 'type'
      | 'clearHeightMm'
      | 'areaTableM2'
      | 'boundary'
    >
  >
>('room.update', (d, { id, ...c }, ctx) => {
  const r = d.rooms[id];
  if (!r) throw new CommandError(`Místnost ${id} neexistuje.`);
  if (c.floorBuildUpMm != null && (!Number.isFinite(c.floorBuildUpMm) || c.floorBuildUpMm < 0))
    throw new CommandError('Tloušťka podlahy musí být nezáporná.');
  if (
    c.ceilingBuildUpMm != null &&
    (!Number.isFinite(c.ceilingBuildUpMm) || c.ceilingBuildUpMm < 0)
  )
    throw new CommandError('Tloušťka stropu musí být nezáporná.');
  if (Object.values(c.lighting ?? {}).some((v) => v !== undefined && !(v >= 0 && v <= 100)))
    throw new CommandError('Odrazivost a propustnost jsou 0 až 100 %.');
  const seen = new Set<string>();
  for (const s of c.lightScenes ?? []) {
    if (seen.has(s.id) || !s.name.trim())
      throw new CommandError('Scéna potřebuje vlastní název a ID.');
    seen.add(s.id);
    if (s.hoursPerYear !== null && !(s.hoursPerYear >= 0 && s.hoursPerYear <= 8784))
      throw new CommandError('Doba svícení je 0 až 8784 hodin ročně.');
    for (const [deviceId, v] of Object.entries(s.levels)) {
      if (!d.devices[deviceId as Id]) throw new CommandError('Světlo scény neexistuje.');
      if (Object.values(v).some((x) => x !== undefined && !(x >= 0 && x <= 100)))
        throw new CommandError('Jas scény je 0 až 100 %.');
    }
  }
  Object.assign(r, structuredClone(c));
  touch(r, ctx);
});

export const removeRoom = defineCommand<{ id: Id }>('room.remove', (d, { id }) => {
  if (!d.rooms[id]) throw new CommandError(`Místnost ${id} neexistuje.`);
  for (const o of Object.values(d.openings)) if (o.floorRoomId === id) delete o.floorRoomId;
  delete d.rooms[id];
});

/**
 * Automatika: založí místnost pro každou uzavřenou oblast bez místnosti a odebere
 * automatické nezamčené místnosti, jejichž oblast zanikla. Ruční a zamčené nemění.
 */
export const detectFloorRooms = defineCommand<{ floorId: Id }>(
  'room.detectAll',
  (d, { floorId }, ctx) => {
    floorOf(d, floorId);
    const detected = detectRooms(floorWalls(d as Project, floorId)).rooms;
    const existing = Object.values(d.rooms).filter((r) => r.floorId === floorId);
    const covered = new Set<number>();
    for (const r of existing) {
      const probe =
        r.boundary.kind === 'auto' ? r.boundary.seed : interiorPoint(r.boundary.polygon);
      const hit = probe ? roomAt(detected, probe) : undefined;
      if (hit) covered.add(detected.indexOf(hit));
      else if (r.origin === 'auto' && !r.locked && r.boundary.kind === 'auto') delete d.rooms[r.id];
    }
    detected.forEach((room, i) => {
      if (covered.has(i)) return;
      const seed = interiorPoint(room.clearPolygon);
      if (!seed || !pointInPolygon(seed, room.axisPolygon)) return;
      const id = ctx.ids.next();
      d.rooms[id] = {
        id,
        origin: originFor(ctx),
        locked: false,
        floorId,
        boundary: { kind: 'auto', seed },
        number: '',
        name: '',
        type: 'room',
        clearHeightMm: d.floors[floorId]!.clearHeightMm,
        areaTableM2: null,
        confidence: null,
        reason: null,
        review: null,
      };
    });
  },
);

// ---------------------------------------------------------------- podklad a umístění podlaží

export const setUnderlay = defineCommand<{ floorId: Id; underlay: Underlay | null }>(
  'floor.setUnderlay',
  (d, { floorId, underlay }, ctx) => {
    const f = floorOf(d, floorId);
    f.underlay = underlay ? structuredClone(underlay) : null;
    touch(f, ctx);
  },
);

export const updateUnderlay = defineCommand<
  { floorId: Id } & Partial<Omit<Underlay, 'assetId' | 'kind'>>
>('floor.updateUnderlay', (d, { floorId, ...c }, ctx) => {
  const f = floorOf(d, floorId);
  if (!f.underlay) throw new CommandError('Podlaží nemá podklad.');
  Object.assign(f.underlay, structuredClone(c));
  touch(f, ctx);
});

export const setFloorPlacement = defineCommand<{
  floorId: Id;
  offsetMm: Point;
  rotationDeg: number;
}>('floor.setPlacement', (d, { floorId, offsetMm, rotationDeg }, ctx) => {
  const f = floorOf(d, floorId);
  f.placement = { offsetMm: { ...offsetMm }, rotationDeg };
  touch(f, ctx);
});

// ---------------------------------------------------------------- zámek

export type PlanCollection = 'walls' | 'wallNodes' | 'openings' | 'rooms';

export const setPlanEntityFlags = defineCommand<{
  collection: PlanCollection;
  id: Id;
  locked?: boolean;
  origin?: Origin;
}>('plan.setFlags', (d, { collection, id, locked, origin }, ctx) => {
  if (ctx.actor !== 'user') throw new CommandError('Zámek a původ mění jen uživatel.');
  const e = (d[collection] as Record<Id, { origin: Origin; locked: boolean }>)[id];
  if (!e) throw new CommandError(`Entita ${id} neexistuje.`);
  if (locked !== undefined) e.locked = locked;
  if (origin !== undefined) e.origin = origin;
});

/** Návrh půdorysu z importu: indexy místo ID, vše v mm souřadnic podlaží. */
export interface ImportPlanPayload {
  floorId: Id;
  nodes: Point[];
  walls: {
    start: number;
    end: number;
    thicknessMm: number;
    type: WallType;
    confidence: number | null;
    reason: string | null;
  }[];
  openings: (Omit<AddOpeningPayload, 'wallId' | 'origin' | 'id' | 'review'> & { wall: number })[];
  /** Místnosti: semínko uvnitř oblasti (číslo místnosti v půdorysu) a údaje z tabulky. */
  rooms?: (Omit<AddRoomPayload, 'floorId' | 'boundary' | 'origin' | 'review'> & {
    seed: Point;
  })[];
}

/**
 * Vloží návrh importu jako jeden krok (jedno zpět). Jen do prázdného podlaží (M1b Q2);
 * všechny entity mají origin=auto, aby je šlo odlišit od ruční práce.
 */
export const importPlan = defineCommand<ImportPlanPayload>('plan.import', (d, p, ctx) => {
  const floor = floorOf(d, p.floorId);
  const onFloor = (e: { floorId: Id }) => e.floorId === p.floorId;
  if (
    Object.values(d.wallNodes).some(onFloor) ||
    Object.values(d.walls).some(onFloor) ||
    Object.values(d.rooms).some(onFloor)
  ) {
    throw new CommandError('Import je možný jen do prázdného podlaží.');
  }
  const nodeIds = p.nodes.map((pt) => addNode(d, ctx, p.floorId, pt, 'auto'));
  const wallIds = p.walls.map((w) => {
    const s = nodeIds[w.start];
    const e = nodeIds[w.end];
    if (!s || !e || s === e) throw new CommandError('Stěna z importu odkazuje na neplatný uzel.');
    if (!(w.thicknessMm > 0)) throw new CommandError('Tloušťka stěny musí být kladná.');
    const id = ctx.ids.next();
    d.walls[id] = {
      id,
      origin: 'auto',
      locked: false,
      floorId: p.floorId,
      startNode: s,
      endNode: e,
      thicknessMm: w.thicknessMm,
      heightMm: floor.clearHeightMm,
      type: w.type,
      layers: [],
      confidence: w.confidence,
      reason: w.reason,
      review: 'pending',
    };
    return id;
  });
  for (const { wall, ...o } of p.openings) {
    const wallId = wallIds[wall];
    if (!wallId) throw new CommandError('Otvor z importu odkazuje na neplatnou stěnu.');
    insertOpening(d, { ...o, wallId, origin: 'auto', review: 'pending' }, ctx);
  }
  for (const { seed, ...r } of p.rooms ?? []) {
    const id = ctx.ids.next();
    d.rooms[id] = {
      id,
      origin: 'auto',
      locked: false,
      floorId: p.floorId,
      boundary: { kind: 'auto', seed: { x: seed.x, y: seed.y } },
      number: r.number ?? '',
      name: r.name ?? '',
      type: r.type ?? 'room',
      clearHeightMm: r.clearHeightMm ?? floor.clearHeightMm,
      areaTableM2: r.areaTableM2 ?? null,
      confidence: r.confidence ?? null,
      reason: r.reason ?? null,
      review: 'pending',
    };
  }
});

/**
 * Přijetí návrhů z importu (kontrolní seznam M1c). Bez `ids` přijme vše čekající na podlaží.
 * Přijetí nezamyká a původ (auto) nemění (M1 Q7) – je to potvrzení, ne ruční úprava.
 */
export const acceptReview = defineCommand<{ ids?: Id[]; floorId?: Id }>(
  'review.accept',
  (d, { ids, floorId }) => {
    const wanted = ids ? new Set<string>(ids) : null;
    const wallFloor = (wallId: Id) => d.walls[wallId]?.floorId;
    const pick = (id: Id, floor: Id | undefined) =>
      wanted ? wanted.has(id) : floorId !== undefined && floor === floorId;
    for (const w of Object.values(d.walls)) {
      if (w.review === 'pending' && pick(w.id, w.floorId)) w.review = 'accepted';
    }
    for (const o of Object.values(d.openings)) {
      if (o.review === 'pending' && pick(o.id, wallFloor(o.wallId))) o.review = 'accepted';
    }
    for (const r of Object.values(d.rooms)) {
      if (r.review === 'pending' && pick(r.id, r.floorId)) r.review = 'accepted';
    }
    for (const v of Object.values(d.devices)) {
      if (v.review === 'pending' && pick(v.id, v.floorId)) v.review = 'accepted';
    }
  },
);

/** Uloží (nebo nahradí podle id) kopii importního profilu v projektu. */
export const saveImportProfile = defineCommand<{ profile: ImportProfile }>(
  'importProfile.save',
  (d, { profile }) => {
    const copy = structuredClone(profile);
    const i = d.importProfiles.findIndex((x) => x.id === profile.id);
    if (i >= 0) d.importProfiles[i] = copy;
    else d.importProfiles.push(copy);
  },
);
