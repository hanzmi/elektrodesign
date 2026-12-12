import type { CatalogItem } from '@ed/catalog';

/**
 * Značky prvků podle české výkresové praxe (převzato z legendy výkresu silnoproudu, viz
 * docs/plan/M2.md §8) jako čistá geometrie – kreslí je obrazovka i export výkresu (M8b).
 * Lokální rámec líce: +x od stěny do místnosti, (0,0) na líci, y podél stěny (osa y dolů).
 * Rozměry v jednotce U = výška jednoduché zásuvky / 2 (legenda: 3,28 pt); velikost značky
 * `size` v mm odpovídá 2,6 U.
 */
export type SymbolId =
  | 'socket'
  | 'socket2'
  | 'socketIp44'
  | 'socket400'
  | 'switch1'
  | 'switch5'
  | 'switch6'
  | 'switch7'
  | 'switch6Ip44'
  | 'button'
  | 'pir'
  | 'lightOutlet3'
  | 'lightOutlet5'
  | 'cableOutlet'
  | 'motor'
  | 'board'
  | 'met'
  | 'bonding';

export const SYMBOL_IDS: readonly SymbolId[] = [
  'socket',
  'socket2',
  'socketIp44',
  'socket400',
  'switch1',
  'switch5',
  'switch6',
  'switch7',
  'switch6Ip44',
  'button',
  'pir',
  'lightOutlet3',
  'lightOutlet5',
  'cableOutlet',
  'motor',
  'board',
  'met',
  'bonding',
];

const KNOWN = new Set<string>(SYMBOL_IDS);

/** Značka kategorie, když položka katalogu vlastní nemá. */
const CATEGORY_SYMBOL: Partial<Record<CatalogItem['category'], SymbolId>> = {
  socket: 'socket',
  socket400: 'socket400',
  switch: 'switch1',
  fixedOutlet: 'cableOutlet',
  luminaire: 'lightOutlet3',
  blind: 'motor',
};

export function symbolOf(item: Pick<CatalogItem, 'symbol' | 'category'> | null): SymbolId | null {
  if (!item) return null;
  if (item.symbol && KNOWN.has(item.symbol)) return item.symbol as SymbolId;
  return CATEGORY_SYMBOL[item.category] ?? null;
}

/** Hloubka značky od líce (v U) – pro volné prvky se značka vycentruje. */
const DEPTH: Record<SymbolId, number> = {
  socket: 2,
  socket2: 2.6,
  socketIp44: 2,
  socket400: 2.1,
  switch1: 2.9,
  switch5: 2.9,
  switch6: 4.5,
  switch7: 4.5,
  switch6Ip44: 4.5,
  button: 2.9,
  pir: 4,
  lightOutlet3: 3.5,
  lightOutlet5: 3.5,
  cableOutlet: 1.3,
  motor: 2.1,
  board: 0,
  met: 1.3,
  bonding: 1.6,
};

/** Značky vestavěné do stěny (rozvaděč pod omítku): kreslí se od líce do stěny, ne do místnosti. */
export function isRecessed(id: SymbolId | null): boolean {
  return id === 'board';
}

/** Hloubka značky od líce v mm (kam až do místnosti sahá) – pro umístění popisku. */
export function symbolDepthMm(id: SymbolId, size: number): number {
  return (DEPTH[id] * size) / 2.6;
}

type V = [number, number];

/** Tvar značky v mm lokálního rámce. `stroke`/`fill` = obrys/výplň barvou značky. */
export type SymbolShape =
  | { kind: 'line'; pts: V[]; closed?: boolean; fill?: boolean }
  | { kind: 'circle'; x: number; y: number; r: number; stroke: boolean; fill: boolean }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; stroke: boolean; fill: boolean }
  /** Nápis se středem v (x, y), výška `size`; kreslí se vždy vodorovně (čitelně). */
  | { kind: 'text'; x: number; y: number; text: string; size: number };

/** Body oblouku (úhly ve stupních, rostoucí; osa y dolů). */
export function arcPoints(
  cx: number,
  cy: number,
  r: number,
  from: number,
  to: number,
  n = 24,
): V[] {
  const pts: V[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

const D: V = [0.894, 0.447]; // rameno spínače do místnosti (legenda: 26,6° od osy)
const DM: V = [0.894, -0.447]; // zrcadlové rameno
const neg = (v: V): V => [-v[0], -v[1]];
/** Háček na konci ramene: kolmo, u zrcadlového ramene na druhou stranu (bodová souměrnost). */
const hookOf = (v: V): V => (v[0] * v[1] >= 0 ? [-v[1], v[0]] : [v[1], -v[0]]);

/** Ramena spínačů podle řazení; `hook` = konec ramene s háčkem. */
const SWITCH_ARMS: Partial<Record<SymbolId, { arms: V[]; hook: boolean }>> = {
  switch1: { arms: [D], hook: true },
  switch5: { arms: [D, DM], hook: true },
  switch6: { arms: [D, neg(D)], hook: true },
  switch7: { arms: [D, DM, neg(D), neg(DM)], hook: true },
  switch6Ip44: { arms: [D, neg(D)], hook: true },
  button: { arms: [D], hook: false },
};

/** Tvary značky v jednotkách U, bez posunu. */
function shapesU(id: SymbolId): SymbolShape[] {
  const stem = (len: number): SymbolShape => ({
    kind: 'line',
    pts: [
      [0, 0],
      [len, 0],
    ],
  });
  const circle = (x: number, y: number, r: number, stroke = true, fill = false): SymbolShape => ({
    kind: 'circle',
    x,
    y,
    r,
    stroke,
    fill,
  });
  const rect = (
    x: number,
    y: number,
    w: number,
    h: number,
    stroke = true,
    fill = false,
  ): SymbolShape => ({
    kind: 'rect',
    x,
    y,
    w,
    h,
    stroke,
    fill,
  });
  switch (id) {
    case 'socket':
      return [stem(1), { kind: 'line', pts: arcPoints(2, 0, 1, 90, 270) }];
    case 'socket2':
      return [
        stem(1),
        { kind: 'line', pts: arcPoints(2.25, 0, 1.25, 73.7, 286.3) },
        { kind: 'line', pts: arcPoints(2.36, 0, 0.71, 70.2, 289.8) },
      ];
    case 'socketIp44':
      return [
        stem(1),
        { kind: 'line', pts: arcPoints(2, 0, 1, 90, 270), closed: true, fill: true },
      ];
    case 'socket400':
      return [
        stem(1.1),
        {
          kind: 'line',
          pts: [
            [1.1, -1],
            [1.1, 1],
          ],
        },
        { kind: 'line', pts: arcPoints(2.1, 0, 1, 90, 270), closed: true },
      ];
    case 'switch1':
    case 'switch5':
    case 'switch6':
    case 'switch7':
    case 'switch6Ip44':
    case 'button': {
      const { arms, hook } = SWITCH_ARMS[id]!;
      const r = 0.7;
      const back = arms.some((a) => a[0] < 0);
      // s rameny i ke stěně je kroužek odsazený a se stěnou ho spojí přívod
      const cx = back ? 2.3 : r;
      const out: SymbolShape[] = [];
      if (back)
        out.push({
          kind: 'line',
          pts: [
            [0, 0],
            [cx - r, 0],
          ],
        });
      out.push(circle(cx, 0, r, true, id === 'switch6Ip44'));
      for (const a of arms) {
        const end: V = [cx + a[0] * 2.49, a[1] * 2.49];
        out.push({ kind: 'line', pts: [[cx + a[0] * r, a[1] * r], end] });
        if (hook) {
          const h = hookOf(a);
          out.push({ kind: 'line', pts: [end, [end[0] + h[0] * 0.45, end[1] + h[1] * 0.45]] });
        }
      }
      return out;
    }
    case 'pir': {
      const c = 2;
      const out: SymbolShape[] = [circle(c, 0, 0.73)];
      for (const deg of [0, 90, 180, 270]) {
        const a = (deg * Math.PI) / 180;
        const ux = Math.cos(a);
        const uy = Math.sin(a);
        const p = (d: number, w: number): V => [c + ux * d - uy * w, uy * d + ux * w];
        out.push({
          kind: 'line',
          pts: [p(1.03, 0), p(1.97, 0.22), p(1.97, -0.22)],
          closed: true,
          fill: true,
        });
      }
      return out;
    }
    case 'lightOutlet3':
    case 'lightOutlet5': {
      const tip = 0.93;
      const end = tip + 2.59;
      const out: SymbolShape[] = [
        stem(0.93),
        {
          kind: 'line',
          pts: [
            [end, -1.11],
            [tip, 0],
            [end, 1.11],
          ],
        },
      ];
      if (id === 'lightOutlet5')
        out.push({
          kind: 'line',
          pts: [
            [tip, 0],
            [end, 0],
          ],
        });
      return out;
    }
    case 'cableOutlet':
      return [stem(0.5), circle(0.9, 0, 0.4, false, true)];
    case 'motor':
      return [stem(0.3), circle(1.2, 0, 0.9), { kind: 'text', x: 1.2, y: 0, text: 'M', size: 1.1 }];
    case 'board':
      // pod omítku: skříň ve stěně, líc skříně v líci stěny
      return [rect(-1.2, -2.1, 1.2, 4.2), rect(-0.85, -1.6, 0.5, 3.2, false, true)];
    case 'met':
      return [rect(0, -1.25, 1.3, 2.5), { kind: 'text', x: 0.65, y: 0, text: 'MET', size: 0.45 }];
    case 'bonding':
      return [
        rect(0, -0.8, 1.6, 1.6),
        {
          kind: 'line',
          pts: [
            [0.25, 0],
            [0.8, 0],
          ],
        },
        ...(
          [
            [0.8, 0.5],
            [1.0, 0.33],
            [1.2, 0.16],
          ] as const
        ).map(([x, w]): SymbolShape => ({
          kind: 'line',
          pts: [
            [x, -w],
            [x, w],
          ],
        })),
      ];
  }
}

/**
 * Geometrie značky v mm lokálního rámce pro velikost `size` (mm). Volně umístěná značka
 * (`centered`) se kreslí na střed; vestavěná (do stěny) je posunutá o kousek do stěny.
 */
export function symbolShapes(id: SymbolId, size: number, centered: boolean): SymbolShape[] {
  const U = size / 2.6;
  const x0 = centered ? (isRecessed(id) ? 0.6 * U : (-DEPTH[id] * U) / 2) : 0;
  const p = ([x, y]: V): V => [x0 + x * U, y * U];
  return shapesU(id).map((s): SymbolShape => {
    switch (s.kind) {
      case 'line':
        return { ...s, pts: s.pts.map(p) };
      case 'circle':
        return { ...s, x: x0 + s.x * U, y: s.y * U, r: s.r * U };
      case 'rect':
        return { ...s, x: x0 + s.x * U, y: s.y * U, w: s.w * U, h: s.h * U };
      case 'text':
        return { ...s, x: x0 + s.x * U, y: s.y * U, size: s.size * U };
    }
  });
}

/** Obalový obdélník tvarů (mm) – pro testy a rozložení legendy. */
export function shapesBounds(shapes: readonly SymbolShape[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const s of shapes) {
    if (s.kind === 'line') for (const [x, y] of s.pts) add(x, y);
    else if (s.kind === 'circle') {
      add(s.x - s.r, s.y - s.r);
      add(s.x + s.r, s.y + s.r);
    } else if (s.kind === 'rect') {
      add(s.x, s.y);
      add(s.x + s.w, s.y + s.h);
    } else add(s.x, s.y);
  }
  return { minX, minY, maxX, maxY };
}
