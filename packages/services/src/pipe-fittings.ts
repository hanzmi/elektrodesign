/**
 * Součinitele místních odporů ζ kolen, odboček a změn průřezu z geometrie a průtoků. Vzorce jsou
 * přepsané z veřejné dokumentace knihovny fluids (viz docs/LICENSES.md), kde mají uvedený původ.
 */

const rad = (deg: number) => (deg * Math.PI) / 180;
/** Hodnota v tabulce s lineárním proložením, za krajem krajní hodnota. */
function between(x: number, table: readonly (readonly [number, number])[]) {
  const hi = table.findIndex(([at]) => at >= x);
  if (hi === 0) return table[0]![1];
  if (hi < 0) return table.at(-1)![1];
  const [[x0, y0], [x1, y1]] = [table[hi - 1]!, table[hi]!];
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}

/**
 * Koleno (Rennels a Hudson, Pipe Flow, 2012), vztaženo k rychlosti v potrubí. Bez členu tření po
 * délce oblouku, protože délka úseku vede až do rohu. Poměr 0,5 je ostré koleno.
 * @param ratio poloměr osy oblouku ÷ vnitřní průměr
 * @param friction součinitel tření v potrubí
 */
export function bendZeta(angleDeg: number, ratio: number, friction: number): number {
  const s = Math.sin(rad(angleDeg) / 2);
  return (
    (0.1 + 2.4 * friction) * s +
    (6.6 * friction * (Math.sqrt(s) + s)) / Math.max(ratio, 0.5) ** ((4 * rad(angleDeg)) / Math.PI)
  );
}

/** Náhlá změna průřezu (Borda–Carnot, zúžení 0,5), vztaženo k rychlosti v menší trubce. */
export function changeZeta(fromMm: number, toMm: number): number {
  const area = (Math.min(fromMm, toMm) / Math.max(fromMm, toMm)) ** 2;
  return toMm < fromMm ? 0.5 * (1 - area) : (1 - area) ** 2;
}

/**
 * Odbočka T nebo Y podle Crane TP-410, vztaženo k rychlosti ve společném rameni. Může vyjít i
 * záporně: proud v jednom rameni strhává druhý.
 * @param way rozdělení proudu (přívod), nebo spojení (odtah)
 * @param leg rameno, kterým vede cesta: odbočka, nebo přímý směr
 * @param share podíl průtoku odbočky na společném průtoku, 0 až 1
 * @param beta průměr odbočky ÷ průměr společného ramene
 */
export function teeZeta(
  way: 'split' | 'merge',
  leg: 'branch' | 'run',
  share: number,
  beta: number,
  angleDeg: number,
): number {
  const b2 = beta * beta;
  // Crane popisuje 30 až 60° a 90°; mezi nimi se chování přepíná v polovině
  const tee = angleDeg >= 75;
  if (way === 'split') {
    if (leg === 'run') {
      const m = b2 <= 0.4 ? 0.4 : (share <= 0.5 ? 2 : 0.3) * (2 * share - 1);
      return m * share * share;
    }
    const [h, j] = angleDeg < 60 || beta <= 2 / 3 ? [1, 2] : [0.3, 0];
    const g = tee
      ? b2 <= 2 / 3
        ? 1
        : 1 + 0.3 * share * share
      : b2 <= 0.35
        ? share <= 0.4
          ? 1.1 - 0.7 * share
          : 0.85
        : share <= 0.6
          ? 1 - 0.6 * share
          : 0.6;
    const v = share / b2;
    return g * (1 + h * v * v - j * v * Math.cos(rad(angleDeg)));
  }
  if (leg === 'run') {
    if (tee) return 1.55 * share - share * share;
    const f = between(angleDeg, MERGE_F);
    return 1 - (1 - share) ** 2 - (f / b2) * share * share;
  }
  const c = b2 <= 0.35 ? 1 : share <= 0.4 ? 0.9 * (1 - share) : 0.55;
  const f = between(angleDeg, [...MERGE_F, [90, 0]]);
  return c * (1 + (share / b2) ** 2 - 2 * (1 - share) ** 2 - (f / b2) * share * share);
}
const MERGE_F: readonly (readonly [number, number])[] = [
  [30, 1.74],
  [45, 1.41],
  [60, 1],
];
