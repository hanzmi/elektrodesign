import type { Id, OpeningKind, Project } from '@ed/core';
import { sideNormal } from './devices';
import { lightWall } from './light-layout';
import { openingEdges } from './opening';
import { floorWalls } from './plan';
import { type Vec2, add, distance, dot, normalize, scale, sub } from './vec2';

/** Odchylka obrysu místnosti od líce stěny, při které k ní obrys ještě patří. */
const FACE_TOLERANCE_MM = 30;
/** Kratší viditelný úsek otvoru se do místnosti nepočítá (jen dotyk v rohu). */
const MIN_VISIBLE_MM = 50;

/** Křídlo dveří: závěs, konec otevřeného a konec zavřeného křídla. */
export interface RoomDoorLeaf {
  hinge: Vec2;
  open: Vec2;
  closed: Vec2;
}
/** Otvor na obrysu místnosti; `leaves` jen u křídel, která se otevírají dovnitř. */
export interface RoomOpening {
  id: Id;
  kind: OpeningKind;
  a: Vec2;
  b: Vec2;
  leaves: RoomDoorLeaf[];
}

/** Otvory ve stěnách okolo místnosti promítnuté na její obrys. */
export function roomOpenings(p: Project, floorId: Id, poly: readonly Vec2[]): RoomOpening[] {
  const walls = floorWalls(p, floorId);
  const openings = Object.values(p.openings);
  return poly.flatMap((_, i) => {
    const edge = lightWall(poly, i);
    if (!edge.length) return [];
    return walls.flatMap((w) => {
      if (distance(w.a, w.b) === 0) return [];
      const dir = normalize(sub(w.b, w.a));
      if (Math.abs(dot(dir, edge.n)) > 0.02) return [];
      return openings.flatMap((o): RoomOpening[] => {
        if (o.wallId !== w.id) return [];
        // osa stěny leží za obrysem místnosti, nejvýš o půl tloušťky
        const mid = edge.measure(add(w.a, scale(dir, o.offsetMm)));
        if (mid.offset > FACE_TOLERANCE_MM || mid.offset < -w.thicknessMm / 2 - FACE_TOLERANCE_MM)
          return [];
        const { startMm, endMm } = openingEdges({ ...o, wallLengthMm: distance(w.a, w.b) });
        const along = (s: number) => edge.measure(add(w.a, scale(dir, s))).along;
        const from = Math.max(0, Math.min(along(startMm), along(endMm)));
        const to = Math.min(edge.length, Math.max(along(startMm), along(endMm)));
        if (to - from < MIN_VISIBLE_MM) return [];

        const leaves: RoomDoorLeaf[] = [];
        const leaf = (hinge: number, closed: number) => {
          const h = along(hinge);
          leaves.push({
            hinge: edge.locate(h, 0),
            open: edge.locate(h, Math.abs(closed - hinge)),
            closed: edge.locate(along(closed), 0),
          });
        };
        const inward = o.swing && dot(sideNormal(dir, o.swing.side), edge.n) > 0;
        if (inward && o.kind === 'door') {
          const half = Math.min(o.doorSize?.widthMm ?? o.widthMm, o.widthMm) / 2;
          const sign = o.swing!.hinge === 'start' ? -1 : 1;
          leaf(o.offsetMm + sign * half, o.offsetMm - sign * half);
        } else if (inward && o.kind === 'frenchDoor') {
          leaf(startMm, o.offsetMm);
          leaf(endMm, o.offsetMm);
        }
        return [{ id: o.id, kind: o.kind, a: edge.locate(from, 0), b: edge.locate(to, 0), leaves }];
      });
    });
  });
}
