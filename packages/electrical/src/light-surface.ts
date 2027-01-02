import type { Id, Project } from '@ed/core';
import {
  type VisualScene,
  type Xyz,
  fromPlacement,
  pointInPolygon,
  roomFloors,
  rotate,
} from '@ed/geometry';
import type { LightPoint } from './light-room';

/**
 * Plochy jedné místnosti rozdělené na malé trojúhelníky, ve kterých se počítá osvětlenost stejným
 * výpočtem jako mapa luxů. Obraz i mapa proto vycházejí ze stejných čísel.
 */
export interface LitSurface {
  roomId: Id;
  /** Trojúhelníky v osách scény (x doprava, y nahoru, z po výkresu), mm. */
  positions: number[];
  uvs: number[];
  /** Ke každému vrcholu pořadí bodu v `points`. */
  index: number[];
  /** Úseky trojúhelníků podle plochy scény, v počtu vrcholů. */
  parts: { key: string; start: number; count: number }[];
  /** Body výpočtu v souřadnicích podlaží, výška od podlahy. */
  points: LightPoint[];
}
type Corner = { p: Xyz; uv: [number, number] };
const MAX_POINTS = 4000;

const inRoom = (type: string) =>
  !['glass', 'hardware', 'facade', 'roof', 'pv', 'neighbour', 'fence', 'plant', 'ground'].includes(
    type,
  );

const IN_WALL: readonly string[] = ['leaf', 'frame', 'gate', 'sill'];

/** Hrany delší než `limit` se půlí; stejná hrana se v obou trojúhelnících rozdělí stejně. */
function split(t: [Corner, Corner, Corner], limit: number, out: [Corner, Corner, Corner][]) {
  const stack = [t];
  while (stack.length) {
    const c = stack.pop()!;
    const len = (i: number) => {
      const [a, b] = [c[i]!.p, c[(i + 1) % 3]!.p];
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    };
    const all = [len(0), len(1), len(2)];
    const i = all.indexOf(Math.max(...all));
    if (all[i]! <= limit) {
      out.push(c);
      continue;
    }
    const [a, b, d] = [c[i]!, c[(i + 1) % 3]!, c[(i + 2) % 3]!];
    const mid: Corner = {
      p: [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2, (a.p[2] + b.p[2]) / 2],
      uv: [(a.uv[0] + b.uv[0]) / 2, (a.uv[1] + b.uv[1]) / 2],
    };
    stack.push([a, mid, d], [mid, b, d]);
  }
}

export function litSurface(p: Project, scene: VisualScene, roomId: Id): LitSurface | null {
  const room = p.rooms[roomId];
  const floor = room && p.floors[room.floorId];
  if (!floor) return null;
  const level = roomFloors(p, room.floorId);
  const zone = level.zones.find((z) => z.id === roomId);
  if (!zone) return null;
  const top = floor.elevationMm + room.clearHeightMm;
  const base = floor.elevationMm + zone.mm - level.base;
  const turn = (-floor.placement.rotationDeg * Math.PI) / 180;
  const local = (q: Xyz) => fromPlacement({ x: q[0], y: q[2] }, floor.placement);
  const inside = (q: Xyz) =>
    q[1] > base - 10 && q[1] < top + 30 && pointInPolygon(local(q), zone.polygon);

  const found: { key: string; n: Xyz; lift: number; corners: [Corner, Corner, Corner] }[] = [];
  let area = 0;
  for (const x of scene.patches) {
    if (x.floorId !== room.floorId || !inRoom(x.type)) continue;
    // křídlo a rám leží ve stěně, osvětlenost se bere před nimi v místnosti
    const lift = IN_WALL.includes(x.type) ? 300 : 0;
    for (let i = 0; i < x.positions.length; i += 9) {
      const n = x.normals.slice(i, i + 3) as Xyz;
      const corners = [0, 1, 2].map((k): Corner => {
        const v = i + k * 3;
        return {
          p: x.positions.slice(v, v + 3) as Xyz,
          uv: x.uvs.slice((v / 3) * 2, (v / 3) * 2 + 2) as [number, number],
        };
      }) as [Corner, Corner, Corner];
      const c = [0, 1, 2].map(
        (k) => corners.reduce((s, q) => s + q.p[k]!, 0) / 3 + n[k]! * (lift || 30),
      ) as Xyz;
      if (!inside(c)) continue;
      const [a, b, d] = corners.map((q) => q.p) as [Xyz, Xyz, Xyz];
      const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
      const f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as const;
      area +=
        Math.hypot(
          e[1] * f[2] - e[2] * f[1],
          e[2] * f[0] - e[0] * f[2],
          e[0] * f[1] - e[1] * f[0],
        ) / 2;
      found.push({ key: x.key, n, lift, corners });
    }
  }
  if (!found.length) return null;
  const limit = Math.max(300, Math.sqrt((area * 2) / MAX_POINTS) * 1.5);
  const out: LitSurface = { roomId, positions: [], uvs: [], index: [], parts: [], points: [] };
  const known = new Map<string, number>();
  for (const { key, n, lift, corners } of found) {
    const small: [Corner, Corner, Corner][] = [];
    split(corners, limit, small);
    const last = out.parts.at(-1);
    const part = last?.key === key ? last : { key, start: out.positions.length / 3, count: 0 };
    if (part !== last) out.parts.push(part);
    const flat = rotate({ x: n[0], y: n[2] }, turn);
    for (const t of small) {
      const c = [0, 1, 2].map((k) => (t[0].p[k]! + t[1].p[k]! + t[2].p[k]!) / 3) as Xyz;
      for (const { p: q, uv } of t) {
        const id = [...q, ...n].map((v, i) => Math.round(v * (i < 3 ? 1 : 100))).join();
        let at = known.get(id);
        if (at === undefined) {
          at = out.points.length;
          known.set(id, at);
          // bod v rohu se posune kousek do plochy, aby neležel přesně ve stěně
          const r = q.map((v, k) => v + (c[k]! - v) * 0.05 + n[k]! * lift) as Xyz;
          out.points.push({
            ...local(r),
            z: Math.min(room.clearHeightMm - 1, Math.max(1, r[1] - floor.elevationMm)),
            n: [flat.x, flat.y, n[1]],
          });
        }
        out.positions.push(...q);
        out.uvs.push(...uv);
        out.index.push(at);
      }
      part.count += 3;
    }
  }
  return out;
}
