import type { Id, Point } from '@ed/core';
import { pointInPolygon } from '@ed/geometry';
import { type DeviceView, labelAnchor, symbolCenter } from './DeviceLayer';
import { LABEL_MM, SYMBOL_MM } from './symbol-size';

/** Obdélník v mm podlaží (střed a rozměry), kterému se mají popisky vyhnout. */
export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Odhad šířky textu: průměrný znak bezpatkového písma zabírá asi 0,58 výšky. */
const textWidth = (text: string, fontSize: number) =>
  Math.max(...text.split('\n').map((l) => l.length)) * fontSize * 0.58;

const overlaps = (a: LabelBox, b: LabelBox) =>
  Math.abs(a.x - b.x) * 2 < a.width + b.width && Math.abs(a.y - b.y) * 2 < a.height + b.height;

const overlapArea = (a: LabelBox, b: LabelBox) =>
  overlaps(a, b)
    ? ((a.width + b.width) / 2 - Math.abs(a.x - b.x)) *
      ((a.height + b.height) / 2 - Math.abs(a.y - b.y))
    : 0;

/**
 * Svislé umístění popisků prvku: výška nejblíž značce, označení obvodu za ní směrem od značky.
 * U značky mířící nahoru se řádky skládají nahoru, aby nezakryly značku.
 */
export function labelRows(view: DeviceView, px: (n: number) => number) {
  const at = labelAnchor(view);
  const height = Math.max(px(11), LABEL_MM);
  const circuit = Math.max(px(10), LABEL_MM * 0.9);
  const up = at.y < -view.size * 0.5;
  const heightY = up ? at.y + view.size * 0.2 - height : at.y - view.size * 0.2;
  return {
    x: at.x,
    height: { y: heightY, fontSize: height },
    circuit: { y: up ? heightY - circuit * 1.2 : heightY + height * 1.2, fontSize: circuit },
  };
}

/** Místa obsazená značkami prvků a jejich popisky. */
export function deviceBoxes(
  views: readonly DeviceView[],
  circuitOf: ReadonlyMap<Id, string>,
  px: (n: number) => number,
  showLabels: boolean,
): LabelBox[] {
  return views.flatMap((v) => {
    const c = symbolCenter(v);
    const boxes: LabelBox[] = [{ ...c, width: v.size, height: v.size }];
    if (!showLabels) return boxes;
    const rows = labelRows(v, px);
    const row = (text: string, r: { y: number; fontSize: number }) =>
      boxes.push({
        x: v.pose.x + rows.x,
        y: v.pose.y + r.y + r.fontSize / 2,
        width: textWidth(text, r.fontSize),
        height: r.fontSize,
      });
    if (v.device.mounting === 'wall') row('h 0000', rows.height);
    const circuit = circuitOf.get(v.device.id);
    if (circuit) row(circuit, rows.circuit);
    return boxes;
  });
}

/** Nejméně zakryté místo z nabídnutých; při shodě první (nejblíž původnímu). */
function freest(candidates: Point[], size: { width: number; height: number }, taken: LabelBox[]) {
  let best = candidates[0]!;
  let bestArea = Infinity;
  for (const c of candidates) {
    const box = { ...c, ...size };
    const area = taken.reduce((sum, b) => sum + overlapArea(box, b), 0);
    if (area < bestArea) {
      best = c;
      bestArea = area;
      if (area === 0) break;
    }
  }
  return best;
}

/** Horní střed popisku místnosti: co nejblíž `at`, uvnitř místnosti a mimo prvky. */
export function roomLabelAt(
  at: Point,
  polygon: readonly Point[],
  text: string,
  fontSize: number,
  taken: LabelBox[],
): Point {
  const height = text.split('\n').length * fontSize;
  const width = textWidth(text, fontSize);
  const start = { x: at.x, y: at.y + height / 2 };
  const around = [1, 2, 3].flatMap((k) =>
    [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ].map(([dx, dy]) => ({
      x: start.x + dx! * k * Math.max(width * 0.5, SYMBOL_MM),
      y: start.y + dy! * k * Math.max(height * 0.7, SYMBOL_MM * 0.8),
    })),
  );
  const inside = (p: Point) =>
    [-1, 1].every((sx) =>
      [-1, 1].every((sy) =>
        pointInPolygon({ x: p.x + (sx * width) / 2, y: p.y + (sy * height) / 2 }, polygon),
      ),
    );
  const best = freest([start, ...around.filter(inside)], { width, height }, taken);
  return { x: best.x, y: best.y - height / 2 };
}

/** Místo hodnoty kóty na úseku a–b: uprostřed, při zakrytí posunuté podél kóty. */
export function dimensionTextAt(
  a: Point,
  b: Point,
  text: string,
  fontSize: number,
  taken: LabelBox[],
): Point {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const width = textWidth(text, fontSize);
  const ux = length ? Math.abs(b.x - a.x) / length : 1;
  const uy = length ? Math.abs(b.y - a.y) / length : 0;
  // rovnoběžně s osou se obdélník textu otočí s kótou
  const size = { width: width * ux + fontSize * uy, height: width * uy + fontSize * ux };
  const room = length > 0 ? 0.5 - width / 2 / length : 0;
  const shifts = [0.1, 0.2, 0.3, 0.4].filter((s) => s <= room);
  const points = [0, ...shifts.flatMap((s) => [s, -s])].map((s) => ({
    x: a.x + (b.x - a.x) * (0.5 + s),
    y: a.y + (b.y - a.y) * (0.5 + s),
  }));
  return freest(points, size, taken);
}
