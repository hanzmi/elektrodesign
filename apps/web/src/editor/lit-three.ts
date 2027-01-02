import type { Xyz } from '@ed/geometry';
import { BufferGeometry, type Color, Float32BufferAttribute } from 'three';
import type { RoomBake } from '../twinLight';
import { METRE } from './visual-three';

/** Plochy místnosti s barvou pro každý vrchol. */
export function litGeometry(
  bake: RoomBake,
  ranges: readonly (readonly [number, number])[],
  origin: Xyz,
): BufferGeometry {
  const { positions, uvs } = bake.surface;
  const g = new BufferGeometry();
  const cut = (list: readonly number[], k: number) =>
    ranges.flatMap(([s, n]) => list.slice(s * k, (s + n) * k));
  const points = cut(positions, 3).map((v, i) => (v - origin[i % 3]!) / METRE);
  g.setAttribute('position', new Float32BufferAttribute(points, 3));
  g.setAttribute('uv', new Float32BufferAttribute(cut(uvs, 2), 2));
  g.setAttribute('color', new Float32BufferAttribute(new Float32Array(points.length), 3));
  return g;
}
/** Jas bílé plochy s touto svítivostí (cd/m²) je v obrazu 1. Pevné, aby šly obrazy porovnat. */
export const REFERENCE_CD = 100;
/** Osvětlenost v lx na barvu obrazu. */
export const litColor = (c: Color, r: number, g: number, b: number) =>
  c.setRGB(r, g, b).multiplyScalar(1 / (Math.PI * REFERENCE_CD));
