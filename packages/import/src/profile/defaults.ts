import type { ImportProfile } from './styles';

/**
 * Výchozí profil pro výkresy z Allplanu v projekci A (rozhodnutí Q1 v docs/plan/M1b.md):
 * jen styly čar a skladby stěn, žádná data z výkresu.
 */
export const ALLPLAN_PROJEKCE_A: ImportProfile = {
  id: 'default-allplan-projekce-a',
  name: 'Allplan – projekce A',
  generator: 'ALLPLAN',
  styleRules: [
    { key: '1.42|#000000|-|-|', class: 'wall' },
    // dveřní oblouky, rámy oken, obrys zateplení
    { key: '0.51|#000000|-|-|', class: 'opening' },
    { key: '0.37|#000000|-|-|Kóty obecně', class: 'dimension' },
    { key: '0.37|#ff00ff|-|-|Kóty obecně', class: 'dimension' },
    { key: '0.00|-|#ffffff|-|Kóty obecně', class: 'dimension' },
    { key: '0.00|-|#000000|-|Text obecně', class: 'ignore' },
    { key: '0.37|#000000|-|-|Text obecně', class: 'ignore' },
  ],
  // tloušťky z legendy materiálů: 125 a 200 příčky, 250 nosná vnitřní, 300 zdivo bez
  // zateplení (garáž), 440 = 300 zdivo + 140 zateplení
  wallThicknessesMm: [125, 200, 250, 300, 440],
};

export const DEFAULT_PROFILES: readonly ImportProfile[] = [ALLPLAN_PROJEKCE_A];
