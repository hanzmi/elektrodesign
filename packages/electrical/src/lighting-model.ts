import {
  type Vec2,
  bbox,
  signedArea,
  pointInPolygon,
  segmentIntersection,
  distance,
} from '@ed/geometry';

export type Emitter = { a: Vec2; b: Vec2; z: number; flux: number; beam: number };
export function visible(a: Vec2, b: Vec2, poly: Vec2[]) {
  return !poly.some((v, i) => {
    const hit = segmentIntersection(a, b, v, poly[(i + 1) % poly.length]!);
    return hit && hit.t > 1e-7 && hit.t < 1 - 1e-7;
  });
}

// I(θ)=I0 cos^n(θ), normalizováno na tok do dolní polokoule. Úhel je plná šířka při poloviční svítivosti.
export function photometry(e: Emitter, plane: number, poly: Vec2[]) {
  const h = (e.z - plane) / 1000;
  const n = e.beam === 180 ? 0 : Math.log(0.5) / Math.log(Math.cos((e.beam * Math.PI) / 360));
  const count = Math.max(1, Math.min(160, Math.ceil(distance(e.a, e.b) / 100)));
  const intensity = (e.flux * (n + 1)) / (2 * Math.PI * count);
  const samples = Array.from({ length: count }, (_, i) => {
    const t = (i + 0.5) / count;
    return { x: e.a.x + (e.b.x - e.a.x) * t, y: e.a.y + (e.b.y - e.a.y) * t };
  });
  const sign = Math.sign(signedArea(poly));
  const convex = poly.every((v, i) => {
    const a = poly[(i + 1) % poly.length]!,
      b = poly[(i + 2) % poly.length]!;
    return ((a.x - v.x) * (b.y - a.y) - (a.y - v.y) * (b.x - a.x)) * sign >= 0;
  });
  return (p: Vec2) => {
    if (h <= 0) return 0;
    let lx = 0;
    for (const s of samples) {
      if (!convex && !visible(s, p, poly)) continue;
      const r2 = h * h + ((s.x - p.x) ** 2 + (s.y - p.y) ** 2) / 1e6;
      lx += (intensity * (h / Math.sqrt(r2)) ** (n + 1)) / r2;
    }
    return lx;
  };
}
export function grid(poly: Vec2[]) {
  const { minX: x, minY: y, maxX, maxY } = bbox(poly);
  const w = maxX - x,
    h = maxY - y;
  const step = Math.max(40, w / 100, h / 100);
  const cols = Math.max(1, Math.ceil(w / step)),
    rows = Math.max(1, Math.ceil(h / step));
  const points = Array.from({ length: cols * rows }, (_, i) => {
    const p = {
      x: x + (((i % cols) + 0.5) * w) / cols,
      y: y + ((Math.floor(i / cols) + 0.5) * h) / rows,
    };
    return pointInPolygon(p, poly) ? p : null;
  });
  return { x, y, w, h, cols, rows, points };
}
