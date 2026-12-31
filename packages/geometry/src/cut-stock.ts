/** Dělení tyčí a rolí: kusy na co nejméně nových jednotek, nejdřív ze zbytků na skladě. */
export interface CutPiece<T> {
  id: T;
  mm: number;
}
export interface CutBin<T> {
  /** Zbytek ze skladu, nebo nová tyč či role. */
  stock: 'offcut' | 'new';
  mm: number;
  pieces: CutPiece<T>[];
  leftMm: number;
}
export interface CutPlan<T> {
  bins: CutBin<T>[];
  /** Počet nových jednotek. */
  units: number;
  /** Kusy delší než jednotka jsou složené z více dílů; tolik spojů navíc. */
  splices: Map<T, number>;
  /** Počet jednotek je nejmenší možný; jinak dobrý odhad pro velký počet kusů. */
  optimal: boolean;
}

/** Nejvíc prohledaných stavů. Nad něj platí nejlepší nalezené dělení. */
const LIMIT = 60000;
/** U víc dílů platí první odhad, hledání by zdrželo úpravy a zanořilo se příliš hluboko. */
const SEARCHED = 120;

export function cutStock<T>(
  pieces: readonly CutPiece<T>[],
  unitMm: number,
  offcutsMm: readonly number[] = [],
): CutPlan<T> {
  const splices = new Map<T, number>();
  const parts: CutPiece<T>[] = [];
  for (const p of pieces) {
    let mm = p.mm;
    while (mm > unitMm + 1e-6) {
      parts.push({ id: p.id, mm: unitMm });
      splices.set(p.id, (splices.get(p.id) ?? 0) + 1);
      mm -= unitMm;
    }
    if (mm > 1e-6) parts.push({ id: p.id, mm });
  }
  parts.sort((a, b) => b.mm - a.mm);
  const offcuts = [...offcutsMm].sort((a, b) => a - b);
  const total = parts.reduce((s, p) => s + p.mm, 0);
  const spare = offcuts.reduce((s, v) => s + v, 0);
  const bound = Math.max(0, Math.ceil((total - spare) / unitMm - 1e-9));

  const make = (): CutBin<T>[] =>
    offcuts.map((mm) => ({ stock: 'offcut', mm, pieces: [], leftMm: mm }));
  // první odhad: každý kus tam, kde po něm zbude nejméně
  const greedy = make();
  for (const p of parts) {
    let fit: CutBin<T> | undefined;
    for (const b of greedy) if (b.leftMm >= p.mm - 1e-6 && (!fit || b.leftMm < fit.leftMm)) fit = b;
    const bin = fit ?? { stock: 'new' as const, mm: unitMm, pieces: [], leftMm: unitMm };
    if (!fit) greedy.push(bin);
    bin.pieces.push(p);
    bin.leftMm -= p.mm;
  }
  const units = (bins: CutBin<T>[]) => bins.filter((b) => b.stock === 'new').length;
  let best = greedy;
  let steps = 0;
  const bins = make();
  const search = (i: number): void => {
    if (units(best) === bound || steps > LIMIT) return;
    steps += 1;
    if (units(bins) >= units(best)) return;
    const p = parts[i];
    if (!p) {
      best = bins.map((b) => ({ ...b, pieces: [...b.pieces] }));
      return;
    }
    const tried = new Set<string>();
    for (const b of [...bins]) {
      const key = b.leftMm.toFixed(3);
      if (b.leftMm < p.mm - 1e-6 || tried.has(key)) continue;
      tried.add(key);
      b.pieces.push(p);
      b.leftMm -= p.mm;
      search(i + 1);
      b.pieces.pop();
      b.leftMm += p.mm;
    }
    if (units(bins) + 1 < units(best)) {
      bins.push({ stock: 'new', mm: unitMm, pieces: [p], leftMm: unitMm - p.mm });
      search(i + 1);
      bins.pop();
    }
  };
  const searched = parts.length <= SEARCHED;
  if (searched) search(0);
  return {
    bins: best.filter((b) => b.pieces.length > 0),
    units: units(best),
    splices,
    optimal: units(best) === bound || (searched && steps <= LIMIT),
  };
}
