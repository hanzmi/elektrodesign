/** Bod nebo vektor v rovině podlaží, souřadnice v mm (osa y míří dolů jako na výkresu). */
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export const vec2 = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
/** z-složka vektorového součinu. */
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const length = (v: Vec2): number => Math.hypot(v.x, v.y);
export const distance = (a: Vec2, b: Vec2): number => length(sub(a, b));
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
export const normalize = (v: Vec2): Vec2 => {
  const l = length(v);
  return l === 0 ? { x: 0, y: 0 } : { x: v.x / l, y: v.y / l };
};
/** Kolmice „vlevo“ v matematické orientaci (x doprava, y nahoru). */
export const perpLeft = (v: Vec2): Vec2 => ({ x: -v.y, y: v.x });
export const angle = (v: Vec2): number => Math.atan2(v.y, v.x);
export const rotate = (v: Vec2, rad: number): Vec2 => {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
};

/** Porovnání s tolerancí v mm (výchozí 0,001 mm). */
export const nearlyEqual = (a: Vec2, b: Vec2, epsMm = 1e-3): boolean => distance(a, b) <= epsMm;
