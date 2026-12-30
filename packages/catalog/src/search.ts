/** Text pro hledání: bez diakritiky a velikosti písmen, „230 V“ stejně jako „230v“. */
export const searchText = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/wi-fi/g, 'wifi')
    .replace(/(\d)\s+(v|w|a|ma|mm)(?!\p{L})/gu, '$1$2');

/**
 * Slova dotazu pro hledání v upraveném textu. U delších slov se vynechá koncová samohláska, takže
 * „kamera“ najde i „kamery“ a „nabídka“ i „nabídky“. Kódy a označení s číslicí zůstanou celé.
 */
export const searchTerms = (query: string): string[] =>
  searchText(query.trim())
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/^[a-z]{5,}$/.test(w) ? w.replace(/[aeiouy]$/, '') : w));

/** Najde položku, jejíž pole obsahují všechna slova dotazu v libovolném pořadí. */
export function textMatcher(query: string): (fields: readonly unknown[]) => boolean {
  const terms = searchTerms(query);
  return (fields) => {
    if (!terms.length) return true;
    const text = searchText(fields.filter((v) => typeof v === 'string').join(' '));
    return terms.every((term) => text.includes(term));
  };
}
