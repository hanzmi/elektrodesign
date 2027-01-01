import { parseCircuitLabel, parseCircuitLabels } from '../links/labels';
import type { PdfPage, Pt } from '../pdf/types';
import type { DxfInsert } from './page';
import { classOfLayer } from './suggest';

/**
 * Elektrické značky ve výkresu DXF: bloky seskupené podle jména, odhad prvku z katalogu podle
 * názvů a údaje z atributů. Odhad vždy potvrzuje uživatel.
 */

/** Diakritika, velikost písmen a oddělovače nerozhodují; číslo je samostatné slovo. */
const words = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/(\d)(?=[a-z])|([a-z])(?=\d)/g, '$& ')
    .replace(/[^a-z0-9+]+/g, ' ')
    .trim();

/** Číslo řazení spínače: za „řazení“ nebo „č.“, jinak první samostatná číslice. */
function switchCode(s: string): string {
  const wet = /\bip ?[4-6]\d\b/.test(s);
  const rest = s.replace(/\bip ?\d\d\b|\b\d+ ?(v|a|mm)\b/g, ' ');
  if (/\b6 ?\+? ?6\b|dvojit\w* stridav/.test(rest)) return 'GEN-SP-66';
  const type =
    /\b(?:razeni|raz|rad|c|typ) ?([123567])\b/.exec(rest)?.[1] ??
    /\b([123567])\b/.exec(rest)?.[1] ??
    (/kriz/.test(rest)
      ? '7'
      : /stridav|schodis|prepin|wechsel/.test(rest)
        ? '6'
        : /seri|lustr/.test(rest)
          ? '5'
          : '1');
  return `GEN-SP-${type}${wet && ['1', '5', '6'].includes(type) ? '-IP44' : ''}`;
}

const isDouble = (s: string) =>
  /dvoj|double|doppel|\b2 ?(x|nas)|\b2$|\b(zas|zasuvka|socket|steckdose) 2\b/.test(s);

function socketCode(s: string): string {
  if (/\b(400|380)\b|\b3 ?f|\b(4|5) ?p\b|ctyrpol|petipol|trifaz|\bcee/.test(s))
    return /\b63\b/.test(s)
      ? 'GEN-ZAS400-63'
      : /\b32\b/.test(s)
        ? 'GEN-ZAS400-32'
        : 'GEN-ZAS400-16';
  if (/podlah|floor|boden/.test(s)) return 'GEN-ZAS-PODL';
  const wet = /\bip ?[4-6]\d\b|vodotes|venk/.test(s);
  if (isDouble(s)) return wet ? 'GEN-ZAS-2-IP44' : 'GEN-ZAS-2';
  if (wet) return 'GEN-ZAS-IP44';
  if (/\busb\b/.test(s)) return 'GEN-ZAS-USB';
  if (/prepet|\bspd\b/.test(s)) return 'GEN-ZAS-SPD';
  return 'GEN-ZAS-1';
}

function luminaireCode(s: string): string {
  if (/nouz|unik|emerg|\bexit\b|notleucht/.test(s)) return 'GEN-SV-NOUZ';
  if (/pasek|strip/.test(s)) return 'GEN-SV-LED';
  if (/venk|outdoor|fasad|aussen/.test(s)) return 'GEN-SV-VENK';
  if (/nasten|\bsten|wall|wand/.test(s)) return 'GEN-SV-NAST';
  if (/bod|spot|downl|podhl|recess|einbau/.test(s)) return 'GEN-SV-BOD';
  return 'GEN-SV-LAMPA';
}

const ELECTRIC =
  /elektr|elec|silnopr|slabopr|\bel\b|\bnn\b|zasuv|osvet|svit|spinac|\bezs\b|\bslp\b/;
const ALARM = /\bezs\b|\bpzts\b|alarm|zabezp/;
const SOCKET = /\bzas|zasuv|socket|steckd|receptacle/;
const SWITCH = /\bvyp\b|vypin|spinac|prepin|switch|schalter/;
const LUMINAIRE =
  /svitid|svetl|\bsv\b|lamp|\blight|leucht|lumin|downl|\bspot|zariv|lustr|nouz|\bled\b/;

/** Spotřebiče bývají i v nábytku; vývodem jsou jen v elektrickém kontextu. */
const APPLIANCES: [RegExp, string][] = [
  [/sporak|varn\w* desk|cooktop|herd/, 'GEN-PP-SPOR'],
  [/troub|\boven/, 'GEN-PP-TROUBA'],
  [/myck|dishw/, 'GEN-PP-MYCKA'],
  [/prack|washing/, 'GEN-PP-PRACKA'],
  [/susic|dryer/, 'GEN-PP-SUSICKA'],
  [/lednic|mraz|fridge/, 'GEN-PP-LEDNICE'],
  [/digest|hood/, 'GEN-PP-DIGESTOR'],
  [/bojler|boiler/, 'GEN-PP-BOJLER'],
  [/tepeln\w* cerp|heat pump/, 'GEN-PP-TC'],
  [/kotel/, 'GEN-PP-KOTEL'],
  [/klima/, 'GEN-PP-KLIMA'],
  [/rekup/, 'GEN-PP-REKU'],
  [/wallbox|nabijec/, 'GEN-PP-WALLBOX'],
  [/zebrik/, 'GEN-PP-ZEBRIK'],
  [/saun/, 'GEN-PP-SAUNA'],
];

/** Pořadí rozhoduje: čidlo kouře není svítidlo, datová zásuvka není zásuvka 230 V. */
const RULES: [RegExp, string | ((s: string) => string)][] = [
  [/datov\w* rozvad|\brack\b/, 'GEN-DR'],
  [/kour|smoke|rauch/, (s) => (ALARM.test(s) ? 'GEN-EZS-KOUR' : 'GEN-KOUR')],
  [/detektor (co|plyn)|\bco detekt/, 'GEN-CO'],
  [/zaluz|rolet|blind|jalous|shutter/, (s) => (SWITCH.test(s) ? 'GEN-SP-ZAL' : 'GEN-ZAL-MOTOR')],
  [
    /\bpir\b|pohyb|motion|bewegung/,
    (s) => (ALARM.test(s) ? 'GEN-EZS-PIR' : SWITCH.test(s) ? 'GEN-SP-PIR' : 'GEN-PIR'),
  ],
  [/siren/, 'GEN-EZS-SIR'],
  [/magnet\w* kontakt/, 'GEN-EZS-MK'],
  [/termostat|thermostat/, 'GEN-TERM-230'],
  [/stmiv|dimmer/, 'GEN-STM'],
  [/total stop|central stop/, 'GEN-STOP'],
  [/zvon|\bbell\b|klingel/, (s) => (/tlac|button/.test(s) ? 'GEN-ZVONEK-TL' : 'GEN-ZVONEK')],
  [/wi ?fi|access point|\bwlan\b/, 'GEN-AP'],
  [/kamer|camera|cctv/, 'GEN-KAM'],
  [
    /\brj ?45|datov|\bdata\b|\blan\b|ethernet|\bcat ?[5-7]/,
    (s) => (isDouble(s.replace(/\brj ?45\b/, ' ')) ? 'GEN-DZ-2' : 'GEN-DZ-1'),
  ],
  [/\btv\b|anten|\bsat\b|koax/, 'GEN-TV'],
  [SOCKET, socketCode],
  [SWITCH, switchCode],
  [/\btlac|button|taster/, 'GEN-OVL'],
  [/elektromer|^re( \d+)?$/, 'GEN-RE'],
  [/^r[hps]?( \d+)*$/, 'GEN-RZV'],
  [/rozvad|rozvod\w* skrin|distribution board|panelboard|verteiler/, 'GEN-RZV'],
  [LUMINAIRE, luminaireCode],
  [/krabic|junction/, 'GEN-KRAB-ODB'],
  [/ventilat/, 'GEN-VENT'],
];

/** Odhad prvku z katalogu podle jména bloku, atributů a vrstvy; null, když značka nic neříká. */
export function suggestDeviceCode(
  block: string,
  layer: string,
  attributes: Record<string, string> = {},
): string | null {
  const name = words(block);
  const attrs = words(Object.values(attributes).join(' '));
  const on = words(layer);
  const electric = ELECTRIC.test(on) || ELECTRIC.test(name);
  const all = `${name} ${attrs}`.trim();
  // dveře, nábytek a popisy nejsou elektrické prvky, i když se jmenují podobně
  if (!electric && (classOfLayer(layer) ?? 'hatch') !== 'hatch') return null;
  if (electric || /vyvod/.test(name)) {
    const hit = APPLIANCES.find(([re]) => re.test(name));
    if (hit) return hit[1];
  }
  for (const source of [name, attrs, on]) {
    const hit = RULES.find(([re]) => re.test(source));
    if (!hit) continue;
    const context = ALARM.test(on) ? `${all} ezs` : all;
    return typeof hit[1] === 'string' ? hit[1] : hit[1](source === on ? `${all} ${on}` : context);
  }
  return /\bvyvod/.test(name) ? 'GEN-VYVOD' : null;
}

// ------------------------------------------------------------------ atributy

const number = (s: string): number | null => {
  const m = /-?\d+(?:[.,]\d+)?/.exec(s.replace(/(\d)[\s\u00a0](?=\d{3}\b)/g, '$1'));
  return m ? Number(m[0].replace(',', '.')) : null;
};
const attribute = (a: Record<string, string>, tag: RegExp): string | null =>
  Object.entries(a).find(([k]) => tag.test(words(k)))?.[1] ?? null;

/** Výška osazení z atributu. Jednotka: uvedená, jinak podle velikosti (1,2 · 120 · 1200). */
export function symbolHeightMm(attributes: Record<string, string>): number | null {
  const raw = attribute(attributes, /vysk|height|hohe|elevation|^h$|^v$/);
  const v = raw === null ? null : number(raw);
  if (raw === null || v === null || v < 0) return null;
  const unit = /\d\s*(mm|cm|m)\b/i.exec(raw)?.[1]?.toLowerCase();
  const mm = Math.round(
    v * (unit ? { mm: 1, cm: 10, m: 1000 }[unit]! : v < 10 ? 1000 : v < 300 ? 10 : 1),
  );
  return mm <= 10_000 ? mm : null;
}

/** Označení prvku z atributu; číslo obvodu označením není. */
export function symbolLabel(attributes: Record<string, string>): string {
  const v = attribute(attributes, /^(ozn|oznaceni|label|tag|cislo|name|nazev|id)\b/);
  return v && v.length <= 24 && !parseCircuitLabel(v) ? v : '';
}

export interface SymbolPower {
  watts: number | null;
  lumens: number | null;
}

function symbolPower(attributes: Record<string, string>): SymbolPower {
  const positive = (tag: RegExp) => {
    const raw = attribute(attributes, tag);
    const v = raw === null ? null : number(raw);
    return v !== null && v > 0 ? v : null;
  };
  return {
    watts: positive(/prikon|vykon|watt|^power|^p$|^w$/),
    lumens: positive(/lumen|svet\w* tok|flux|^lm$/),
  };
}

// ------------------------------------------------------------------ skupiny

export interface BlockGroup {
  block: string;
  /** Vrstvy, na kterých blok leží. */
  layers: string[];
  /** Pořadí vložených bloků v `DxfDrawing.inserts`. */
  inserts: number[];
  /** Delší strana největšího vložení, mm. */
  sizeMm: number;
  suggestion: string | null;
  /** Příkon a světelný tok z atributů, jen když jsou u všech stejné. */
  power: SymbolPower;
}

/** Větší blok je kus výkresu (půdorys, razítko), ne značka prvku. */
const MAX_SYMBOL_MM = 5_000;

export const blockKey = (name: string) => name.trim().toUpperCase();

export function groupBlocks(inserts: readonly DxfInsert[], mmPerPt: number): BlockGroup[] {
  const groups = new Map<string, { g: BlockGroup; codes: Map<string | null, number> }>();
  inserts.forEach((s, i) => {
    const size = s.box ? Math.max(s.box.x1 - s.box.x0, s.box.y1 - s.box.y0) * mmPerPt : 0;
    if (size > MAX_SYMBOL_MM) return;
    const key = blockKey(s.block);
    let e = groups.get(key);
    const power = symbolPower(s.attributes);
    if (!e) {
      const g = { block: s.block, layers: [], inserts: [], sizeMm: 0, suggestion: null, power };
      groups.set(key, (e = { g, codes: new Map() }));
    }
    const { g, codes } = e;
    if (!g.layers.includes(s.layer)) g.layers.push(s.layer);
    g.inserts.push(i);
    g.sizeMm = Math.max(g.sizeMm, size);
    if (g.power.watts !== power.watts) g.power = { ...g.power, watts: null };
    if (g.power.lumens !== power.lumens) g.power = { ...g.power, lumens: null };
    const code = suggestDeviceCode(s.block, s.layer, s.attributes);
    codes.set(code, (codes.get(code) ?? 0) + 1);
  });
  return [...groups.values()]
    .map(({ g, codes }) => ({
      ...g,
      suggestion: [...codes].sort((a, b) => b[1] - a[1])[0]![0],
    }))
    .sort(
      (a, b) =>
        Number(b.suggestion !== null) - Number(a.suggestion !== null) ||
        b.inserts.length - a.inserts.length ||
        a.block.localeCompare(b.block, 'cs', { numeric: true }),
    );
}

export interface DrawingSymbolPt {
  insert: number;
  code: string;
  at: Pt;
  /** Střed kresby: na které straně stěny značka leží. */
  center: Pt;
  angleDeg: number;
  heightMm: number | null;
  label: string;
}

/**
 * Prvky podle přiřazení blok → kód. Blok uvnitř přiřazeného bloku je jen částí jeho značky a
 * samostatný prvek z něj nevznikne.
 */
export function symbolsFromBlocks(
  inserts: readonly DxfInsert[],
  groups: readonly BlockGroup[],
  codeOf: (block: string) => string | null,
): DrawingSymbolPt[] {
  const codes = new Map<number, string>();
  for (const g of groups) {
    const code = codeOf(g.block);
    if (code) for (const i of g.inserts) codes.set(i, code);
  }
  const inside = (i: number): boolean => {
    for (let p = inserts[i]!.parent; p !== null; p = inserts[p]!.parent)
      if (codes.has(p)) return true;
    return false;
  };
  return [...codes]
    .sort((a, b) => a[0] - b[0])
    .filter(([i]) => !inside(i))
    .map(([insert, code]) => {
      const s = inserts[insert]!;
      return {
        insert,
        code,
        at: s.at,
        center: s.box ? { x: (s.box.x0 + s.box.x1) / 2, y: (s.box.y0 + s.box.y1) / 2 } : s.at,
        angleDeg: s.angleDeg,
        heightMm: symbolHeightMm(s.attributes),
        label: symbolLabel(s.attributes),
      };
    });
}

/** Čísla obvodů z textů výkresu i z neviditelných atributů značek. */
export function drawingCircuitLabels(page: PdfPage, inserts: readonly DxfInsert[]) {
  const out = parseCircuitLabels(page).map(({ text, panel, device, order, at }) => ({
    text,
    panel,
    device,
    order,
    at,
  }));
  const seen = new Set(out.map((l) => l.text));
  for (const s of inserts)
    for (const v of Object.values(s.attributes)) {
      const l = parseCircuitLabel(v);
      if (l && !seen.has(l.text)) out.push({ ...l, at: s.at });
    }
  return out;
}

// ------------------------------------------------------------------ seznam svítidel

export interface LuminaireRow extends SymbolPower {
  names: string[];
}

const COLUMN = {
  watts: /prikon|^p\b|watt|^power|leistung|^w$/,
  lumens: /lumen|svet\w* tok|flux|lichtstrom|^lm$|^phi\b/,
  name: /typ|article|artikl|nazev|name|oznac|index|svitid|luminaire|polozk|katalog|objednac/,
};

/** Seznam svítidel (výpis z DIALuxu, CSV, XLSX): sloupce se poznají podle hlavičky. */
export function parseLuminaireList(rows: readonly (readonly string[])[]): LuminaireRow[] {
  for (let h = 0; h < Math.min(rows.length, 30); h++) {
    const head = rows[h]!.map((c) => words(c.replace(/[Φφ]/g, 'phi')));
    const watts = head.findIndex((c) => COLUMN.watts.test(c));
    const lumens = head.findIndex((c, i) => i !== watts && COLUMN.lumens.test(c));
    const names = head.flatMap((c, i) =>
      i !== watts && i !== lumens && COLUMN.name.test(c) ? [i] : [],
    );
    if (names.length === 0 || (watts < 0 && lumens < 0)) continue;
    const value = (r: readonly string[], i: number) => {
      const v = i < 0 ? null : number(r[i] ?? '');
      return v !== null && v > 0 ? v : null;
    };
    return rows
      .slice(h + 1)
      .map((r) => ({
        names: names.map((i) => (r[i] ?? '').trim()).filter(Boolean),
        watts: value(r, watts),
        lumens: value(r, lumens),
      }))
      .filter((r) => r.names.length > 0 && (r.watts !== null || r.lumens !== null));
  }
  return [];
}

/** Řádek seznamu pro blok: stejné jméno, jinak nejdelší jméno obsažené v druhém (od 4 znaků). */
export function luminaireFor(block: string, list: readonly LuminaireRow[]): LuminaireRow | null {
  const key = (s: string) => words(s).replace(/ /g, '');
  const b = key(block);
  let best: { row: LuminaireRow; length: number } | null = null;
  let tie = false;
  for (const row of list)
    for (const n of row.names.map(key)) {
      const length =
        n === b
          ? Infinity
          : Math.min(n.length, b.length) >= 4 && (n.includes(b) || b.includes(n))
            ? Math.min(n.length, b.length)
            : 0;
      if (!length) continue;
      if (!best || length > best.length) [best, tie] = [{ row, length }, false];
      else if (length === best.length && best.row !== row) tie = true;
    }
  return tie ? null : (best?.row ?? null);
}
