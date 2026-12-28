/** Dlaždicová mapa ve Web Mercatoru: přepočet zeměpisných souřadnic na pixely a výběr dlaždic. */
export interface GeoPoint {
  lat: number;
  lon: number;
}
export interface MapView extends GeoPoint {
  zoom: number;
}
export const TILE = 256;
const size = (zoom: number) => TILE * 2 ** zoom;

function project({ lat, lon }: GeoPoint, zoom: number) {
  const s = Math.sin((lat * Math.PI) / 180);
  return {
    x: (lon / 360 + 0.5) * size(zoom),
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size(zoom),
  };
}

/** Poloha bodu v pixelech od středu výřezu. */
export function mapOffset(view: MapView, p: GeoPoint) {
  const [a, c] = [project(p, view.zoom), project(view, view.zoom)];
  return { x: a.x - c.x, y: a.y - c.y };
}

/** Zeměpisný bod daný posunem od středu výřezu v pixelech. */
export function mapPoint(view: MapView, dx: number, dy: number): GeoPoint {
  const c = project(view, view.zoom);
  const n = Math.PI * (1 - (2 * (c.y + dy)) / size(view.zoom));
  return {
    lat: (Math.atan(Math.sinh(n)) * 180) / Math.PI,
    lon: ((c.x + dx) / size(view.zoom) - 0.5) * 360,
  };
}

/** Přiblíží nebo oddálí tak, že bod pod kurzorem zůstane na místě. */
export function mapZoom(view: MapView, zoom: number, dx = 0, dy = 0): MapView {
  const fixed = mapPoint(view, dx, dy);
  return { ...mapPoint({ ...fixed, zoom }, -dx, -dy), zoom };
}

/** Dlaždice, které výřez pokryjí, s polohou levého horního rohu od středu. */
export function mapTiles(view: MapView, width: number, height: number) {
  const c = project(view, view.zoom);
  const last = 2 ** view.zoom - 1;
  const span = (middle: number, length: number) => {
    const from = Math.max(0, Math.floor((middle - length / 2) / TILE));
    const to = Math.min(last, Math.floor((middle + length / 2) / TILE));
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  };
  return span(c.y, height).flatMap((row) =>
    span(c.x, width).map((col) => ({
      row,
      col,
      x: Math.round(col * TILE - c.x),
      y: Math.round(row * TILE - c.y),
    })),
  );
}
