import type { CatalogCategory } from '@ed/catalog';
import type { SymbolShape } from '@ed/geometry';

/**
 * 2D značky slaboproudu podle IEC 60617DB (rozhodnutí S1 Q63; podklad: výběr značek IEC 60617DB
 * zveřejněný ČAS). Stejný lokální rámec a jednotka U jako značky elektro (`size` mm = 2,6 U):
 *
 * - S00465 „Zásuvka pro sdělovací zařízení“ (přívod a příčka se dvěma nožkami) s kvalifikátorem
 *   podle A00109: TD přenos dat, TV televize, CC kamerový systém; AP a ACS (přístupový systém) nejsou v IEC (místní zvyklost).
 * - S01870 „Detektor (hlásič)“ – obdélník s pruhem; S01872 detektor pohybu infračervený (`))`, IR).
 * - S00972 „Siréna“ – trojúhelník na příčce se dvěma přívody.
 * - Datový rozvaděč: skříň na líci s kódem DR (IEC nemá; místní zvyklost, vysvětlí legenda).
 */
export type LvSymbolId =
  | 'dataOutlet'
  | 'dataOutlet2'
  | 'tvOutlet'
  | 'wifiAp'
  | 'camera'
  | 'ezsPir'
  | 'ezsDual'
  | 'ezsGlass'
  | 'ezsSmoke'
  | 'ezsCo'
  | 'ezsFlood'
  | 'ezsContact'
  | 'ezsKeypad'
  | 'ezsSiren'
  | 'alarmPanel'
  | 'alarmExpander'
  | 'rack'
  | 'access';

export const LV_SYMBOL_IDS: readonly LvSymbolId[] = [
  'dataOutlet',
  'dataOutlet2',
  'tvOutlet',
  'wifiAp',
  'camera',
  'ezsPir',
  'ezsDual',
  'ezsGlass',
  'ezsSmoke',
  'ezsCo',
  'ezsFlood',
  'ezsContact',
  'ezsKeypad',
  'ezsSiren',
  'alarmPanel',
  'alarmExpander',
  'rack',
  'access',
];

const KNOWN = new Set<string>(LV_SYMBOL_IDS);
export const isLvSymbol = (id: string | null | undefined): id is LvSymbolId =>
  !!id && KNOWN.has(id);

/** Značka kategorie slaboproudu, když ji položka katalogu neurčí sama. */
export const LV_CATEGORY_SYMBOL: Partial<Record<CatalogCategory, LvSymbolId>> = {
  dataOutlet: 'dataOutlet',
  tvOutlet: 'tvOutlet',
  wifiAp: 'wifiAp',
  camera: 'camera',
  ezsDetector: 'ezsPir',
  ezsContact: 'ezsContact',
  ezsKeypad: 'ezsKeypad',
  ezsSiren: 'ezsSiren',
  alarmPanel: 'alarmPanel',
  rack: 'rack',
  access: 'access',
};

/** Kvalifikátor sdělovací zásuvky (A00109) podle značky. */
const OUTLET_CODE: Partial<Record<LvSymbolId, string>> = {
  dataOutlet: 'TD',
  dataOutlet2: '2TD',
  tvOutlet: 'TV',
  wifiAp: 'AP',
  camera: 'CC',
  access: 'ACS',
};

/** Kód v obdélníku detektoru S01870; mimo IR jsou kódy místní zvyklost, vysvětlí je legenda. */
const DETECTOR_CODE: Partial<Record<LvSymbolId, string>> = {
  ezsContact: 'MK',
  ezsKeypad: 'KL',
  ezsDual: 'DT',
  ezsGlass: 'SK',
  ezsSmoke: 'KO',
  ezsCo: 'CO',
  ezsFlood: 'VO',
};

/** Skříň na líci s kódem (IEC ji nemá; místní zvyklost, vysvětlí legenda). */
const CABINET_CODE: Partial<Record<LvSymbolId, string>> = {
  rack: 'DR',
  alarmPanel: 'EZS',
  alarmExpander: 'EX',
};

/** Šířka nápisu v U (odhad: 0,6 výšky na znak). */
const textW = (t: string, size: number) => t.length * size * 0.6;
const CODE_SIZE = 0.9;
const OUTLET_LEGS = 2;
const DETECTOR = 2.7;

/** Hloubka značky od líce v U včetně kvalifikátoru. */
export function lvDepthU(id: LvSymbolId): number {
  const code = OUTLET_CODE[id];
  if (code) return OUTLET_LEGS + 0.2 + textW(code, CODE_SIZE);
  if (id === 'ezsSiren') return 2.2;
  if (CABINET_CODE[id]) return 1.6;
  return DETECTOR;
}

type V = [number, number];
const line = (...pts: V[]): SymbolShape => ({ kind: 'line', pts });
const text = (x: number, y: number, t: string, size: number): SymbolShape => ({
  kind: 'text',
  x,
  y,
  text: t,
  size,
});

/** Tvary v U bez posunu. */
function shapesU(id: LvSymbolId): SymbolShape[] {
  const code = OUTLET_CODE[id];
  if (code) {
    // S00465: přívod od stěny, příčka, dvě nožky do místnosti; kvalifikátor za značkou
    return [
      line([0, 0], [1.2, 0]),
      line([OUTLET_LEGS, -1], [1.2, -1], [1.2, 1], [OUTLET_LEGS, 1]),
      text(OUTLET_LEGS + 0.2 + textW(code, CODE_SIZE) / 2, 0, code, CODE_SIZE),
    ];
  }
  if (id === 'ezsSiren') {
    // S00972: dva přívody, příčka a trojúhelník
    return [
      line([0, -0.5], [0.8, -0.5]),
      line([0, 0.5], [0.8, 0.5]),
      {
        kind: 'line',
        pts: [
          [0.8, -1.2],
          [2.2, 0],
          [0.8, 1.2],
        ],
        closed: true,
      },
    ];
  }
  const cabinet = CABINET_CODE[id];
  if (cabinet) {
    return [
      { kind: 'rect', x: 0, y: -2.1, w: 1.6, h: 4.2, stroke: true, fill: false },
      text(0.8, 0, cabinet, 0.6),
    ];
  }
  // S01870 / S01872: obdélník detektoru, pruh u stěny
  const band = 0.9;
  const out: SymbolShape[] = [
    line([0, 0], [0.3, 0]),
    { kind: 'rect', x: 0.3, y: -1.2, w: DETECTOR - 0.3, h: 2.4, stroke: true, fill: false },
    line([band, -1.2], [band, 1.2]),
  ];
  const mid = (band + DETECTOR) / 2;
  if (id === 'ezsPir') out.push(text(mid, 0, '))', 1), text((0.3 + band) / 2, 0, 'IR', 0.45));
  else out.push(text(mid, 0, DETECTOR_CODE[id]!, 0.8));
  return out;
}

/** Geometrie značky v mm pro velikost `size`; `centered` = volně umístěná značka na střed. */
export function lvSymbolShapes(id: LvSymbolId, size: number, centered: boolean): SymbolShape[] {
  const U = size / 2.6;
  const x0 = centered ? (-lvDepthU(id) * U) / 2 : 0;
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
