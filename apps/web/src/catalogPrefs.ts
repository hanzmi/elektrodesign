import { create } from 'zustand';

/** Oblíbené a naposledy vybrané položky katalogu, společné pro nabídku prvků i výběr výrobku. */
const KEYS = {
  favorites: 'ed.catalog.favorites',
  recent: 'ed.catalog.recent',
  groups: 'ed.catalog.groups',
} as const;
type Name = keyof typeof KEYS;
const RECENT = 12;

function load(name: Name, initial: string[] = []): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEYS[name]) ?? 'null');
    if (Array.isArray(data)) return data.filter((v): v is string => typeof v === 'string');
  } catch {
    /* Úložiště nemusí být dostupné. */
  }
  return initial;
}
function save(name: Name, codes: string[]) {
  useCatalogPrefs.setState({ [name]: codes });
  try {
    localStorage.setItem(KEYS[name], JSON.stringify(codes));
  } catch {
    /* Výběr zůstane v paměti. */
  }
}

export const useCatalogPrefs = create<Record<Name, string[]>>(() => ({
  favorites: load('favorites'),
  recent: load('recent'),
  /** Rozbalené skupiny v nabídce prvků. */
  groups: load('groups', ['sockets', 'data']),
}));

const toggle = (name: Name, code: string) => {
  const codes = useCatalogPrefs.getState()[name];
  save(name, codes.includes(code) ? codes.filter((c) => c !== code) : [...codes, code]);
};
export const toggleFavorite = (code: string) => toggle('favorites', code);
export const toggleGroup = (id: string) => toggle('groups', id);
export const addRecent = (code: string) =>
  save(
    'recent',
    [code, ...useCatalogPrefs.getState().recent.filter((c) => c !== code)].slice(0, RECENT),
  );
