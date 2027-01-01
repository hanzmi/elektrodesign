import { expect, it } from 'vitest';
import { area } from './polygon';
import { regionFaces } from './region';

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const cut = (...shapes: { x: number; y: number }[][]) =>
  regionFaces(shapes, (i) => !!i[0] && !i.includes(true, 1));
const net = (faces: ReturnType<typeof cut>) =>
  faces.reduce((s, f) => s + area(f.polygon) - f.holes.reduce((h, x) => h + area(x), 0), 0) / 1e6;

it('otvor uvnitř zůstane dírou', () => {
  const faces = cut(rect(0, 0, 10_000, 8000), rect(1000, 1000, 2000, 1000));
  expect(faces).toHaveLength(1);
  expect(faces[0]!.polygon).toHaveLength(4);
  expect(faces[0]!.holes).toHaveLength(1);
  expect(net(faces)).toBeCloseTo(78, 6);
});
it('otvor u hrany změní obrys a dva překryté otvory se slijí', () => {
  const edge = cut(rect(0, 0, 10_000, 8000), rect(-500, 1000, 2500, 1000));
  expect(edge).toHaveLength(1);
  expect(edge[0]!.holes).toHaveLength(0);
  expect(edge[0]!.polygon).toHaveLength(8);
  expect(net(edge)).toBeCloseTo(78, 6);
  const both = cut(
    rect(0, 0, 10_000, 8000),
    rect(1000, 1000, 2000, 1000),
    rect(2000, 1500, 2000, 1000),
  );
  expect(both[0]!.holes).toHaveLength(1);
  expect(net(both)).toBeCloseTo(80 - 3.5, 6);
});
it('průřez přes celou šířku plochu rozdělí a dotyk rohem ji neslije', () => {
  expect(cut(rect(0, 0, 10_000, 8000), rect(4000, -1, 1000, 8002))).toHaveLength(2);
  const corner = cut(rect(0, 0, 2000, 2000), rect(0, 1000, 1000, 1000), rect(1000, 0, 1000, 1000));
  expect(corner).toHaveLength(2);
  expect(net(corner)).toBeCloseTo(2, 6);
});
it('kruh přes okraj má stejnou plochu jako výpočet', () => {
  const circle = Array.from({ length: 96 }, (_, i) => ({
    x: 1000 * Math.cos((i * Math.PI) / 48),
    y: 4000 + 1000 * Math.sin((i * Math.PI) / 48),
  }));
  const faces = cut(rect(0, 0, 10_000, 8000), circle);
  expect(faces).toHaveLength(1);
  expect(net(faces)).toBeCloseTo(80 - area(circle) / 2e6, 4);
});
