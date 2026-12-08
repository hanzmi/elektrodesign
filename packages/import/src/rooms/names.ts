import type { RoomType } from '@ed/core';

const VOWELS = /[AEIOUYÁÉĚÍÓÚŮÝ]/;

/**
 * Název místnosti z tabulky (M1c Q3): text psaný VELKÝMI PÍSMENY převede na „První velké“,
 * zkratky bez samohlásek (KK, WC, TZB) nechá. Název psaný normálně jen ořízne.
 */
export function roomName(raw: string): string {
  const s = raw.trim().replace(/\s+/g, ' ');
  if (s !== s.toLocaleUpperCase('cs') || s === s.toLocaleLowerCase('cs')) return s;
  const words = s.split(' ').map((w) => {
    const letters = w.replace(/[^\p{L}]/gu, '');
    return letters.length >= 2 && !VOWELS.test(letters) ? w : w.toLocaleLowerCase('cs');
  });
  const out = words.join(' ');
  return out.charAt(0).toLocaleUpperCase('cs') + out.slice(1);
}

/** Klíčová slova (malými písmeny bez diakritiky) → druh místnosti; první shoda vyhrává. */
const TYPE_RULES: [RegExp, RoomType][] = [
  [/obyv.*(\bkk\b|kuchyn)|kuchyn.*(obyv|jidel)/, 'living-kitchen'],
  [/kuchyn|\bkk\b|kuchyn/, 'kitchen'],
  [/koupel/, 'bathroom'],
  [/^wc\b|\bwc$|toalet|zachod/, 'wc'],
  [/loznic/, 'bedroom'],
  [/zadver|chodb|\bhala\b|predsin|zavetri|schodist/, 'hall'],
  [/spiz|sklad|komor|satn|uklid/, 'storage'],
  [/tech|kotel|strojovn/, 'technical'],
  [/garaz/, 'garage'],
  [/teras|balkon|lodzi|zahrad|pergol/, 'outdoor'],
  [/pokoj|pracovn|detsk|jidel|obyvac/, 'room'],
];

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Druh místnosti podle názvu; `matched: false` = nic nesedí, návrh s nízkou jistotou. */
export function roomTypeFromName(name: string): { type: RoomType; matched: boolean } {
  const n = plain(name);
  for (const [re, type] of TYPE_RULES) if (re.test(n)) return { type, matched: true };
  return { type: 'room', matched: false };
}
