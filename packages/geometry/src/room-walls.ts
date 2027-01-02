import type { Id } from '@ed/core';
import type { floorWalls } from './plan';
import { pointInPolygon, signedArea } from './polygon';
import type { Vec2 } from './vec2';

export type RoomOutline = { id: Id; polygon: Vec2[] };
export interface RoomWallPiece {
  wallId: Id;
  /** Líc, který místnost vidí; `right` je vpravo ve směru stěny na výkresu. */
  side: 'left' | 'right';
  /** Úsek podél osy stěny od počátečního uzlu, mm. */
  from: number;
  to: number;
  toRoomId: Id | null;
}

/** Stěny kolem místnosti po úsecích se stejným prostorem za stěnou. */
export function roomWallPieces(
  walls: ReturnType<typeof floorWalls>,
  room: RoomOutline,
  rooms: readonly RoomOutline[],
): { pieces: RoomWallPiece[]; bareMm: number } {
  const pieces: RoomWallPiece[] = [];
  let bareMm = 0;
  const turn = signedArea(room.polygon) > 0 ? 1 : -1;
  room.polygon.forEach((a, i) => {
    const b = room.polygon[(i + 1) % room.polygon.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) return;
    const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    // normála ven z místnosti
    const n = { x: u.y * turn, y: -u.x * turn };
    const covered: [number, number][] = [];
    for (const w of walls) {
      const wl = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      if (wl < 1) continue;
      const d = { x: (w.b.x - w.a.x) / wl, y: (w.b.y - w.a.y) / wl };
      if (Math.abs(d.x * u.y - d.y * u.x) > 0.01) continue;
      const gap = (w.a.x - a.x) * n.x + (w.a.y - a.y) * n.y;
      // obrys leží na líci stěny, u ručně kreslené místnosti nejvýš na její ose
      if (gap < -5 || gap > w.thicknessMm / 2 + 20) continue;
      const along = (q: Vec2) => (q.x - a.x) * u.x + (q.y - a.y) * u.y;
      const [s0, s1] = [along(w.a), along(w.b)].sort((x, y) => x - y) as [number, number];
      const [from, to] = [Math.max(0, s0), Math.min(len, s1)];
      if (to - from < 1) continue;
      covered.push([from, to]);
      const side = n.x * d.y - n.y * d.x > 0 ? 'right' : 'left';
      const beyond = gap + w.thicknessMm / 2 + 30;
      const at = (s: number) => ({
        x: a.x + u.x * s + n.x * beyond,
        y: a.y + u.y * s + n.y * beyond,
      });
      const marks = rooms
        .filter((r) => r.id !== room.id)
        .flatMap((r) => r.polygon.map(along))
        .filter((s) => s > from + 1 && s < to - 1);
      const cuts = [from, ...marks.sort((x, y) => x - y), to];
      cuts.slice(1).forEach((end, k) => {
        const start = cuts[k]!;
        if (end - start < 1) return;
        const probe = at((start + end) / 2);
        const other = rooms.find((r) => r.id !== room.id && pointInPolygon(probe, r.polygon));
        const onWall = [start, end]
          .map((s) => (a.x + u.x * s - w.a.x) * d.x + (a.y + u.y * s - w.a.y) * d.y)
          .sort((x, y) => x - y) as [number, number];
        const last = pieces.at(-1);
        const toRoomId = other?.id ?? null;
        if (
          last?.wallId === w.id &&
          last.side === side &&
          last.toRoomId === toRoomId &&
          (Math.abs(last.to - onWall[0]) < 1 || Math.abs(last.from - onWall[1]) < 1)
        ) {
          last.from = Math.min(last.from, onWall[0]);
          last.to = Math.max(last.to, onWall[1]);
        } else pieces.push({ wallId: w.id, side, from: onWall[0], to: onWall[1], toRoomId });
      });
    }
    let end = 0;
    for (const [from, to] of covered.sort((x, y) => x[0] - y[0])) {
      bareMm += Math.max(0, from - end);
      end = Math.max(end, to);
    }
    bareMm += Math.max(0, len - end);
  });
  return { pieces, bareMm };
}
