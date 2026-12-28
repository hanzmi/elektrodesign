import type { CatalogItem } from '@ed/catalog';
import { type SymbolShape, arcPoints } from '@ed/geometry';
import {
  LV_CATEGORY_SYMBOL,
  LV_SYMBOL_IDS,
  type LvSymbolId,
  isLvSymbol,
  lvDepthU,
  lvSymbolShapes,
} from '@ed/lowvoltage';

export { type SymbolShape, arcPoints, shapesBounds } from '@ed/geometry';

/**
 * Značky prvků podle české výkresové praxe (převzato z legendy výkresu silnoproudu, viz
 * docs/plan/M2.md §8) jako čistá geometrie – kreslí je obrazovka i export výkresu (M8b).
 * Lokální rámec líce: +x od stěny do místnosti, (0,0) na líci, y podél stěny (osa y dolů).
 * Rozměry v jednotce U = výška jednoduché zásuvky / 2 (legenda: 3,28 pt); velikost značky
 * `size` v mm odpovídá 2,6 U.
 */
/**
 * Značky „rámeček se zkratkou“: prvky, pro které legenda výkresu vlastní značku nemá. Prvek KNX
 * má u stěny plný pruh (sběrnice). Zkratky vysvětluje legenda výkresu (místní zvyklost, ne IEC).
 */
const TAGS = {
  socketBox: { text: 'ZS', knx: false },
  switchPir: { text: 'PIR', knx: false },
  switchTimer: { text: 'ČS', knx: false },
  switchCard: { text: 'KS', knx: false },
  thermostat: { text: 'T', knx: false },
  detectorSmoke: { text: 'KH', knx: false },
  detectorCo: { text: 'CO', knx: false },
  emergencyStop: { text: 'STOP', knx: false },
  windowContact: { text: 'OK', knx: false },
  ledStrip: { text: 'LED', knx: false },
  ledCct: { text: 'CCT', knx: false },
  ledRgb: { text: 'RGB', knx: false },
  ledRgbw: { text: 'RGBW', knx: false },
  ledRgbcct: { text: 'RGB+C', knx: false },
  ledPixel: { text: 'PIX', knx: false },
  ledSupply: { text: 'ZDR', knx: false },
  ledController: { text: 'OVL', knx: false },
  boardSurface: { text: 'R', knx: false },
  boardMeter: { text: 'RE', knx: false },
  meterPillar: { text: 'EP', knx: false },
  knxThermostat: { text: 'RT', knx: true },
  knxDisplay: { text: 'DP', knx: true },
  knxKeypad: { text: 'KL', knx: true },
  knxMotion: { text: 'PIR', knx: true },
  knxPresence: { text: 'PŘ', knx: true },
  knxTemperature: { text: 'T', knx: true },
  knxHumidity: { text: 'RH', knx: true },
  knxCo2: { text: 'CO2', knx: true },
  knxLux: { text: 'lx', knx: true },
  knxWeather: { text: 'MS', knx: true },
  knxRain: { text: 'D', knx: true },
  knxWind: { text: 'V', knx: true },
  knxLeak: { text: 'H2O', knx: true },
  knxSmoke: { text: 'KH', knx: true },
  knxInput: { text: 'BI', knx: true },
  knxSwitchActuator: { text: 'AS', knx: true },
  knxBlindActuator: { text: 'AŽ', knx: true },
  knxDimActuator: { text: 'AD', knx: true },
  knxLed: { text: 'LED', knx: true },
  knxValve: { text: 'HL', knx: true },
  knxIr: { text: 'IR', knx: true },
  knxRf: { text: 'RF', knx: true },
  knxButton1: { text: 'TL1', knx: true },
  knxButton2: { text: 'TL2', knx: true },
  knxButton3: { text: 'TL3', knx: true },
  knxButton4: { text: 'TL4', knx: true },
  knxButton6: { text: 'TL6', knx: true },
  knxButton8: { text: 'TL8', knx: true },
} as const satisfies Record<string, { text: string; knx: boolean }>;
type TagSymbolId = keyof typeof TAGS;
const isTag = (id: string): id is TagSymbolId => Object.hasOwn(TAGS, id);
const TAG_SIZE = 0.95;
const KNX_BAR = 0.5;
/** Strana čtvercového rámečku – text je vždy vodorovně, musí se vejít při každém natočení. */
const tagSide = (id: TagSymbolId) => Math.max(2, TAGS[id].text.length * TAG_SIZE * 0.6 + 0.7);
const tagDepth = (id: TagSymbolId) => tagSide(id) + (TAGS[id].knx ? KNX_BAR : 0);

/** Značky elektro. */
export type ElectricalSymbolId =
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
  | 'bonding'
  | 'socket2Ip44'
  | 'socketUsb'
  | 'socketSwitched'
  | 'socketSpd'
  | 'socketFloor'
  | 'switch2'
  | 'switch3'
  | 'switch66'
  | 'switch1Ip44'
  | 'switch5Ip44'
  | 'dimmer'
  | 'switchBlind'
  | 'lamp'
  | 'lampSpot'
  | 'lampOutdoor'
  | 'lampEmergency'
  | 'fan'
  | 'bell'
  | 'bellButton'
  | 'junction'
  | TagSymbolId;

/** Značka prvku: elektro nebo slaboproud (`@ed/lowvoltage`, v2 S1). */
export type SymbolId = ElectricalSymbolId | LvSymbolId;

/** Značky elektro (slaboproud: `LV_SYMBOL_IDS`). */
export const SYMBOL_IDS: readonly ElectricalSymbolId[] = [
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
  'socket2Ip44',
  'socketUsb',
  'socketSwitched',
  'socketSpd',
  'socketFloor',
  'switch2',
  'switch3',
  'switch66',
  'switch1Ip44',
  'switch5Ip44',
  'dimmer',
  'switchBlind',
  'lamp',
  'lampSpot',
  'lampOutdoor',
  'lampEmergency',
  'fan',
  'bell',
  'bellButton',
  'junction',
  ...(Object.keys(TAGS) as TagSymbolId[]),
];

const KNOWN = new Set<string>([...SYMBOL_IDS, ...LV_SYMBOL_IDS]);

/** Značka kategorie, když položka katalogu vlastní nemá. */
const CATEGORY_SYMBOL: Partial<Record<CatalogItem['category'], SymbolId>> = {
  socket: 'socket',
  socket400: 'socket400',
  switch: 'switch1',
  fixedOutlet: 'cableOutlet',
  luminaire: 'lightOutlet3',
  blind: 'motor',
  windowContact: 'windowContact',
  knxPushbutton: 'knxButton1',
  knxSensor: 'knxMotion',
  knxModule: 'knxInput',
  panel: 'board',
  other: 'junction',
};

export function symbolOf(item: Pick<CatalogItem, 'symbol' | 'category'> | null): SymbolId | null {
  if (!item) return null;
  if (item.symbol && KNOWN.has(item.symbol)) return item.symbol as SymbolId;
  return CATEGORY_SYMBOL[item.category] ?? LV_CATEGORY_SYMBOL[item.category] ?? null;
}

/** Hloubka značky od líce (v U) – pro volné prvky se značka vycentruje. */
const DEPTH: Record<Exclude<ElectricalSymbolId, TagSymbolId>, number> = {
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
  socket2Ip44: 2.6,
  socketUsb: 3.2,
  socketSwitched: 3,
  socketSpd: 3.2,
  socketFloor: 3,
  switch2: 2.9,
  switch3: 2.9,
  switch66: 4.5,
  switch1Ip44: 2.9,
  switch5Ip44: 2.9,
  dimmer: 2.9,
  switchBlind: 3.2,
  lamp: 2.2,
  lampSpot: 1.9,
  lampOutdoor: 2.2,
  lampEmergency: 2.2,
  fan: 2.5,
  bell: 2,
  bellButton: 2,
  junction: 1.8,
};

const depthU = (id: ElectricalSymbolId) => (isTag(id) ? tagDepth(id) : DEPTH[id]);

/** Značky vestavěné do stěny (rozvaděč pod omítku): kreslí se od líce do stěny, ne do místnosti. */
export function isRecessed(id: SymbolId | null): boolean {
  return id === 'board';
}

/** Hloubka značky od líce v mm (kam až do místnosti sahá) – pro umístění popisku. */
export function symbolDepthMm(id: SymbolId, size: number): number {
  return ((isLvSymbol(id) ? lvDepthU(id) : depthU(id)) * size) / 2.6;
}

type V = [number, number];

const D: V = [0.894, 0.447]; // rameno spínače do místnosti (legenda: 26,6° od osy)
const DM: V = [0.894, -0.447]; // zrcadlové rameno
const neg = (v: V): V => [-v[0], -v[1]];
/** Háček na konci ramene: kolmo, u zrcadlového ramene na druhou stranu (bodová souměrnost). */
const hookOf = (v: V): V => (v[0] * v[1] >= 0 ? [-v[1], v[0]] : [v[1], -v[0]]);

/** Ramena spínačů podle řazení; `hook` = konec ramene s háčkem. */
/** `hooks` = počet pólů (řazení 2 a 3) nebo dvojice (6+6), `filled` = krytí IP44. */
const SWITCH_ARMS: Partial<
  Record<ElectricalSymbolId, { arms: V[]; hook: boolean; hooks?: number; filled?: boolean }>
> = {
  switch1: { arms: [D], hook: true },
  switch5: { arms: [D, DM], hook: true },
  switch6: { arms: [D, neg(D)], hook: true },
  switch7: { arms: [D, DM, neg(D), neg(DM)], hook: true },
  switch6Ip44: { arms: [D, neg(D)], hook: true, filled: true },
  switch1Ip44: { arms: [D], hook: true, filled: true },
  switch5Ip44: { arms: [D, DM], hook: true, filled: true },
  switch2: { arms: [D], hook: true, hooks: 2 },
  switch3: { arms: [D], hook: true, hooks: 3 },
  switch66: { arms: [D, neg(D)], hook: true, hooks: 2 },
  dimmer: { arms: [D], hook: false },
  button: { arms: [D], hook: false },
};

/** Poloměr kroužku a délka ramene spínače; střed kroužku (s rameny i ke stěně je odsazený). */
const SWITCH_R = 0.7;
const SWITCH_ARM = 2.49;
const switchCx = (arms: V[]) => (arms.some((a) => a[0] < 0) ? 2.3 : SWITCH_R);

/** Konce ramen spínače v mm lokálního rámce (svorky řazení 5, 6 a 7), jinak prázdné. */
export function switchArmEnds(id: SymbolId | null, size: number, centered: boolean): V[] {
  const sw = id && !isLvSymbol(id) ? SWITCH_ARMS[id] : undefined;
  if (!sw) return [];
  const U = size / 2.6;
  const x0 = centered ? (-depthU(id as ElectricalSymbolId) * U) / 2 : 0;
  const cx = switchCx(sw.arms);
  return sw.arms.map(([x, y]): V => [x0 + (cx + x * SWITCH_ARM) * U, y * SWITCH_ARM * U]);
}

function tagShapes(id: TagSymbolId): SymbolShape[] {
  const { text, knx } = TAGS[id];
  const side = tagSide(id);
  const bar = knx ? KNX_BAR : 0;
  const box = { x: 0, y: -side / 2, h: side };
  const out: SymbolShape[] = [
    { kind: 'rect', ...box, w: bar + side, stroke: true, fill: false },
    { kind: 'text', x: bar + side / 2, y: 0, text, size: TAG_SIZE },
  ];
  if (knx) out.push({ kind: 'rect', ...box, w: bar, stroke: false, fill: true });
  return out;
}

/** Tvary značky v jednotkách U, bez posunu. */
function shapesU(id: ElectricalSymbolId): SymbolShape[] {
  if (isTag(id)) return tagShapes(id);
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
  const path = (pts: V[], closed = false, fill = false): SymbolShape => ({
    kind: 'line',
    pts,
    closed,
    fill,
  });
  /** Křížek svítidla. */
  const cross = (cx: number, r: number): SymbolShape[] => [
    path([
      [cx - r, -r],
      [cx + r, r],
    ]),
    path([
      [cx - r, r],
      [cx + r, -r],
    ]),
  ];
  const text = (x: number, t: string, size: number): SymbolShape => ({
    kind: 'text',
    x,
    y: 0,
    text: t,
    size,
  });
  switch (id) {
    case 'socket2Ip44':
      return [
        stem(1),
        path(arcPoints(2.25, 0, 1.25, 73.7, 286.3)),
        path(arcPoints(2.36, 0, 0.71, 70.2, 289.8), true, true),
      ];
    case 'socketUsb':
      return [...shapesU('socket'), text(2.6, 'USB', 0.65)];
    case 'socketSwitched':
      return [...shapesU('socket'), text(2.6, 'S', 0.9)];
    case 'socketSpd':
      return [...shapesU('socket'), text(2.6, 'SPD', 0.65)];
    case 'socketFloor':
      return [
        rect(0, -1.5, 3, 3),
        circle(1.5, 0, 1),
        circle(1.5, -0.4, 0.17, false, true),
        circle(1.5, 0.4, 0.17, false, true),
      ];
    case 'switchBlind':
      return [
        ...shapesU('button'),
        path(
          [
            [2.3, -0.8],
            [3.2, -1.25],
            [2.3, -1.7],
          ],
          true,
        ),
        path(
          [
            [2, -0.8],
            [1.1, -1.25],
            [2, -1.7],
          ],
          true,
        ),
      ];
    case 'lamp':
      return [circle(1.1, 0, 1.1), ...cross(1.1, 0.778)];
    case 'lampSpot':
      return [circle(0.95, 0, 0.95), circle(0.95, 0, 0.3, false, true)];
    case 'lampOutdoor':
      return [circle(1.1, 0, 1.1), circle(1.1, 0, 0.5, false, true)];
    case 'lampEmergency':
      return [rect(0, -1.1, 2.2, 2.2), ...cross(1.1, 1.1), circle(1.1, 0, 0.4, false, true)];
    case 'fan':
      return [
        stem(0.3),
        circle(1.4, 0, 1.1),
        path(
          [
            [1.4, 0],
            [0.85, -0.75],
            [1.95, -0.75],
          ],
          true,
        ),
        path(
          [
            [1.4, 0],
            [0.85, 0.75],
            [1.95, 0.75],
          ],
          true,
        ),
      ];
    case 'bell':
      return [stem(0.8), path(arcPoints(0.8, 0, 1.2, -90, 90), true)];
    case 'bellButton':
      return [circle(1, 0, 1), circle(1, 0, 0.4, false, true)];
    case 'junction':
      return [circle(0.9, 0, 0.9), circle(0.9, 0, 0.25, false, true)];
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
    case 'switch1Ip44':
    case 'switch5Ip44':
    case 'switch2':
    case 'switch3':
    case 'switch66':
    case 'dimmer':
    case 'button': {
      const { arms, hook, hooks = 1, filled = false } = SWITCH_ARMS[id]!;
      const r = SWITCH_R;
      const back = arms.some((a) => a[0] < 0);
      // s rameny i ke stěně je kroužek odsazený a se stěnou ho spojí přívod
      const cx = switchCx(arms);
      const out: SymbolShape[] = [];
      if (back)
        out.push({
          kind: 'line',
          pts: [
            [0, 0],
            [cx - r, 0],
          ],
        });
      out.push(circle(cx, 0, r, true, filled));
      for (const a of arms) {
        const end: V = [cx + a[0] * SWITCH_ARM, a[1] * SWITCH_ARM];
        out.push({ kind: 'line', pts: [[cx + a[0] * r, a[1] * r], end] });
        if (hook) {
          const h = hookOf(a);
          for (let k = 0; k < hooks; k++) {
            const at: V = [end[0] - a[0] * 0.45 * k, end[1] - a[1] * 0.45 * k];
            out.push({ kind: 'line', pts: [at, [at[0] + h[0] * 0.45, at[1] + h[1] * 0.45]] });
          }
        }
      }
      // stmívač: klín regulace vedle ramene
      if (id === 'dimmer')
        out.push({
          kind: 'line',
          pts: [
            [1.5, -0.35],
            [2.9, -0.35],
            [2.9, -1.2],
          ],
          closed: true,
        });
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
  if (isLvSymbol(id)) return lvSymbolShapes(id, size, centered);
  const U = size / 2.6;
  const x0 = centered ? (isRecessed(id) ? 0.6 * U : (-depthU(id) * U) / 2) : 0;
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
