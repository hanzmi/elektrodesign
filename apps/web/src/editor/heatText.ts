export const fmt = (n: number | null, digits = 0) =>
  n === null ? '—' : n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
/** Objekt bez prázdných hodnot, aby se do projektu neukládalo null. */
export function compact<T extends object>(v: { [K in keyof T]: T[K] | null | undefined }): T {
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x != null)) as T;
}
