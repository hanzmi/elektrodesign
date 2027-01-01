/** Přiřazení značek z DXF k prvkům, které uživatel potvrdil; platí i pro další výkresy. */
const KEY = 'ed.dxf.devices';
const MAX = 500;

/** Jméno bloku → kód katalogu, prázdné = značku nevkládat. */
export function loadBlockCodes(): Record<string, string> {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (data && typeof data === 'object' && !Array.isArray(data))
      return Object.fromEntries(
        Object.entries(data).filter((e): e is [string, string] => typeof e[1] === 'string'),
      );
  } catch {
    /* Úložiště nemusí být dostupné. */
  }
  return {};
}

export function saveBlockCodes(codes: Record<string, string>) {
  const old = Object.entries(loadBlockCodes()).filter(([k]) => !(k in codes));
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify(Object.fromEntries([...old, ...Object.entries(codes)].slice(-MAX))),
    );
  } catch {
    /* Přiřazení zůstane jen v tomto importu. */
  }
}
