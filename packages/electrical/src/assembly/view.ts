import type { Point } from '@ed/core';
import type { DrawingItem } from '../panel/drawing';
import { createCanvas } from './canvas';
import type { AssemblyDrawing, AssemblyPart } from './sheets';

/** Místo kolem výkresu na kóty a popisky, mm papíru. */
const EDGE = 34;
export interface AssemblyView {
  items: DrawingItem[];
  /** Kolik popisků se v tomto přiblížení nevešlo. */
  hidden: number;
  scale: number;
  /** Bod modelu (mm) v mm papíru. */
  toPaper: (p: Point) => Point;
}
/** Výkres části vcelku pro obrazovku, bez rámečku a dělení na listy. */
export function assemblyView(d: AssemblyDrawing, scale: number): AssemblyView {
  const { x0, y0, x1, y1 } = d.extent;
  const area = { x0: 0, y0: 0, x1: (x1 - x0) / scale + 2 * EDGE, y1: (y1 - y0) / scale + 2 * EDGE };
  const c = createCanvas(area, scale, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
  d.draw(c);
  return {
    items: c.items(),
    hidden: new Set(c.missed()).size + c.skipped(),
    scale,
    toPaper: (p) => ({ x: EDGE + (p.x - x0) / scale, y: EDGE + (p.y - y0) / scale }),
  };
}

/** Otisk toho, co část říká: rozměry, čísla i tabulky. Změní se jen změnou téhle části. */
export function assemblyStamp(part: AssemblyPart): string {
  const { drawing, tables, notes, open } = part;
  const text = JSON.stringify([
    drawing && assemblyView(drawing, drawing.maxScale).items,
    tables.map((x) => x.rows),
    ...[notes, open],
  ]);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
