import type { GeoPoint } from './web-map';

/**
 * S-JTSK (Křovák, kladné souřadnice Y na západ a X na jih v metrech) ↔ WGS 84.
 * Zobrazení podle EPSG:9819, posun základu EPSG:5239 (Česko, přesnost asi 1 m).
 */
export interface SjtskPoint {
  y: number;
  x: number;
}
const RAD = Math.PI / 180;
const BESSEL = { a: 6377397.155, f: 1 / 299.1528128 };
const WGS = { a: 6378137, f: 1 / 298.257223563 };
const e2 = ({ f }: { f: number }) => f * (2 - f);

const E = Math.sqrt(e2(BESSEL));
const LAT0 = 49.5 * RAD;
const LON0 = (24 + 50 / 60) * RAD;
const TILT = 30.2881397527778 * RAD;
const S0 = 78.5 * RAD;
const half = (v: number) => Math.tan(v / 2 + Math.PI / 4);
const unhalf = (v: number) => 2 * (Math.atan(v) - Math.PI / 4);
const bend = (lat: number) => (1 + E * Math.sin(lat)) / (1 - E * Math.sin(lat));
const ALFA = Math.sqrt(1 + (E ** 2 * Math.cos(LAT0) ** 4) / (1 - E ** 2));
const U0 = Math.asin(Math.sin(LAT0) / ALFA);
const K = (half(U0) / half(LAT0) ** ALFA) * bend(LAT0) ** ((ALFA * E) / 2);
const N = Math.sin(S0);
const RO0 =
  ((0.9999 * BESSEL.a * Math.sqrt(1 - E ** 2)) / (1 - E ** 2 * Math.sin(LAT0) ** 2)) *
  (1 / Math.tan(S0));

function toBessel({ y, x }: SjtskPoint) {
  const d = Math.atan2(y, x) / N;
  const s = unhalf((RO0 / Math.hypot(x, y)) ** (1 / N) * half(S0));
  const u = Math.asin(Math.cos(TILT) * Math.sin(s) - Math.sin(TILT) * Math.cos(s) * Math.cos(d));
  const v = Math.asin((Math.cos(s) * Math.sin(d)) / Math.cos(u));
  let lat = u;
  for (let i = 0; i < 8; i++)
    lat = unhalf(K ** (-1 / ALFA) * half(u) ** (1 / ALFA) * bend(lat) ** (E / 2));
  return { lat, lon: LON0 - v / ALFA };
}

/** Sedmiprvková transformace; rotace v úhlových vteřinách, měřítko v ppm. */
const SHIFT = { t: [572.213, 85.334, 461.94], r: [4.9732, 1.529, 5.2484], ppm: 3.5378 } as const;

export function sjtskToGeo(p: SjtskPoint): GeoPoint {
  const { lat, lon } = toBessel(p);
  const n = BESSEL.a / Math.sqrt(1 - E ** 2 * Math.sin(lat) ** 2);
  const [a, b, c] = [
    n * Math.cos(lat) * Math.cos(lon),
    n * Math.cos(lat) * Math.sin(lon),
    n * (1 - E ** 2) * Math.sin(lat),
  ];
  const [rx, ry, rz] = SHIFT.r.map((v) => (v / 3600) * RAD) as [number, number, number];
  const m = 1 + SHIFT.ppm * 1e-6;
  const X = SHIFT.t[0] + m * (a - rz * b + ry * c);
  const Y = SHIFT.t[1] + m * (rz * a + b - rx * c);
  const Z = SHIFT.t[2] + m * (-ry * a + rx * b + c);
  const q = Math.hypot(X, Y);
  const w = e2(WGS);
  let out = Math.atan2(Z, q * (1 - w));
  for (let i = 0; i < 6; i++) {
    const r = WGS.a / Math.sqrt(1 - w * Math.sin(out) ** 2);
    out = Math.atan2(Z + w * r * Math.sin(out), q);
  }
  return { lat: out / RAD, lon: Math.atan2(Y, X) / RAD };
}

/** Opačný převod; hledá bod, který se převede zpět přesně na zadané místo. */
export function geoToSjtsk(g: GeoPoint): SjtskPoint {
  let p = { y: 650_000, x: 1_080_000 };
  for (let i = 0; i < 12; i++) {
    const [o, dy, dx] = [p, { y: p.y + 1, x: p.x }, { y: p.y, x: p.x + 1 }].map(sjtskToGeo) as [
      GeoPoint,
      GeoPoint,
      GeoPoint,
    ];
    const [a, b] = [dy.lat - o.lat, dx.lat - o.lat];
    const [c, d] = [dy.lon - o.lon, dx.lon - o.lon];
    const [lat, lon] = [g.lat - o.lat, g.lon - o.lon];
    const det = a * d - b * c;
    const step = { y: (lat * d - b * lon) / det, x: (a * lon - c * lat) / det };
    p = { y: p.y + step.y, x: p.x + step.x };
    if (Math.hypot(step.y, step.x) < 1e-5) break;
  }
  return p;
}

/** Pravý azimut osy −X (severu sítě) v daném bodě, stupně. */
export function gridNorthDeg(p: SjtskPoint): number {
  const [a, b] = [sjtskToGeo(p), sjtskToGeo({ y: p.y, x: p.x - 100 })];
  const w = e2(WGS);
  const lat = a.lat * RAD;
  // stupeň šířky a délky mají na elipsoidu jinou délku
  const ratio = ((1 - w * Math.sin(lat) ** 2) / (1 - w)) * Math.cos(lat);
  return Math.atan2((b.lon - a.lon) * ratio, b.lat - a.lat) / RAD;
}
/** Rozsah souřadnic S-JTSK na území Česka s malou rezervou. */
export const inSjtsk = ({ y, x }: SjtskPoint) =>
  y >= 425_000 && y <= 910_000 && x >= 930_000 && x <= 1_235_000;
