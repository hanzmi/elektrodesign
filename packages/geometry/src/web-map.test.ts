import { expect, it } from 'vitest';
import { mapOffset, mapPoint, mapTiles, mapZoom } from './web-map';

const view = { lat: 50.0833, lon: 14.42, zoom: 16 };

it('bod převede na pixely a zpět', () => {
  const p = mapPoint(view, 120, -75);
  expect(p.lon).toBeGreaterThan(view.lon);
  expect(p.lat).toBeGreaterThan(view.lat);
  const back = mapOffset(view, p);
  expect(back.x).toBeCloseTo(120, 6);
  expect(back.y).toBeCloseTo(-75, 6);
});

it('přiblížení nechá bod pod kurzorem na místě', () => {
  const p = mapPoint(view, 90, 40);
  const near = mapZoom(view, 18, 90, 40);
  expect(near.zoom).toBe(18);
  expect(mapOffset(near, p).x).toBeCloseTo(90, 5);
  expect(mapOffset(near, p).y).toBeCloseTo(40, 5);
});

it('dlaždice pokryjí celý výřez a odpovídají číslování služby', () => {
  const tiles = mapTiles(view, 600, 320);
  // střed Prahy, ověřeno na dlaždici ČÚZK 16/22202/35393
  expect(tiles).toContainEqual(expect.objectContaining({ row: 22202, col: 35393 }));
  expect(Math.min(...tiles.map((t) => t.x))).toBeLessThanOrEqual(-300);
  expect(Math.max(...tiles.map((t) => t.x)) + 256).toBeGreaterThanOrEqual(300);
  expect(Math.min(...tiles.map((t) => t.y))).toBeLessThanOrEqual(-160);
  expect(Math.max(...tiles.map((t) => t.y)) + 256).toBeGreaterThanOrEqual(160);
});
