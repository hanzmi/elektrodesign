import type { CatalogItem } from '@ed/catalog';
import { Circle, Group, Line, Rect, Text } from 'react-konva';

/**
 * Značky prvků podle české výkresové praxe (převzato z legendy výkresu silnoproudu, viz
 * docs/plan/M2.md §8). Kreslí se v lokálním rámci líce: +x od stěny do místnosti, (0,0) na líci,
 * y podél stěny. Rozměry v jednotce U = výška jednoduché zásuvky / 2 (legenda: 3,28 pt).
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

/** Značka kategorie, když položka katalogu vlastní nemá. */
const CATEGORY_SYMBOL: Partial<Record<CatalogItem['category'], SymbolId>> = {
  socket: 'socket',
  socket400: 'socket400',
  switch: 'switch1',
  fixedOutlet: 'cableOutlet',
  luminaire: 'lightOutlet3',
  blind: 'motor',
};

const KNOWN = new Set<string>([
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
]);

export function symbolOf(item: Pick<CatalogItem, 'symbol' | 'category'> | null): SymbolId | null {
  if (!item) return null;
  if (item.symbol && KNOWN.has(item.symbol)) return item.symbol as SymbolId;
  return CATEGORY_SYMBOL[item.category] ?? null;
}

/** Body oblouku (úhly ve stupních, rostoucí; osa y dolů). */
function arc(cx: number, cy: number, r: number, from: number, to: number, n = 24): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return pts;
}

type V = [number, number];
const D: V = [0.894, 0.447]; // rameno spínače do místnosti (legenda: 26,6° od osy)
const DM: V = [0.894, -0.447]; // zrcadlové rameno
const neg = (v: V): V => [-v[0], -v[1]];
/** Háček na konci ramene: kolmo, u zrcadlového ramene na druhou stranu (bodová souměrnost). */
const hookOf = (v: V): V => (v[0] * v[1] >= 0 ? [-v[1], v[0]] : [v[1], -v[0]]);

/** Ramena spínačů podle řazení; `hook` = konec ramene s háčkem. */
const SWITCH_ARMS: Record<string, { arms: V[]; hook: boolean }> = {
  switch1: { arms: [D], hook: true },
  switch5: { arms: [D, DM], hook: true },
  switch6: { arms: [D, neg(D)], hook: true },
  switch7: { arms: [D, DM, neg(D), neg(DM)], hook: true },
  switch6Ip44: { arms: [D, neg(D)], hook: true },
  button: { arms: [D], hook: false },
};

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

/**
 * Značky vestavěné do stěny (rozvaděč pod omítku): kreslí se od líce do stěny, ne do místnosti.
 */
export function isRecessed(id: SymbolId | null): boolean {
  return id === 'board';
}

/** Hloubka značky od líce v mm (kam až do místnosti sahá) – pro umístění popisku. */
export function symbolDepthMm(id: SymbolId, size: number): number {
  return (DEPTH[id] * size) / 2.6;
}

export function CzechSymbol(props: {
  id: SymbolId;
  /** Natočení prvku v půdorysu – texty ve značce se natočí zpět, aby byly čitelné. */
  rotationDeg: number;
  /** Velikost značky v mm (SYMBOL_MM). */
  size: number;
  centered: boolean;
  color: string;
  strokeWidth: number;
}) {
  const U = props.size / 2.6;
  const st = {
    stroke: props.color,
    strokeWidth: props.strokeWidth,
    listening: false,
    lineCap: 'round' as const,
    lineJoin: 'round' as const,
  };
  const fill = { fill: props.color, listening: false };
  const id = props.id;
  // volně umístěná značka se kreslí na střed; vestavěná (do stěny) je o polovinu hloubky posunutá
  const x0 = props.centered ? (isRecessed(id) ? 0.6 * U : (-DEPTH[id] * U) / 2) : 0;
  const stem = (len: number) => <Line points={[0, 0, len * U, 0]} {...st} />;
  /** Nápis se středem v (cx, cy), vždy vodorovně. */
  const label = (cx: number, cy: number, text: string, h: number) => (
    <Text
      x={cx}
      y={cy}
      width={4 * h}
      height={h}
      offsetX={2 * h}
      offsetY={h / 2}
      align="center"
      verticalAlign="middle"
      text={text}
      fontSize={h}
      rotation={-props.rotationDeg}
      {...fill}
    />
  );

  let body: React.ReactNode;
  switch (id) {
    case 'socket':
      body = (
        <>
          {stem(1)}
          <Line points={arc(2 * U, 0, U, 90, 270)} {...st} />
        </>
      );
      break;
    case 'socket2':
      body = (
        <>
          {stem(1)}
          <Line points={arc(2.25 * U, 0, 1.25 * U, 73.7, 286.3)} {...st} />
          <Line points={arc(2.36 * U, 0, 0.71 * U, 70.2, 289.8)} {...st} />
        </>
      );
      break;
    case 'socketIp44':
      body = (
        <>
          {stem(1)}
          <Line points={arc(2 * U, 0, U, 90, 270)} closed {...st} {...fill} />
        </>
      );
      break;
    case 'socket400':
      body = (
        <>
          {stem(1.1)}
          <Line points={[1.1 * U, -U, 1.1 * U, U]} {...st} />
          <Line points={arc(2.1 * U, 0, U, 90, 270)} closed {...st} />
        </>
      );
      break;
    case 'switch1':
    case 'switch5':
    case 'switch6':
    case 'switch7':
    case 'switch6Ip44':
    case 'button': {
      const { arms, hook } = SWITCH_ARMS[id]!;
      const r = 0.7 * U;
      const back = arms.some((a) => a[0] < 0);
      // s rameny i ke stěně je kroužek odsazený a se stěnou ho spojí přívod
      const cx = back ? 2.3 * U : r;
      body = (
        <>
          {back && <Line points={[0, 0, cx - r, 0]} {...st} />}
          <Circle x={cx} y={0} radius={r} {...st} {...(id === 'switch6Ip44' ? fill : {})} />
          {arms.map((a, i) => {
            const end: V = [cx + a[0] * 2.49 * U, a[1] * 2.49 * U];
            const h = hookOf(a);
            return (
              <Group key={i}>
                <Line points={[cx + a[0] * r, a[1] * r, end[0], end[1]]} {...st} />
                {hook && (
                  <Line
                    points={[end[0], end[1], end[0] + h[0] * 0.45 * U, end[1] + h[1] * 0.45 * U]}
                    {...st}
                  />
                )}
              </Group>
            );
          })}
        </>
      );
      break;
    }
    case 'pir': {
      const c = 2 * U;
      body = (
        <>
          <Circle x={c} y={0} radius={0.73 * U} {...st} />
          {[0, 90, 180, 270].map((deg) => {
            const a = (deg * Math.PI) / 180;
            const ux = Math.cos(a);
            const uy = Math.sin(a);
            const p = (d: number, w: number) => [c + ux * d - uy * w, uy * d + ux * w];
            return (
              <Line
                key={deg}
                points={[...p(1.03 * U, 0), ...p(1.97 * U, 0.22 * U), ...p(1.97 * U, -0.22 * U)]}
                closed
                {...st}
                {...fill}
              />
            );
          })}
        </>
      );
      break;
    }
    case 'lightOutlet3':
    case 'lightOutlet5': {
      const tip = 0.93 * U;
      const end = tip + 2.59 * U;
      body = (
        <>
          {stem(0.93)}
          <Line points={[end, -1.11 * U, tip, 0, end, 1.11 * U]} {...st} />
          {id === 'lightOutlet5' && <Line points={[tip, 0, end, 0]} {...st} />}
        </>
      );
      break;
    }
    case 'cableOutlet':
      body = (
        <>
          {stem(0.5)}
          <Circle x={0.9 * U} y={0} radius={0.4 * U} {...fill} />
        </>
      );
      break;
    case 'motor':
      body = (
        <>
          {stem(0.3)}
          <Circle x={1.2 * U} y={0} radius={0.9 * U} {...st} />
          {label(1.2 * U, 0, 'M', 1.1 * U)}
        </>
      );
      break;
    case 'board':
      body = (
        <>
          {/* pod omítku: skříň ve stěně, líc skříně v líci stěny */}
          <Rect x={-1.2 * U} y={-2.1 * U} width={1.2 * U} height={4.2 * U} {...st} />
          <Rect x={-0.85 * U} y={-1.6 * U} width={0.5 * U} height={3.2 * U} {...fill} />
        </>
      );
      break;
    case 'met':
      body = (
        <>
          <Rect x={0} y={-1.25 * U} width={1.3 * U} height={2.5 * U} {...st} />
          {label(0.65 * U, 0, 'MET', 0.45 * U)}
        </>
      );
      break;
    case 'bonding':
      body = (
        <>
          <Rect x={0} y={-0.8 * U} width={1.6 * U} height={1.6 * U} {...st} />
          <Line points={[0.25 * U, 0, 0.8 * U, 0]} {...st} />
          {[
            [0.8, 0.5],
            [1.0, 0.33],
            [1.2, 0.16],
          ].map(([x, w]) => (
            <Line key={x} points={[x! * U, -w! * U, x! * U, w! * U]} {...st} />
          ))}
        </>
      );
      break;
  }
  return <Group x={x0}>{body}</Group>;
}
