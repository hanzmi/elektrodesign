import type { Project } from '@ed/core';
import type { BomLine } from './project-bom';

/** Ruční cena, ke které ve výkazu už není řádek. */
export interface OrphanPrice {
  key: string;
  /** Čitelná část klíče: název, kód, rozměr. */
  name: string;
  priceCzk: number;
  /** Řádky stejného druhu bez ruční ceny, na které ji jde převést. */
  to: string[];
}
const GROUPS = ['foundation', 'earthJoint', 'pipe'];

/** Druh a popis z klíče `skupina:[druh, název, …]`; jiné klíče null. */
function read(key: string): { kind: string; unit: string; name: string } | null {
  const i = key.indexOf(':');
  const group = key.slice(0, i);
  if (!GROUPS.includes(group)) return null;
  try {
    const parts: unknown = JSON.parse(key.slice(i + 1));
    if (!Array.isArray(parts)) return null;
    const head = group === 'pipe' ? 2 : 1;
    const text = parts.slice(head).filter((x) => x !== null && x !== '');
    // jiná jednotka je jiná cena
    const unit =
      group === 'earthJoint'
        ? String(text.pop())
        : parts[0] === 'rebar' && parts.at(-1) === 'm' && parts.length > 2
          ? String(text.pop())
          : '';
    return {
      kind: JSON.stringify([group, ...parts.slice(0, head)]),
      unit,
      name: text.flat().join(' · '),
    };
  } catch {
    return null;
  }
}

/** Ruční ceny základů, uzemnění a potrubí, které po změně výrobku zůstaly bez řádku. */
export function orphanPrices(
  p: Pick<Project, 'materialPricesCzk'>,
  lines: readonly Pick<BomLine, 'key'>[],
): OrphanPrice[] {
  const prices = p.materialPricesCzk ?? {};
  const used = new Set(lines.map((x) => x.key));
  const free = [...used].flatMap((key) => {
    const about = prices[key] === undefined ? read(key) : null;
    return about ? [{ key, ...about }] : [];
  });
  return Object.entries(prices)
    .filter(([key]) => !used.has(key))
    .flatMap(([key, priceCzk]) => {
      const own = read(key);
      if (!own) return [];
      const to = free.filter((x) => x.kind === own.kind && x.unit === own.unit).map((x) => x.key);
      return [{ key, name: own.name, priceCzk, to }];
    })
    .sort((a, b) => a.key.localeCompare(b.key, 'cs'));
}
