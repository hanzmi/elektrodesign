import type { Id, Point } from '@ed/core';
import { labelOrientation, labelRowShift, symbolDepthMm, symbolOf } from '@ed/electrical';
import { alongOf, pointInPolygon } from '@ed/geometry';
import { type DeviceView, symbolCenter } from './DeviceLayer';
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

/** Popisek v souřadnicích prvku: bod na ose řádku, natočení a který konec textu v něm leží. */
export interface LabelPlace {
  x: number;
  y: number;
  angle: 0 | -90;
  anchor: 'start' | 'middle' | 'end';
  fontSize: number;
}

/** Znaky popisků jsou zúžené jako technické písmo ve výkresu. */
export const LABEL_NARROW = 0.8;

/** Popisek od bodu `from` směrem `dir`; další řádky (`row`) jsou pod ním ve směru čtení. */
export function placeLabel(from: Point, dir: Point, fontSize: number, row = 0): LabelPlace {
  const { angle, anchor } = labelOrientation(dir);
  const shift = labelRowShift(angle, row * fontSize * 1.15);
  return { x: from.x + shift.x, y: from.y + shift.y, angle, anchor, fontSize };
}

/**
 * Místo popisku prvku: v ose značky směrem do místnosti, u svislého rámečku vedle (tam pokračují
 * značky), u volného prvku vodorovně pod značkou.
 */
export function labelPlace(view: DeviceView, px: (n: number) => number, row = 0): LabelPlace {
  const { pose, size: S } = view;
  const fontSize = Math.max(px(11), LABEL_MM);
  const gap = Math.max(px(3), S * 0.12);
  const sym = symbolOf(view.item);
  const depth = sym ? symbolDepthMm(sym, S) : S;
  if (pose.wallId === null)
    return {
      x: 0,
      y: depth / 2 + gap + fontSize * (0.5 + row * 1.15),
      angle: 0,
      anchor: 'middle',
      fontSize,
    };
  const rad = (pose.rotationDeg * Math.PI) / 180;
  const facing = { x: Math.cos(rad), y: Math.sin(rad) };
  if (view.frame?.assembly.orientation === 'vertical') {
    const side = alongOf(pose.rotationDeg);
    // za obrysem rámečku
    const k = S * 0.7 + gap;
    const from = { x: facing.x * S * 0.5 + side.x * k, y: facing.y * S * 0.5 + side.y * k };
    return placeLabel(from, side, fontSize, row);
  }
  // rámeček má kolem značek obrys, popisek začíná až za ním
  const k = (view.frame ? S * 1.3 : depth) + gap;
  return placeLabel({ x: facing.x * k, y: facing.y * k }, facing, fontSize, row);
}

/** Obdélník, který popisek v půdorysu zabere, relativně k prvku. */
export function labelBox(text: string, p: LabelPlace): LabelBox {
  const w = textWidth(text, p.fontSize) * LABEL_NARROW;
  const k = p.anchor === 'middle' ? 0 : p.anchor === 'start' ? w / 2 : -w / 2;
  return p.angle === 0
    ? { x: p.x + k, y: p.y, width: w, height: p.fontSize }
    : { x: p.x, y: p.y - k, width: p.fontSize, height: w };
}

/** Místa obsazená značkami prvků a jejich popisky. */
export function deviceBoxes(
  views: readonly DeviceView[],
  circuitOf: ReadonlyMap<Id, string>,
  px: (n: number) => number,
  show: { circuits: boolean; heights: boolean },
): LabelBox[] {
  return views.flatMap((v) => {
    const c = symbolCenter(v);
    const boxes: LabelBox[] = [{ ...c, width: v.size, height: v.size }];
    const add = (text: string, row: number) => {
      const b = labelBox(text, labelPlace(v, px, row));
      boxes.push({ ...b, x: v.pose.x + b.x, y: v.pose.y + b.y });
    };
    const circuit = show.circuits ? circuitOf.get(v.device.id) : undefined;
    if (circuit) add(circuit, 0);
    if (show.heights && v.device.mounting === 'wall') add('h 0000', circuit ? 1 : 0);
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
