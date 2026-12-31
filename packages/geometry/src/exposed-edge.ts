import { type Vec2, add, distance, lerp, normalize, perpLeft, scale, sub } from './vec2';
import { signedArea, pointInPolygon } from './polygon';
import { lineIntersection } from './segment';

/** Jak daleko před lícem se hledá soused, mm; menší mezera je jen zaokrouhlení os. */
const TOUCH = 1;
/** Kratší zbytky hrany vznikají jen šikmým řezem sousedů, mm. */
const SLIVER = 2;

/** Délka hrany a–b obrysu `own`, které se zvenku nedotýká žádný ze sousedů, mm. */
export function exposedEdgeMm(
  a: Vec2,
  b: Vec2,
  own: readonly Vec2[],
  others: readonly (readonly Vec2[])[],
): number {
  const length = distance(a, b);
  if (length < SLIVER) return 0;
  const out = signedArea(own) > 0 ? -1 : 1;
  const shift = scale(perpLeft(normalize(sub(b, a))), out * TOUCH);
  const from = add(a, shift);
  const dir = sub(b, a);
  const cuts = [0, 1];
  for (const poly of others)
    poly.forEach((v, i) => {
      const w = poly[(i + 1) % poly.length]!;
      const hit = lineIntersection(from, dir, v, sub(w, v));
      if (hit && hit.s > 0 && hit.s < 1 && hit.u >= 0 && hit.u <= 1) cuts.push(hit.s);
    });
  cuts.sort((x, y) => x - y);
  let sum = 0;
  cuts.slice(1).forEach((t, i) => {
    const part = (t - cuts[i]!) * length;
    if (part < SLIVER) return;
    const at = lerp(from, add(from, dir), (t + cuts[i]!) / 2);
    if (!others.some((poly) => pointInPolygon(at, poly))) sum += part;
  });
  return sum;
}
