import type { Id } from '@ed/core';
import type { WallAxis } from './plan';
import { lineIntersection } from './segment';
import { type Vec2, add, angle, distance, normalize, perpLeft, scale, sub } from './vec2';

/**
 * Obrys stěny jako čtyřúhelník (příp. s rohy napojenými na sousední stěny).
 * Pořadí: start-levý, konec-levý, konec-pravý, start-pravý („levý“ v matematické orientaci).
 */
export type WallOutline = [Vec2, Vec2, Vec2, Vec2];

interface End {
  wall: WallAxis;
  /** Směr od uzlu podél stěny. */
  dir: Vec2;
  at: 'start' | 'end';
}

/**
 * Obrysy všech stěn s napojením rohů: v každém uzlu se stěny seřadí podle úhlu a
 * sousední hrany se protnou (pokos). Při příliš ostrém úhlu se konec ponechá kolmý.
 */
export function wallOutlines(walls: readonly WallAxis[]): Map<Id, WallOutline> {
  const byNode = new Map<Id, End[]>();
  const push = (node: Id, end: End) => {
    const list = byNode.get(node) ?? [];
    list.push(end);
    byNode.set(node, list);
  };
  for (const w of walls) {
    push(w.startNode, { wall: w, dir: normalize(sub(w.b, w.a)), at: 'start' });
    push(w.endNode, { wall: w, dir: normalize(sub(w.a, w.b)), at: 'end' });
  }

  // výchozí kolmé konce
  const corners = new Map<Id, { startL: Vec2; startR: Vec2; endL: Vec2; endR: Vec2 }>();
  for (const w of walls) {
    const n = scale(perpLeft(normalize(sub(w.b, w.a))), w.thicknessMm / 2);
    corners.set(w.id, {
      startL: add(w.a, n),
      startR: sub(w.a, n),
      endL: add(w.b, n),
      endR: sub(w.b, n),
    });
  }

  for (const [, ends] of byNode) {
    if (ends.length < 2) continue;
    ends.sort((p, q) => angle(p.dir) - angle(q.dir));
    const node = ends[0]!.at === 'start' ? ends[0]!.wall.a : ends[0]!.wall.b;
    for (let i = 0; i < ends.length; i++) {
      const cur = ends[i]!;
      const next = ends[(i + 1) % ends.length]!;
      // hrana „vlevo“ od aktuální stěny (při pohledu od uzlu) a „vpravo“ od další
      const curLeft = add(node, scale(perpLeft(cur.dir), cur.wall.thicknessMm / 2));
      const nextRight = sub(node, scale(perpLeft(next.dir), next.wall.thicknessMm / 2));
      const hit = lineIntersection(curLeft, cur.dir, nextRight, next.dir);
      const maxMiter = 3 * Math.max(cur.wall.thicknessMm, next.wall.thicknessMm);
      if (!hit || distance(hit.point, node) > maxMiter) continue;
      setCorner(corners, cur, 'left', hit.point);
      setCorner(corners, next, 'right', hit.point);
    }
  }

  const out = new Map<Id, WallOutline>();
  for (const w of walls) {
    const c = corners.get(w.id)!;
    out.set(w.id, [c.startL, c.endL, c.endR, c.startR]);
  }
  return out;
}

/**
 * „Levá“ strana při pohledu od uzlu podél stěny odpovídá u startu levé straně stěny,
 * u konce pravé (směr je opačný).
 */
function setCorner(
  corners: Map<Id, { startL: Vec2; startR: Vec2; endL: Vec2; endR: Vec2 }>,
  end: End,
  sideFromNode: 'left' | 'right',
  point: Vec2,
): void {
  const c = corners.get(end.wall.id)!;
  if (end.at === 'start') {
    if (sideFromNode === 'left') c.startL = point;
    else c.startR = point;
  } else if (sideFromNode === 'left') c.endR = point;
  else c.endL = point;
}

/**
 * Výplň styku v uzlu se třemi a více stěnami (T-styk, křížení) nebo se změnou směru:
 * hvězdicový polygon z rohů všech konců stěn kolem uzlu. Zakryje mezery mezi obrysy.
 */
export const wallJoints = (
  walls: readonly WallAxis[],
  outlines: ReadonlyMap<Id, WallOutline>,
): Vec2[][] => wallJointsByNode(walls, outlines).map((j) => j.polygon);

/** Totéž i s uzlem, ke kterému výplň patří. */
export function wallJointsByNode(
  walls: readonly WallAxis[],
  outlines: ReadonlyMap<Id, WallOutline>,
): { nodeId: Id; polygon: Vec2[] }[] {
  const byNode = new Map<Id, { node: Vec2; points: Vec2[] }>();
  const add = (id: Id, node: Vec2, pts: Vec2[]) => {
    const entry = byNode.get(id) ?? { node, points: [] };
    entry.points.push(...pts);
    byNode.set(id, entry);
  };
  for (const w of walls) {
    const o = outlines.get(w.id);
    if (!o) continue;
    add(w.startNode, w.a, [o[0], o[3]]);
    add(w.endNode, w.b, [o[1], o[2]]);
  }
  const out: { nodeId: Id; polygon: Vec2[] }[] = [];
  for (const [nodeId, { node, points }] of byNode) {
    if (points.length < 4) continue;
    const sorted = points
      .map((p) => ({ p, a: angle(sub(p, node)) }))
      .sort((x, y) => x.a - y.a)
      .map((x) => x.p);
    out.push({ nodeId, polygon: sorted });
  }
  return out;
}
