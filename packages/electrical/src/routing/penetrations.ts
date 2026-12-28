import type { Id, PathPoint, Project } from '@ed/core';
import { floorWalls } from '@ed/geometry';
import type { RoutedCable } from './route';

type Line = Pick<RoutedCable, 'status' | 'points'>;
/** Místo na líci stěny: poloha podél osy a výška nad podlahou. */
interface FacePoint {
  s: number;
  z: number;
}
export interface WallCrossing {
  wallId: Id;
  floorId: Id;
  from: FacePoint;
  to: FacePoint;
  /** Místa na pravém a levém líci; stejné dvojice sdílí jeden prostup. */
  key: string;
}

/** Počet prostupů každého kabelu. Shodné dvojice míst sdílí jeden prostup. */
export function penetrationCounts(p: Project, cables: readonly Line[]) {
  const seen = new Set<string>();
  return wallCrossings(p, cables).map((list) => {
    let count = 0;
    for (const { key } of list) {
      if (seen.has(key)) continue;
      seen.add(key);
      count++;
    }
    return count;
  });
}

/** Průchod oběma líci stěny, i když je uvnitř stěny uzel trasy. */
export function wallCrossings(p: Project, cables: readonly Line[]): WallCrossing[][] {
  const walls = p.floorOrder.flatMap((f) =>
    floorWalls(p, f).map((w) => {
      const dx = w.b.x - w.a.x,
        dy = w.b.y - w.a.y,
        len = Math.hypot(dx, dy);
      const project = (v: PathPoint) => ({
        s: ((v.x - w.a.x) * dx + (v.y - w.a.y) * dy) / len,
        d: ((v.y - w.a.y) * dx - (v.x - w.a.x) * dy) / len,
        z: v.zMm,
      });
      return {
        id: w.id,
        f,
        len,
        project,
        r: w.thicknessMm / 2,
        h: Math.min(p.floors[f]!.clearHeightMm, p.walls[w.id]!.heightMm),
        holes: Object.values(p.openings).filter((o) => o.wallId === w.id),
      };
    }),
  );
  return cables.map((c) => {
    const found: WallCrossing[] = [];
    if (c.status === 'noRoute') return found;
    const floors = new Set(c.points.map((q) => q.floorId));
    for (const { id, f, len, project, r, h, holes } of walls) {
      if (!len || !floors.has(f)) continue;
      let entry: { side: number; key: string; at: FacePoint } | undefined;
      for (let i = 1; i < c.points.length; i++) {
        const a = c.points[i - 1]!,
          b = c.points[i]!;
        if (a.floorId !== f || b.floorId !== f) {
          entry = undefined;
          continue;
        }
        const u = project(a),
          v = project(b);
        if (Math.abs(u.d - v.d) < 1e-6) continue;
        const dir = Math.sign(v.d - u.d);
        for (const side of [-dir, dir]) {
          const t = (side * r - u.d) / (v.d - u.d);
          if (t < -1e-8 || t > 1 + 1e-8) continue;
          const s = u.s + t * (v.s - u.s),
            z = u.z + t * (v.z - u.z);
          if (
            s <= 0 ||
            s >= len ||
            z <= 0 ||
            z >= h ||
            holes.some(
              (o) =>
                Math.abs(s - o.offsetMm) <= o.widthMm / 2 &&
                z >= o.sillMm &&
                z <= o.sillMm + o.heightMm,
            )
          ) {
            entry = undefined;
            continue;
          }
          const key = Math.round(s) + ',' + Math.round(z);
          if (side === -dir) {
            entry = { side, key, at: { s, z } };
            continue;
          }
          if (entry && entry.side !== side) {
            found.push({
              wallId: id,
              floorId: f,
              from: entry.at,
              to: { s, z },
              key: id + '/' + (side > 0 ? entry.key + '/' + key : key + '/' + entry.key),
            });
          }
          entry = undefined;
        }
      }
    }
    return found;
  });
}
