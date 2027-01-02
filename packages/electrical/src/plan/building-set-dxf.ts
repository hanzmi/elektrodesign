import type { DrawingItem, DrawingStroke } from '../panel/drawing';
import type { SetSheet, SetView } from './building-set';
import { DASHED_STROKES, FLOOR_DXF_LAYERS, type FloorDxfEntity } from './floor-drawing';

/** Tvar shodný s `DxfLayoutDocument` v `@ed/io`; electrical na io nezávisí. */
type Entity =
  | (FloorDxfEntity & { color?: number; weight?: number })
  | { kind: 'insert'; layer: string; block: string; x: number; y: number; sx: number; sy: number };

const r3 = (v: number) => Math.round(v * 1000) / 1000;
/** Mezera mezi pohledy v modelovém prostoru, mm. */
const GAP = 10_000;
/** Světlé výplně nejdou barvou hladiny, v CADu by se slily se zdí. */
const SHADES: Partial<Record<DrawingStroke, number>> = { shade: 254, shadeDark: 253 };

/**
 * Sada výkresů jako jeden DXF: každý pohled jednou v modelu 1:1 v mm, pod sebou po listech,
 * a listy jako rozvržení s výřezy. Model začíná prvním půdorysem ve skutečných souřadnicích.
 */
export function buildingSetDxf(
  sheets: readonly SetSheet[],
  weights: Readonly<Record<DrawingStroke, { width: number }>>,
  mono = false,
) {
  const model: Entity[] = [];
  let bottom: number | null = null;
  const layouts = sheets.map((s) => {
    let left: number | null = null;
    let low = Infinity;
    const top = bottom;
    const inViews = new Set<DrawingItem>();
    const viewports = s.views.map((v) => {
      const k = v.toModel.scale;
      const w = v.box.w * k;
      const h = v.box.h * k;
      // střed výřezu v modelu (y nahoru) a jeho posun na volné místo
      const cx = v.toModel.cx + (v.box.x + v.box.w / 2 - v.toModel.ox) * k;
      const cy = -(v.toModel.cy + (v.box.y + v.box.h / 2 - v.toModel.oy) * k);
      const dx: number = left === null ? 0 : left - (cx - w / 2);
      const dy: number = top === null ? 0 : top - (cy + h / 2);
      left = cx + dx + w / 2 + GAP;
      low = Math.min(low, cy + dy - h / 2);
      for (const i of v.items) {
        inViews.add(i);
        const e = entity(i, toModel(v, dx, dy), k, weights);
        if (e) model.push(e);
      }
      return {
        ...{ x: v.box.x + v.box.w / 2, y: s.height - v.box.y - v.box.h / 2, w: v.box.w },
        ...{ h: v.box.h, cx: r3(cx + dx), cy: r3(cy + dy), scale: k },
      };
    });
    if (Number.isFinite(low)) bottom = low - GAP;
    return {
      ...{ name: `${s.number} ${s.title}`, width: s.width, height: s.height, viewports },
      entities: s.items.flatMap((i) =>
        inViews.has(i) ? [] : (entity(i, ([x, y]) => [r3(x), r3(s.height - y)], 1, weights) ?? []),
      ),
    };
  });
  const used = new Set([...model, ...layouts.flatMap((l) => l.entities)].map((e) => e.layer));
  const circle = Array.from({ length: 24 }, (_, i): [number, number] => {
    const a = (i * Math.PI) / 12;
    return [Math.cos(a), Math.sin(a)];
  });
  return {
    layers: Object.values(FLOOR_DXF_LAYERS)
      .filter((l) => used.has(l.name))
      .map((l) => (mono ? { ...l, color: 7 } : l)),
    dash: [2, -1],
    blocks: {
      [MARK_BLOCK]: [{ kind: 'line', layer: '0', pts: circle, closed: true }] as Entity[],
    },
    ...{ model, layouts },
  };
}
export const MARK_BLOCK = 'ZNACKA_OTVORU';
type Map2 = (q: [number, number]) => [number, number];
const toModel =
  ({ toModel: m }: SetView, dx: number, dy: number): Map2 =>
  ([x, y]) => [r3(m.cx + (x - m.ox) * m.scale + dx), r3(-(m.cy + (y - m.oy) * m.scale) + dy)];

function entity(
  i: DrawingItem,
  at: Map2,
  k: number,
  weights: Readonly<Record<DrawingStroke, { width: number }>>,
): Entity | null {
  const layer = FLOOR_DXF_LAYERS[i.layer ?? 'sheet'].name;
  if (i.kind === 'text') {
    const [x, y] = at([i.x, i.y]);
    return {
      ...{ kind: 'text', layer, x, y, text: i.text, size: r3(i.size * k) },
      ...{ angle: -i.angle, anchor: i.anchor },
    };
  }
  // bílý podklad značek patří jen na papír a obrazovku
  if (i.stroke === 'mask') return null;
  const color = SHADES[i.stroke];
  const style = {
    ...(i.fill && { fill: true }),
    ...(DASHED_STROKES.has(i.stroke) && { dashed: true }),
    ...(color !== undefined && { color }),
    weight: Math.round(weights[i.stroke].width * 100),
  };
  if (i.kind === 'circle') {
    const [x, y] = at([i.x, i.y]);
    return { kind: 'circle', layer, x, y, r: r3(i.r * k), ...style };
  }
  if (i.kind === 'rect') {
    const pts = (
      [
        [i.x, i.y],
        [i.x + i.w, i.y],
        [i.x + i.w, i.y + i.h],
        [i.x, i.y + i.h],
      ] as [number, number][]
    ).map(at);
    return { kind: 'line', layer, pts, closed: true, ...style };
  }
  if (i.mark) {
    const [x, y] = at([i.mark.x, i.mark.y]);
    const size = { sx: r3(i.mark.rx * k), sy: r3(i.mark.ry * k) };
    return { kind: 'insert', layer, block: MARK_BLOCK, x, y, ...size };
  }
  return { kind: 'line', layer, pts: i.pts.map(at), ...(i.closed && { closed: true }), ...style };
}
