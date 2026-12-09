/**
 * Zlepšení 2-opt otevřené cesty s pevným začátkem (rozvaděč) a volným koncem: otáčí úseky
 * pořadí, dokud to cestu zkracuje. `gap(null, x)` je vzdálenost od začátku (bez začátku 0).
 * Deterministické pro deterministické vstupy; pořadí se mění na místě a vrací se.
 */
export function twoOptOpenPath<T>(order: T[], gap: (a: T | null, b: T) => number): T[] {
  const len = (i: number, j: number) => gap(i < 0 ? null : order[i]!, order[j]!);
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (let i = 0; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const before = len(i - 1, i) + (j + 1 < order.length ? len(j, j + 1) : 0);
        const after = len(i - 1, j) + (j + 1 < order.length ? len(i, j + 1) : 0);
        if (after < before - 1e-6) {
          order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse());
          improved = true;
        }
      }
    }
  }
  return order;
}
