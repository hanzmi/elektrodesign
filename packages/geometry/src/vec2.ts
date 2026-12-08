/** Bod nebo vektor v rovině podlaží, souřadnice v mm. */
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export const vec2 = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const length = (v: Vec2): number => Math.hypot(v.x, v.y);
export const distance = (a: Vec2, b: Vec2): number => length(sub(a, b));

/** Porovnání s tolerancí v mm (výchozí 0,001 mm). */
export const nearlyEqual = (a: Vec2, b: Vec2, epsMm = 1e-3): boolean => distance(a, b) <= epsMm;
