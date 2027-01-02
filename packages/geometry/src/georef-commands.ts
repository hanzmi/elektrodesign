import {
  CommandError,
  type Georef,
  type Plot,
  type Point,
  type Project,
  defineCommand,
  emptyPlot,
  georefSchema,
} from '@ed/core';
import { z } from 'zod';
import { georefFrame, houseCentre, selfCrossing } from './georef';
import { type SjtskPoint, geoToSjtsk, inSjtsk } from './krovak';
import { centroid } from './polygon';

const grid = z.strictObject({ y: z.number(), x: z.number() });
/** Dál než tohle od domu už jde o jiný pozemek a dům se posadí znovu. */
const FAR_MM = 3_000_000;
const LIMIT_MM = 1e7;
/** Setiny mm: na celé mm by natočený pozemek změnil výměru o setiny m². */
const mm = ({ x, y }: Point): Point => ({
  x: Math.round(x * 100) / 100,
  y: Math.round(y * 100) / 100,
});

/** Poloha, při které střed domu leží v daném místě. */
function place(p: Project, at: SjtskPoint, topAzimuthDeg: number): Georef {
  const c = houseCentre(p);
  const o = georefFrame({ ...at, topAzimuthDeg }).toGrid({ x: -c.x, y: -c.y });
  const geo = georefSchema.safeParse({ ...o, topAzimuthDeg });
  if (!geo.success) throw new CommandError('Místo leží mimo Česko.');
  return geo.data;
}

/**
 * Hranice z lomových bodů v S-JTSK. Poprvé posadí dům doprostřed pozemku a natočí ho podle
 * azimutu výkresu; potom už polohu domu drží.
 */
export const setSurveyBoundary = defineCommand<{ points: SjtskPoint[] }>(
  'georef.setBoundary',
  (d, { points }) => {
    if (points.length < 3) throw new CommandError('Hranice pozemku potřebuje aspoň tři body.');
    if (!points.every(inSjtsk))
      throw new CommandError('Souřadnice nejsou v S-JTSK na území Česka (Y a X v metrech).');
    const p = d as unknown as Project;
    const local = (geo: Georef) => points.map(georefFrame(geo).toLocal);
    let geo = p.georef;
    if (!geo || local(geo).some((q) => Math.hypot(q.x, q.y) > FAR_MM)) {
      // odečtení prvního bodu drží těžiště přesné i u velkých čísel
      const o = points[0]!;
      const c = centroid(points.map((q) => ({ x: q.x - o.x, y: q.y - o.y })));
      geo = place(
        p,
        { y: o.y + c.y, x: o.x + c.x },
        geo?.topAzimuthDeg ?? p.energy?.topAzimuthDeg ?? 0,
      );
    }
    const boundary = local(geo).map(mm);
    if (boundary.some((q) => Math.abs(q.x) > LIMIT_MM || Math.abs(q.y) > LIMIT_MM))
      throw new CommandError('Pozemek je příliš velký, body jsou přes 10 km od domu.');
    if (selfCrossing(boundary))
      throw new CommandError('Hranice se kříží. Zadejte body v pořadí, jak jdou po obvodu.');
    d.georef = geo;
    (d.plot ??= emptyPlot()).boundary = boundary;
  },
  z.strictObject({ points: z.array(grid).max(1000) }),
);

/** Posadí dům na zadané místo, když pozemek souřadnice nemá. */
export const setGeoPlace = defineCommand<{ lat: number; lon: number }>(
  'georef.setPlace',
  (d, at) => {
    const p = d as unknown as Project;
    if (p.georef) throw new CommandError('Dům už na mapě je, posuňte ho.');
    d.georef = place(p, geoToSjtsk(at), p.energy?.topAzimuthDeg ?? 0);
  },
  z.strictObject({ lat: z.number().min(48).max(52), lon: z.number().min(11).max(20) }),
);

/** Posune a natočí dům po pozemku. Hranice, terén, plochy i okolí zůstanou na svém místě. */
export const moveHouse = defineCommand<{ dxMm: number; dyMm: number; topAzimuthDeg: number }>(
  'georef.moveHouse',
  (d, { dxMm, dyMm, topAzimuthDeg }) => {
    const p = d as unknown as Project;
    if (!p.georef) throw new CommandError('Dům na mapě ještě není, zadejte souřadnice pozemku.');
    const c = houseCentre(p);
    const turn = ((topAzimuthDeg - p.georef.topAzimuthDeg) * Math.PI) / 180;
    const rotate = (q: Point, sign: 1 | -1): Point => {
      const [cos, sin] = [Math.cos(turn), sign * Math.sin(turn)];
      return { x: q.x * cos - q.y * sin, y: q.x * sin + q.y * cos };
    };
    const back = rotate({ x: -c.x, y: -c.y }, 1);
    const o = georefFrame(p.georef).toGrid({ x: back.x + c.x + dxMm, y: back.y + c.y + dyMm });
    const geo = georefSchema.safeParse({ ...o, topAzimuthDeg });
    if (!geo.success) throw new CommandError('Místo leží mimo Česko.');
    d.georef = geo.data;
    if (!p.plot) return;
    const at = <T extends Point>(q: T): T => {
      const r = rotate({ x: q.x - c.x - dxMm, y: q.y - c.y - dyMm }, -1);
      const next = mm({ x: r.x + c.x, y: r.y + c.y });
      if (Math.abs(next.x) > LIMIT_MM || Math.abs(next.y) > LIMIT_MM)
        throw new CommandError('Dům by byl přes 10 km od pozemku.');
      return { ...q, ...next };
    };
    const { boundary, points, breaks, areas, profiles, objects } = p.plot;
    const along = <T extends { points: Point[] }>(x: T): T => ({ ...x, points: x.points.map(at) });
    d.plot = {
      boundary: boundary.map(at),
      points: points.map(at),
      breaks: breaks.map(along),
      areas: areas.map((x) => ({ ...x, polygon: x.polygon.map(at) })),
      profiles: profiles.map(along),
      objects: objects.map(along),
    } satisfies Plot;
  },
  z.strictObject({
    dxMm: z.number().min(-LIMIT_MM).max(LIMIT_MM),
    dyMm: z.number().min(-LIMIT_MM).max(LIMIT_MM),
    topAzimuthDeg: z.number().min(0).max(360),
  }),
);

/** Zapomene polohu na mapě; nakreslený pozemek zůstane. */
export const removeGeoref = defineCommand<Record<string, never>>(
  'georef.remove',
  (d) => {
    delete d.georef;
  },
  z.strictObject({}),
);
