/**
 * Fotometrické soubory svítidel: IES LM-63 (1986–2019, typ C) a EULUMDAT (.ldt).
 * Výsledkem je svítivost v cd na 1000 lm toku svítidla po úhlech C a gama; gama 0 = svisle dolů.
 */

export interface PhotometricFile {
  format: 'ies' | 'ldt';
  name: string;
  manufacturer: string;
  /** Tok svítidla, lm. */
  lumens: number;
  /** Příkon svítidla, W; 0 v souboru = neuvedený, tedy null. */
  watts: number | null;
  /** Roviny C, 0 ≤ C < 360, vzestupně; u rotačně souměrného svítidla jediná 0. */
  cAngles: number[];
  /** Úhly gama 0–180 vzestupně. Mimo zadaný rozsah svítidlo nesvítí. */
  gammaAngles: number[];
  /** cd na 1000 lm: [rovina C][gama]. */
  candelas: number[][];
  /** Svítící plocha při pohledu zdola, mm; bodový zdroj má null. */
  luminous: { lengthMm: number; widthMm: number } | null;
}

export class PhotometricError extends Error {}

const fail = (message: string): never => {
  throw new PhotometricError(message);
};
const rising = (a: number[]) => a.every((v, i) => i === 0 || v > a[i - 1]!);
const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** Pozná formát podle obsahu; přípona souboru nerozhoduje. */
export function readPhotometricFile(bytes: Uint8Array): PhotometricFile {
  if (bytes.length > 2_000_000) fail('Soubor je na fotometrii příliš velký.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // starší soubory výrobců jsou v kódování Windows
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  text = text.replace(/^\uFEFF/, '');
  return /^\s*IESNA|^\s*TILT\s*=/m.test(text) ? readIes(text) : readLdt(text);
}

function check(f: PhotometricFile): PhotometricFile {
  if (!(f.lumens > 0)) fail('Soubor neuvádí světelný tok.');
  if (f.gammaAngles.length < 2 || !rising(f.gammaAngles) || !rising(f.cAngles))
    fail('Úhly v souboru nejsou vzestupné.');
  if (f.gammaAngles[0]! < 0 || f.gammaAngles.at(-1)! > 180) fail('Úhel gama je mimo 0–180°.');
  if (f.candelas.some((r) => r.length !== f.gammaAngles.length || r.some((v) => !(v >= 0))))
    fail('Tabulka svítivosti je neúplná.');
  if (f.candelas.every((r) => r.every((v) => v === 0))) fail('Soubor má nulovou svítivost.');
  return { ...f, candelas: f.candelas.map((r) => r.map(round)) };
}

/** Doplní roviny C podle souměrnosti na celý kruh. */
function fullCircle(c: number[], rows: number[][]): { cAngles: number[]; candelas: number[][] } {
  const at = new Map<number, number[]>();
  const put = (angle: number, row: number[]) => {
    const a = ((angle % 360) + 360) % 360;
    if (!at.has(a)) at.set(a, row);
  };
  const last = c.at(-1)!;
  const first = c[0]!;
  if (c.length === 1) put(0, rows[0]!);
  else if (first === 0 && last === 90)
    c.forEach((a, i) => {
      for (const x of [a, 180 - a, 180 + a, 360 - a]) put(x, rows[i]!);
    });
  else if (first === 0 && last === 180)
    c.forEach((a, i) => {
      for (const x of [a, 360 - a]) put(x, rows[i]!);
    });
  else if (first === 90 && last === 270)
    c.forEach((a, i) => {
      for (const x of [a, 180 - a]) put(x, rows[i]!);
    });
  else if (first === 0 && last > 180) c.forEach((a, i) => put(a, rows[i]!));
  else fail('Rozsah rovin C soubor nepopisuje celý kruh.');
  const cAngles = [...at.keys()].sort((a, b) => a - b);
  return { cAngles, candelas: cAngles.map((a) => at.get(a)!) };
}

function readIes(text: string): PhotometricFile {
  const lines = text.split(/\r\n|\r|\n/);
  const tilt = lines.findIndex((l) => /^\s*TILT\s*=/.test(l));
  if (tilt < 0) fail('V souboru IES chybí řádek TILT.');
  const keyword = (k: string) =>
    lines
      .slice(0, tilt)
      .find((l) => l.trim().toUpperCase().startsWith(`[${k}]`))
      ?.trim()
      .slice(k.length + 2)
      .trim() ?? '';
  const mode = lines[tilt]!.split('=')[1]!.trim().toUpperCase();
  if (mode !== 'NONE' && mode !== 'INCLUDE') fail('Soubor IES odkazuje na jiný soubor náklonu.');
  const numbers = lines
    .slice(tilt + 1)
    .join(' ')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  if (numbers.some((n) => !Number.isFinite(n))) fail('V datech IES je něco jiného než číslo.');
  let at = 0;
  const next = (): number =>
    at < numbers.length ? numbers[at++]! : fail('Data IES končí předčasně.');
  const take = (n: number): number[] => {
    if (!Number.isInteger(n) || n < 1 || n > 2000) fail('Počet úhlů v souboru IES je neplatný.');
    return Array.from({ length: n }, next);
  };
  if (mode === 'INCLUDE') {
    next();
    take(2 * next());
  }
  const lamps = next();
  const lampLumens = next();
  const multiplier = next();
  const vertical = next();
  const horizontal = next();
  const type = next();
  const unit = next() === 1 ? 304.8 : 1000;
  const width = next();
  const length = next();
  next(); // výška svítící plochy
  const factor = next() * next(); // předřadník a prahový součinitel
  const watts = next();
  if (type !== 1) fail('Podporovaná je jen fotometrie IES typu C.');
  const gammaAngles = take(vertical);
  const c = take(horizontal);
  const rows = c.map(() => take(vertical).map((v) => v * multiplier * factor));
  if (!rising(c)) fail('Úhly v souboru nejsou vzestupné.');
  // IES má rovinu 0° podél svítidla, EULUMDAT (a tahle tabulka) napříč
  const table = turn(fullCircle(c, rows));
  // tok svítidla se integruje z křivky: absolutní fotometrie LED má v hlavičce −1
  const lumens = flux(table.cAngles, gammaAngles, table.candelas);
  if (!(lumens > 0) || (lampLumens > 0 && lamps <= 0)) fail('Soubor má nulovou svítivost.');
  // záporný rozměr je kulatá svítící plocha; nahradí ji stejně velký čtverec
  const size = (v: number) => (v < 0 ? (-v * Math.sqrt(Math.PI)) / 2 : v) * unit;
  return check({
    format: 'ies',
    name: keyword('LUMINAIRE') || keyword('LUMCAT'),
    manufacturer: keyword('MANUFAC'),
    lumens: round(lumens),
    watts: watts > 0 ? watts : null,
    ...table,
    gammaAngles,
    candelas: table.candelas.map((r) => r.map((v) => (v * 1000) / lumens)),
    luminous: width !== 0 && length !== 0 ? { lengthMm: size(length), widthMm: size(width) } : null,
  });
}

function readLdt(text: string): PhotometricFile {
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.trim());
  const num = (line: number): number => {
    const v = Number((lines[line - 1] ?? '').replace(',', '.'));
    return lines[line - 1] && Number.isFinite(v)
      ? v
      : fail(`Řádek ${line} souboru LDT není číslo.`);
  };
  if (lines.length < 60) fail('Soubor není IES ani EULUMDAT.');
  const symmetry = num(3);
  const mc = num(4);
  const ng = num(6);
  const sets = num(26);
  if (![0, 1, 2, 3, 4].includes(symmetry) || !(mc >= 1 && mc <= 721) || !(ng >= 2 && ng <= 361))
    fail('Hlavička souboru LDT je neplatná.');
  if (!(sets >= 1 && sets <= 20)) fail('Počet sad zdrojů v souboru LDT je neplatný.');
  const set = (row: number) => num(26 + row * sets + 1);
  const lampLumens = set(2);
  const watts = set(5);
  const angles = 26 + 6 * sets + 10;
  const allC = Array.from({ length: mc }, (_, i) => num(angles + 1 + i));
  const gammaAngles = Array.from({ length: ng }, (_, i) => num(angles + 1 + mc + i));
  const [from, to] =
    symmetry === 0
      ? [1, mc]
      : symmetry === 1
        ? [1, 1]
        : symmetry === 2
          ? [1, mc / 2 + 1]
          : symmetry === 3
            ? [(3 * mc) / 4 + 1, (3 * mc) / 4 + mc / 2 + 1]
            : [1, mc / 4 + 1];
  if (!Number.isInteger(from) || !Number.isInteger(to))
    fail('Počet rovin C nesedí se souměrností.');
  let at = angles + mc + ng;
  const rows = Array.from({ length: to - from + 1 }, () =>
    Array.from({ length: ng }, () => num(++at)),
  );
  // čtení souměrnosti C90–C270 začíná rovinou C270 a jde přes C0 do C90
  const c = rows.map((_, i) => allC[(from - 1 + i) % mc]! + (from - 1 + i >= mc ? 360 : 0));
  const table =
    symmetry === 0
      ? { cAngles: allC, candelas: rows }
      : symmetry === 3
        ? mirror(c, rows)
        : fullCircle(c, rows);
  const lor = num(23) / 100;
  if (!(lor > 0)) fail('Soubor LDT neuvádí účinnost svítidla.');
  const absolute = set(0) < 0; // záporný počet zdrojů = absolutní fotometrie
  // tabulka je v cd na 1000 lm zdrojů; tok svítidla je menší o účinnost
  const perKlm = flux(table.cAngles, gammaAngles, table.candelas) / 1000;
  if (!(perKlm > 0)) fail('Soubor má nulovou svítivost.');
  const length = num(16);
  const width = num(17);
  return check({
    format: 'ldt',
    name: lines[8]!,
    manufacturer: lines[0]!,
    lumens: round(Math.abs(lampLumens) * (absolute ? perKlm : lor)),
    watts: watts > 0 ? watts : null,
    ...table,
    gammaAngles,
    candelas: table.candelas.map((r) => r.map((v) => v / perKlm)),
    luminous:
      length > 0
        ? width > 0
          ? { lengthMm: length, widthMm: width }
          : {
              lengthMm: (length * Math.sqrt(Math.PI)) / 2,
              widthMm: (length * Math.sqrt(Math.PI)) / 2,
            }
        : null,
  });
}

/** Otočí roviny o 90°; rotačně souměrné svítidlo se nemění. */
function turn(t: { cAngles: number[]; candelas: number[][] }) {
  if (t.cAngles.length === 1) return t;
  const rows = t.cAngles
    .map((c, i) => ({ c: (c + 90) % 360, row: t.candelas[i]! }))
    .sort((a, b) => a.c - b.c);
  return { cAngles: rows.map((x) => x.c), candelas: rows.map((x) => x.row) };
}

/** Souměrnost podle roviny C90–C270. */
function mirror(c: number[], rows: number[][]) {
  const at = new Map<number, number[]>();
  c.forEach((a, i) => {
    for (const x of [a, 180 - a]) at.set(((x % 360) + 360) % 360, rows[i]!);
  });
  const cAngles = [...at.keys()].sort((a, b) => a - b);
  return { cAngles, candelas: cAngles.map((a) => at.get(a)!) };
}

/** Tok ze svítivosti, lm; lichoběžníkem po C a přesně po pásech gama. */
export function flux(cAngles: number[], gammaAngles: number[], candelas: number[][]): number {
  const rad = Math.PI / 180;
  const share = cAngles.map((a, i) => {
    if (cAngles.length === 1) return 2 * Math.PI;
    const prev = i === 0 ? cAngles.at(-1)! - 360 : cAngles[i - 1]!;
    const next = i === cAngles.length - 1 ? cAngles[0]! + 360 : cAngles[i + 1]!;
    return ((next - prev) / 2) * rad;
  });
  let total = 0;
  candelas.forEach((row, i) => {
    for (let k = 1; k < gammaAngles.length; k++)
      total +=
        share[i]! *
        ((row[k - 1]! + row[k]!) / 2) *
        (Math.cos(gammaAngles[k - 1]! * rad) - Math.cos(gammaAngles[k]! * rad));
  });
  return total;
}
