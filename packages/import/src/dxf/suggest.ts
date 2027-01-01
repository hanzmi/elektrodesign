import { wallsFromOutlines } from '@ed/geometry';
import type { PdfPage } from '../pdf/types';
import { type ImportProfile, type StyleClass, groupStyles, setStyleClass } from '../profile/styles';
import { profileFromSuggestion, suggestStyles, wallThicknesses } from '../profile/suggest';
import { suggestCrop, wallSegmentsMm } from '../propose/walls';

/**
 * Třídy podle názvů vrstev. V DXF má stěna často několik vrstev (obvodové, příčky), jedna
 * vrstva podle tloušťky pera jako u PDF proto nestačí. Pořadí rozhoduje: vrstva šraf nebo
 * popisů stěn není vrstva stěn.
 */
const LAYER_RULES: [RegExp, StyleClass][] = [
  [/kot[ay]|kotov|\bdim|dimension|bemass/, 'dimension'],
  [/sraf|hatch|vypln|patt|schraff/, 'hatch'],
  [/text|popis|anno|legend|razitk|ramec|title|defpoints|\bosy?\b|\baxis\b|grid/, 'ignore'],
  [/nabyt|furn|zariz|sanit|vybav|plumb|equip|mobel/, 'furniture'],
  [/dver|door|okn[ao]?|okenn|window|glaz|otvor|opening|\btur(en)?\b|fenster/, 'opening'],
  [/sten[aoy]?|zdiv|zdi\b|zed\b|prick|nosn.*konstr|\bwall|[-_]wall|wand|mauer|\bmurs?\b/, 'wall'],
];

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function classOfLayer(layer: string): StyleClass | null {
  // jméno z připojeného výkresu má tvar soubor$0$vrstva nebo soubor|vrstva
  const name = plain(layer.split(/\$\d+\$|\|/).at(-1)!).replace(/[_.]/g, '-');
  return LAYER_RULES.find(([re]) => re.test(name))?.[1] ?? null;
}

/**
 * Návrh profilu pro DXF: třídy podle názvů vrstev a tloušťky stěn naměřené ve výkresu. Když
 * z vrstev se zdivem v názvu žádná stěna nevyjde, hledá se podle kresby stejně jako u PDF.
 */
export function suggestDxfProfile(
  page: PdfPage,
  base: ImportProfile,
  opts: { mmPerPt: number },
): ImportProfile {
  let named: ImportProfile = { ...base, styleRules: [], wallThicknessesMm: [] };
  for (const g of groupStyles(page)) {
    const cls = classOfLayer(g.style.layer ?? '');
    // čárkovaně se kreslí neřezané hrany a překlady, plné výplně jsou šrafy
    if (!cls || (cls === 'wall' && g.style.dash.length > 0)) continue;
    named = setStyleClass(named, g.key, cls === 'wall' && g.style.fill ? 'hatch' : cls);
  }
  const crop = suggestCrop(page, named);
  const thicknesses = crop
    ? wallThicknesses(
        wallsFromOutlines(wallSegmentsMm(page, named, { ...opts, crop }), {
          thicknessesMm: [],
          minThicknessMm: 80,
          maxThicknessMm: 600,
        }),
      )
    : [];
  if (thicknesses.length > 0) return { ...named, wallThicknessesMm: thicknesses };

  const drawn = suggestStyles(page, opts);
  const rest = named.styleRules.filter(
    (r) => r.class !== 'wall' && r.key !== drawn.wallKey && r.key !== drawn.openingKey,
  );
  const fromDrawing = profileFromSuggestion({ ...named, styleRules: [] }, drawn);
  return { ...fromDrawing, styleRules: [...fromDrawing.styleRules, ...rest] };
}
