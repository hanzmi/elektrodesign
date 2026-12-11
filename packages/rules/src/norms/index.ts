import data from './cz-norms.json' with { type: 'json' };
import type { RulesProfile } from '../schema';

/** Norma v přehledu: označení (s edicí, je-li známa), oblast a stručně co upravuje. */
export interface NormEntry {
  code: string;
  area: string;
  scope?: string;
  /** Přímý odkaz na detail normy (ověřený); bez něj se otevře hledání přesného označení. */
  url?: string;
}

export interface NormGroup {
  id: string;
  title: string;
  norms: NormEntry[];
  /** Co oblast řeší v praxi. */
  practice?: string[];
  /** Upozornění k aktuálnosti a použití. */
  notes?: string[];
}

export interface NormsOverview {
  title: string;
  disclaimer: string;
  verifyAt: { label: string; url: string }[];
  checklist: string[];
  groups: NormGroup[];
  priority: { priority: number; code: string; why: string }[];
}

/**
 * Přehled norem dotýkajících se elektro rozvodů rodinného domu (nápověda). Jen orientační
 * seznam označení a oblastí – žádné hodnoty z norem; platnost ověřit v katalogu ČAS.
 */
export const normsOverview: NormsOverview = data;

/** Označení normy bez edice: `ČSN 33 2130 ed. 4` → `ČSN 33 2130`. */
export function normBase(code: string): string {
  return code.replace(/\s+ed\.\s*\d+.*$/i, '').trim();
}

/** Pravidla profilu, jejichž zdroj je tato norma (nebo její část, je-li norma soubor). */
export function rulesForNorm(code: string, profile: RulesProfile) {
  const base = normBase(code);
  return profile.rules.filter((r) => {
    const std = r.source.standard;
    if (!std) return false;
    const b = normBase(std);
    return b === base || b.startsWith(`${base}-`);
  });
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * Hledání v přehledu: všechna slova dotazu musí být v označení, oblasti nebo popisu normy,
 * případně v názvu, praxi či poznámkách skupiny (pak se ukáže celá skupina). Bez diakritiky.
 */
export function searchNorms(overview: NormsOverview, query: string): NormGroup[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return overview.groups;
  const hit = (text: string) => {
    const t = fold(text);
    return words.every((w) => t.includes(w));
  };
  const out: NormGroup[] = [];
  for (const g of overview.groups) {
    const groupText = [g.title, ...(g.practice ?? []), ...(g.notes ?? [])].join(' ');
    if (hit(groupText)) {
      out.push(g);
      continue;
    }
    const norms = g.norms.filter((n) => hit(`${n.code} ${n.area} ${n.scope ?? ''}`));
    if (norms.length) out.push({ ...g, norms });
  }
  return out;
}

/**
 * Odkaz na detail normy. Katalog ČAS neumožňuje odkaz z označení (hledání i detail jen přes
 * formulář), proto bez přímého odkazu v datech hledání přesného označení na webu.
 */
export function normUrl(n: NormEntry): string {
  return n.url ?? `https://www.google.com/search?q=${encodeURIComponent(`"${n.code}"`)}`;
}
