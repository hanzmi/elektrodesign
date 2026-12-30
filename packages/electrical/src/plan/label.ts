import type { Vec2 } from '@ed/geometry';

/** Natočení popisku prvku: vodorovně, nebo svisle čitelně zdola nahoru. */
export interface LabelOrientation {
  angle: 0 | -90;
  anchor: 'start' | 'end';
}

/**
 * Popisek pokračuje v ose značky směrem `dir` od ní (osa y dolů). U vodorovné stěny je svisle a
 * čte se zdola nahoru, u svislé vodorovně; koncem u značky, když by se jinak četl k ní.
 */
export function labelOrientation(dir: Vec2): LabelOrientation {
  if (Math.abs(dir.y) > Math.abs(dir.x) + 1e-9)
    return { angle: -90, anchor: dir.y < 0 ? 'start' : 'end' };
  return { angle: 0, anchor: dir.x < 0 ? 'end' : 'start' };
}

/** Posun o `by` kolmo na řádek popisku, k dalšímu řádku. */
export const labelRowShift = (angle: 0 | -90, by: number): Vec2 =>
  angle === 0 ? { x: 0, y: by } : { x: by, y: 0 };
