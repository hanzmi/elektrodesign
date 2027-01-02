import type { Georef, Point, Project } from '@ed/core';
import { applyPlacement } from './calibration';
import { type SjtskPoint, geoToSjtsk, gridNorthDeg, sjtskToGeo } from './krovak';
import { wallOutlines } from './outline';
import { floorWalls } from './plan';
import { bbox } from './polygon';
import { segmentIntersection } from './segment';
import { type GeoPoint, TILE, mapOffset, mapPoint } from './web-map';

/** Převod mezi mm projektu (y dolů) a S-JTSK. Jednou připravený převod slouží pro víc bodů. */
export function georefFrame(geo: Georef) {
  const a = ((geo.topAzimuthDeg - gridNorthDeg(geo)) * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const toGrid = (q: Point): SjtskPoint => {
    const [right, up] = [q.x / 1000, -q.y / 1000];
    return { y: geo.y - (right * c + up * s), x: geo.x - (up * c - right * s) };
  };
  const toLocal = (p: SjtskPoint): Point => {
    const [east, north] = [geo.y - p.y, geo.x - p.x];
    return { x: (east * c - north * s) * 1000, y: -(east * s + north * c) * 1000 };
  };
  return {
    toGrid,
    toLocal,
    toGeo: (q: Point): GeoPoint => sjtskToGeo(toGrid(q)),
    fromGeo: (g: GeoPoint): Point => toLocal(geoToSjtsk(g)),
  };
}

/** Obrysy stěn nejnižšího podlaží v mm projektu. */
export function houseOutlines(
  p: Pick<Project, 'floors' | 'floorOrder' | 'walls' | 'wallNodes'>,
): Point[][] {
  const floorId = p.floorOrder[0];
  if (!floorId) return [];
  return [...wallOutlines(floorWalls(p as Project, floorId)).values()].map((o) =>
    o.map((q) => applyPlacement(q, p.floors[floorId]!.placement)),
  );
}
/** Střed domu; bez stěn počátek projektu. */
export function houseCentre(p: Parameters<typeof houseOutlines>[0]): Point {
  const all = houseOutlines(p).flat();
  if (!all.length) return { x: 0, y: 0 };
  const b = bbox(all);
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
}

/** Kříží se strany mnohoúhelníku? Pak jsou body zadané ve špatném pořadí. */
export function selfCrossing(ring: readonly Point[]): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentIntersection(ring[i]!, ring[i + 1]!, ring[j]!, ring[(j + 1) % n]!)) return true;
    }
  return false;
}

/** Obvod v jednotkách souřadnic. */
export const perimeter = (ring: readonly Point[]) =>
  ring.reduce((sum, a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    return sum + Math.hypot(b.x - a.x, b.y - a.y);
  }, 0);

export interface PlacedTile {
  zoom: number;
  row: number;
  col: number;
  /** Afinní převod pixelů dlaždice na mm projektu (a, b, c, d, e, f jako v CSS). */
  matrix: [number, number, number, number, number, number];
}
/** Přiblížení mapy, při kterém má dlaždice na obrazovce zhruba svou velikost. */
export function tileZoom(lat: number, pxPerMm: number, min: number, max: number) {
  const equator = 2 * Math.PI * 6378137 * Math.cos((lat * Math.PI) / 180);
  return Math.min(max, Math.max(min, Math.round(Math.log2((equator * pxPerMm * 1000) / TILE))));
}
/** Dlaždice, které pokryjí výřez (rohy v mm projektu), uložené do souřadnic projektu. */
export function georefTiles(
  geo: Georef,
  corners: readonly Point[],
  zoom: number,
  limit = 150,
): PlacedTile[] {
  const frame = georefFrame(geo);
  const world = { lat: 0, lon: 0, zoom };
  const middle = (TILE * 2 ** zoom) / 2;
  const b = bbox(corners.map((q) => mapOffset(world, frame.toGeo(q))));
  const index = (v: number) => Math.floor((v + middle) / TILE);
  const [c0, c1, r0, r1] = [index(b.minX), index(b.maxX), index(b.minY), index(b.maxY)];
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > limit) return [];
  const known = new Map<string, Point>();
  const corner = (col: number, row: number) => {
    const key = `${col}/${row}`;
    let q = known.get(key);
    if (!q) {
      q = frame.fromGeo(mapPoint(world, col * TILE - middle, row * TILE - middle));
      known.set(key, q);
    }
    return q;
  };
  const out: PlacedTile[] = [];
  for (let row = r0; row <= r1; row++)
    for (let col = c0; col <= c1; col++) {
      const [o, x, y] = [corner(col, row), corner(col + 1, row), corner(col, row + 1)];
      const d = (a: number, z: number) => (a - z) / TILE;
      out.push({
        ...{ zoom, row, col },
        matrix: [d(x.x, o.x), d(x.y, o.y), d(y.x, o.x), d(y.y, o.y), o.x, o.y],
      });
    }
  return out;
}
