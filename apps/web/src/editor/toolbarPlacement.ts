import type { Point } from '@ed/core';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
const GAP = 6;
const EDGE = 5;

/**
 * Poloha plovoucí lišty (px) u prvku `target`: nad ním, u horního okraje pod ním (`clearance` =
 * výška značky s popisky). Když by zakryla kótu, uhne vedle ní, případně na druhou stranu prvku.
 */
export function placeToolbar(
  target: Box,
  size: { w: number; h: number },
  canvas: { width: number; height: number },
  clearance: number,
  avoid: readonly Box[],
): Point {
  const { w, h } = size;
  const above = target.top - 96;
  const below = target.bottom + clearance + 6;
  const clamp = (x: number, y: number): Point => ({
    x: Math.max(EDGE, Math.min(x, canvas.width - w - EDGE)),
    y: Math.max(EDGE, Math.min(y, canvas.height - h - EDGE)),
  });
  const covers = (p: Point) =>
    avoid.filter((r) => p.x < r.right && p.x + w > r.left && p.y < r.bottom && p.y + h > r.top);
  const center = (target.left + target.right - w) / 2;
  const rows = target.top > 100 ? [above, below] : [below, above];
  const first = clamp(center, rows[0]!);
  for (const y of rows) {
    const p = clamp(center, y);
    // lišta posunutá okrajem plátna přes prvek se nepočítá
    if (Math.abs(p.y - y) > 0.5 && y !== rows[0]) continue;
    const hit = covers(p);
    if (!hit.length) return p;
    const beside = [
      Math.min(...hit.map((r) => r.left)) - w - GAP,
      Math.max(...hit.map((r) => r.right)) + GAP,
    ];
    for (const x of beside) {
      const q = clamp(x, y);
      if (!covers(q).length) return q;
    }
  }
  return first;
}
