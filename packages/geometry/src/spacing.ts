import type { Point } from '@ed/core';

type Interval = [number, number];
export type GapGuide = [Point, Point];

/** Vložit mezi sousedy, nebo zopakovat poslední mezeru na kraji řady. */
export function equalSpacing(start: number, size: number, refs: Interval[], tolerance: number) {
  if (refs.length < 2) return;
  const row = refs.slice().sort((a, b) => a[0] - b[0]);
  const index = row.filter(([a]) => a < start + size / 2).length;
  const left = row[index - 1],
    right = row[index];
  let target: number;
  if (left && right) target = (left[1] + right[0] - size) / 2;
  else if (left) target = left[1] + left[0] - row[index - 2]![1];
  else target = right![0] - size - (row[1]![0] - right![1]);
  if (Math.abs(target - start) > tolerance) return;
  row.splice(index, 0, [target, target + size]);
  const first = Math.max(0, Math.min(index - 1, row.length - 3));
  const gaps: Interval[] = [];
  for (let i = first; i < first + 2; i++) {
    const a = row[i]![1],
      b = row[i + 1]![0];
    if (b - a < 1) return;
    gaps.push([a, b]);
  }
  return { target, gaps };
}

type Box = Point & { widthMm: number; heightMm: number };
export function rowSpacing(box: Box, refs: Box[], axis: 'x' | 'y', tolerance: number) {
  const horizontal = axis === 'x';
  const size = horizontal ? 'widthMm' : 'heightMm';
  const center = (r: Box) => (horizontal ? r.y + r.heightMm / 2 : r.x + r.widthMm / 2);
  const c = center(box);
  const match = equalSpacing(
    box[axis],
    box[size],
    refs.filter((r) => Math.abs(center(r) - c) < 0.01).map((r) => [r[axis], r[axis] + r[size]]),
    tolerance,
  );
  if (!match) return;
  const at = (v: number) => (horizontal ? { x: v, y: c } : { x: c, y: v });
  return { target: match.target, gaps: match.gaps.map(([a, b]): GapGuide => [at(a), at(b)]) };
}
