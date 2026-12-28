import type { Photometry } from './model';

/** Proč křivka svítivosti nedává smysl, jinak null. Společné pro příkaz i kontrolu souboru. */
export function photometryIssue(
  f: Pick<Photometry, 'cAngles' | 'gammaAngles' | 'candelas'>,
): string | null {
  const rising = (a: number[]) => a.every((v, i) => i === 0 || v > a[i - 1]!);
  if (!rising(f.cAngles) || !rising(f.gammaAngles))
    return 'Úhly křivky svítivosti nejsou vzestupné.';
  if (
    f.candelas.length !== f.cAngles.length ||
    f.candelas.some((r) => r.length !== f.gammaAngles.length)
  )
    return 'Tabulka svítivosti nesedí s počtem úhlů.';
  return f.candelas.some((r) => r.some((v) => v > 0)) ? null : 'Křivka má nulovou svítivost.';
}
