/**
 * Čtení souboru DXF (ASCII, R12 až 2018) na záznamy po skupinách kód/hodnota. Význam entit řeší
 * `page.ts`. Vlastní čtečka: dxf-parser nečte šrafy, multičáry, atributy bloků ani kódování.
 */

/** Skupiny záznamu v pořadí souboru; u lomených čar a šraf na pořadí záleží. */
export type DxfGroup = readonly [code: number, value: string];

export interface DxfRecord {
  type: string;
  g: DxfGroup[];
}

export interface DxfLayer {
  name: string;
  color: number;
  trueColor: number | null;
  /** Setiny mm; záporné = výchozí. */
  weight: number;
  lineType: string;
  hidden: boolean;
}

export interface DxfBlock {
  name: string;
  x: number;
  y: number;
  /** Externí výkres (xref), který v souboru není. */
  external: boolean;
  entities: DxfRecord[];
}

export interface DxfFile {
  header: Map<string, string>;
  layers: Map<string, DxfLayer>;
  /** Délky čar a mezer (mezera záporná) v jednotkách výkresu. */
  lineTypes: Map<string, number[]>;
  blocks: Map<string, DxfBlock>;
  entities: DxfRecord[];
  /** Upravené kopie dynamických bloků (*U12) → jméno předlohy. */
  dynamic: Map<string, string>;
}

/** dwg = výkres je DWG, binary = binární DXF, format = není DXF, empty = nic k načtení, size = příliš velký. */
export type DxfErrorCode = 'dwg' | 'binary' | 'format' | 'empty' | 'size';

export class DxfError extends Error {
  constructor(readonly code: DxfErrorCode) {
    super(code);
    this.name = 'DxfError';
  }
}

export const first = (r: DxfRecord, code: number): string | undefined =>
  r.g.find((x) => x[0] === code)?.[1];

export function num(r: DxfRecord, code: number, fallback = 0): number {
  const v = Number.parseFloat(first(r, code) ?? '');
  return Number.isFinite(v) ? v : fallback;
}

/** Názvy vrstev, bloků a typů čar velikost písmen nerozlišují. */
export const nameKey = (s: string) => s.toUpperCase();

const ascii = (bytes: Uint8Array, n: number) =>
  String.fromCharCode(...bytes.subarray(0, Math.min(n, bytes.length)));

export const isDwg = (bytes: Uint8Array) => /^AC\d{4}/.test(ascii(bytes, 6));
const isBinaryDxf = (bytes: Uint8Array) => ascii(bytes, 18) === 'AutoCAD Binary DXF';

/** Soubor vypadá jako DXF: první skupina je `0 SECTION` nebo komentář `999`. */
export const isDxf = (bytes: Uint8Array) =>
  isBinaryDxf(bytes) ||
  /^(\xEF\xBB\xBF)?\s*(0\s*\r?\n\s*SECTION|999\s*\r?\n)/.test(ascii(bytes, 64));

/** Od verze 2007 je DXF v UTF-8, starší v kódové stránce z hlavičky (česky obvykle ANSI_1250). */
function decode(bytes: Uint8Array): string {
  const head = ascii(bytes, 20000);
  const version = /\$ACADVER\s+1\s+AC(\d{4})/.exec(head)?.[1];
  const page = /\$DWGCODEPAGE\s+3\s+(?:ANSI_|CP|DOS)(\d+)/i.exec(head)?.[1];
  if (bytes[0] !== 0xef && (!version || Number(version) < 1021)) {
    try {
      // starší soubory jiných programů bývají v UTF-8 i proti hlavičce
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      try {
        return new TextDecoder(page === '852' ? 'ibm852' : `windows-${page ?? '1250'}`).decode(
          bytes,
        );
      } catch {
        return new TextDecoder('windows-1250').decode(bytes);
      }
    }
  }
  return new TextDecoder().decode(bytes);
}

const unescape = (s: string) =>
  s.replace(/\\U\+([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));

function records(text: string): DxfRecord[] {
  const lines = text.split(/\r\n|\n|\r/);
  const out: DxfRecord[] = [];
  let current: DxfRecord | null = null;
  let embedded = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]);
    if (!Number.isInteger(code) || lines[i]!.trim() === '') throw new DxfError('format');
    const value = lines[i + 1]!;
    if (code === 0) {
      current = { type: value.trim(), g: [] };
      embedded = false;
      out.push(current);
      if (current.type === 'EOF') break;
      continue;
    }
    // vložený objekt opakuje kódy entity s jiným významem
    if (code === 101) embedded = true;
    // rozšířená data se čtou jen u bloků: dynamický blok v nich odkazuje na svou předlohu
    if (!current || embedded || (code >= 999 && current.type !== 'BLOCK_RECORD')) continue;
    current.g.push([code, value.includes('\\U+') ? unescape(value) : value]);
  }
  return out;
}

export function readDxf(bytes: Uint8Array): DxfFile {
  if (isDwg(bytes)) throw new DxfError('dwg');
  if (isBinaryDxf(bytes)) throw new DxfError('binary');
  if (!isDxf(bytes)) throw new DxfError('format');
  const file: DxfFile = {
    header: new Map(),
    layers: new Map(),
    lineTypes: new Map(),
    blocks: new Map(),
    entities: [],
    dynamic: new Map(),
  };
  const handles = new Map<string, string>();
  const copies: { name: string; of: string }[] = [];
  let section = '';
  let block: DxfBlock | null = null;
  for (const r of records(decode(bytes))) {
    if (r.type === 'SECTION') {
      section = first(r, 2)?.trim() ?? '';
      if (section === 'HEADER') {
        let name = '';
        for (const [code, value] of r.g) {
          if (code === 9) name = value.trim();
          else if (name && !file.header.has(name)) file.header.set(name, value.trim());
        }
      }
    } else if (r.type === 'ENDSEC') {
      section = '';
    } else if (section === 'TABLES' && r.type === 'LAYER') {
      const name = first(r, 2)?.trim() ?? '';
      const color = num(r, 62, 7);
      file.layers.set(nameKey(name), {
        name,
        color: Math.abs(color),
        trueColor: first(r, 420) === undefined ? null : num(r, 420),
        weight: num(r, 370, -3),
        lineType: first(r, 6)?.trim() ?? '',
        // vypnutá vrstva má zápornou barvu, zmrazená příznak 1
        hidden: color < 0 || (num(r, 70) & 1) === 1,
      });
    } else if (section === 'TABLES' && r.type === 'BLOCK_RECORD') {
      const name = first(r, 2)?.trim() ?? '';
      handles.set(nameKey(first(r, 5)?.trim() ?? ''), name);
      const tag = r.g.findIndex((x) => x[0] === 1001 && x[1].trim() === 'AcDbBlockRepBTag');
      const of = tag < 0 ? undefined : r.g.slice(tag).find((x) => x[0] === 1005)?.[1];
      if (of) copies.push({ name, of: nameKey(of.trim()) });
    } else if (section === 'TABLES' && r.type === 'LTYPE') {
      file.lineTypes.set(
        nameKey(first(r, 2)?.trim() ?? ''),
        r.g.filter((x) => x[0] === 49).map((x) => Number.parseFloat(x[1]) || 0),
      );
    } else if (section === 'BLOCKS') {
      if (r.type === 'BLOCK') {
        block = {
          name: first(r, 2)?.trim() ?? '',
          x: num(r, 10),
          y: num(r, 20),
          external: (num(r, 70) & 4) === 4,
          entities: [],
        };
        file.blocks.set(nameKey(block.name), block);
      } else if (r.type === 'ENDBLK') block = null;
      else block?.entities.push(r);
    } else if (section === 'ENTITIES') file.entities.push(r);
  }
  for (const c of copies) {
    const of = handles.get(c.of);
    if (of) file.dynamic.set(nameKey(c.name), of);
  }
  return file;
}
