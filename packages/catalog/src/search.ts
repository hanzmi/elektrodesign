/** Text pro hledání: bez diakritiky a velikosti písmen, „230 V“ stejně jako „230v“. */
export const searchText = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/(\d)\s+(v|w|a|ma|mm)(?!\p{L})/gu, '$1$2');

/** Najde položku, jejíž pole obsahují všechna slova dotazu v libovolném pořadí. */
export function textMatcher(query: string): (fields: readonly unknown[]) => boolean {
  const terms = searchText(query.trim()).split(/\s+/).filter(Boolean);
  return (fields) => {
    if (!terms.length) return true;
    const text = searchText(fields.filter((v) => typeof v === 'string').join(' '));
    return terms.every((term) => text.includes(term));
  };
}
