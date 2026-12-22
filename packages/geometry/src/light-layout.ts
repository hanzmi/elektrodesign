import { type Vec2, add, sub, scale, dot, perpLeft, normalize, distance } from './vec2';
import { signedArea } from './polygon';

export function lightWall(poly: readonly Vec2[], i: number) {
  const a = poly[i]!,
    b = poly[(i + 1) % poly.length]!;
  const u = normalize(sub(b, a)),
    n = scale(perpLeft(u), Math.sign(signedArea(poly)));
  const length = distance(a, b);
  return {
    a,
    b,
    u,
    n,
    length,
    locate: (along: number, offset: number) => add(a, add(scale(u, along), scale(n, offset))),
    measure: (p: Vec2) => ({ along: dot(sub(p, a), u), offset: dot(sub(p, a), n) }),
  };
}
// Přichycení k bližší ze dvou os líce v obou směrech. Rozhoduje odchylka do 6°.
export function snapLightEnd(a: Vec2, b: Vec2, walls: ReturnType<typeof lightWall>[]) {
  const vector = sub(b, a);
  let best = distance(a, b) * Math.cos(Math.PI / 30),
    end = b;
  for (const wall of walls) {
    for (const axis of [wall.u, wall.n]) {
      const projection = dot(vector, axis);
      if (Math.abs(projection) > best) {
        best = Math.abs(projection);
        end = add(a, scale(axis, projection));
      }
    }
  }
  return end;
}
