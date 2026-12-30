import {
  ALARM_SENSORS,
  type AlarmSensor,
  CATALOG_CATEGORIES,
  CIRCUIT_KINDS,
  type CatalogItem,
  type CatalogItemInput,
  MOUNTINGS,
  catalogItemSchema,
} from './schema';

/** Chyba importu CSV: řádek souboru (od 1, hlavička = 1), sloupec a důvod. */
export interface CsvImportError {
  line: number;
  column: string | null;
  message: string;
}

export interface CsvImportResult {
  items: CatalogItem[];
  errors: CsvImportError[];
}

/**
 * Rozdělí CSV na řádky a pole (RFC 4180: uvozovky, zdvojené uvozovky, konce řádků v poli).
 * Vrací řádky s číslem řádku souboru, kde záznam začíná.
 */
export function parseCsv(text: string, delimiter: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      cells.push(cell);
      rows.push({ line: rowLine, cells });
      cells = [];
      cell = '';
      line++;
      rowLine = line;
    } else cell += ch;
  }
  if (cell !== '' || cells.length > 0) {
    cells.push(cell);
    rows.push({ line: rowLine, cells });
  }
  return rows.filter((r) => r.cells.some((c) => c.trim() !== ''));
}

/** Oddělovač podle hlavičky: středník (český Excel), jinak čárka nebo tabulátor. */
export function detectDelimiter(headerLine: string): string {
  const count = (d: string) => headerLine.split(d).length - 1;
  const candidates = [';', ',', '\t'].map((d) => [d, count(d)] as const);
  candidates.sort((a, b) => b[1] - a[1]);
  return candidates[0]![1] > 0 ? candidates[0]![0] : ';';
}

/**
 * Tabulka z cizího CSV: pořadí řádků souhlasí se souborem. Starší české programy ukládají
 * windows-1250, které se pozná podle neplatného UTF-8.
 */
export function readCsvTable(bytes: Uint8Array): string[][] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1250').decode(bytes);
  }
  const lines = text
    .split(/\r?\n/, 40)
    .filter((l) => l.trim())
    .slice(0, 20);
  // čárka bývá i v částkách a názvech, proto až poslední
  const delimiter =
    [';', '\t', ','].find((d) => lines.filter((l) => l.includes(d)).length * 2 >= lines.length) ??
    ';';
  const rows: string[][] = [];
  for (const { line, cells } of parseCsv(text, delimiter)) {
    while (rows.length < line - 1) rows.push([]);
    rows.push(cells);
  }
  return rows;
}

type Field =
  | 'code'
  | 'category'
  | 'manufacturer'
  | 'series'
  | 'name'
  | 'orderCode'
  | 'priceCzk'
  | 'mounting'
  | 'defaultHeightMm'
  | 'frameSlots'
  | 'boxType'
  | 'powerW'
  | 'phases'
  | 'circuitKind'
  | 'ownCircuit'
  | 'rcdRequired'
  | 'busCurrentMa'
  | 'channels'
  | 'tp1'
  | 'dataPorts'
  | 'coaxPorts'
  | 'poeW'
  | 'speedMbps'
  | 'ezsBus'
  | 'alarmSensor'
  | 'alarmWireless'
  | 'alarmInputs'
  | 'alarmStandbyMa'
  | 'alarmMa'
  | 'defaultCable'
  | 'datasheetUrl';

/** Hlavičky sloupců: anglický klíč a české názvy (bez ohledu na velikost písmen). */
const HEADERS: Record<Field, string[]> = {
  code: ['code', 'kód', 'kod'],
  category: ['category', 'kategorie'],
  manufacturer: ['manufacturer', 'výrobce', 'vyrobce'],
  series: ['series', 'řada', 'rada'],
  name: ['name', 'název', 'nazev'],
  orderCode: ['ordercode', 'objednací kód', 'objednaci kod'],
  priceCzk: ['priceczk', 'cena', 'cena kč', 'cena czk'],
  mounting: ['mounting', 'montáž', 'montaz'],
  defaultHeightMm: ['defaultheightmm', 'výška', 'vyska', 'výška mm'],
  frameSlots: ['frameslots', 'místa v rámečku', 'mista v ramecku'],
  boxType: ['boxtype', 'krabice'],
  powerW: ['powerw', 'příkon', 'prikon', 'příkon w'],
  phases: ['phases', 'fáze', 'faze'],
  circuitKind: ['circuitkind', 'druh obvodu'],
  ownCircuit: ['owncircuit', 'vlastní obvod', 'vlastni obvod'],
  rcdRequired: ['rcdrequired', 'chránič', 'chranic'],
  busCurrentMa: ['buscurrentma', 'odběr knx', 'odber knx', 'odběr ma'],
  channels: ['channels', 'kanály', 'kanaly'],
  tp1: ['tp1', 'typ tp1', 'tp1 typ'],
  dataPorts: ['dataports', 'datové porty', 'datove porty', 'rj45'],
  coaxPorts: ['coaxports', 'koaxiální porty', 'koaxialni porty', 'koax'],
  speedMbps: ['speedmbps', 'rychlost mb/s', 'rychlost portu'],
  poeW: ['poew', 'poe', 'odběr poe', 'odber poe', 'poe w'],
  ezsBus: ['ezsbus', 'sběrnice ezs', 'sbernice ezs'],
  alarmSensor: ['alarmsensor', 'čidlo ezs', 'cidlo ezs'],
  alarmWireless: ['alarmwireless', 'bezdrátové ezs', 'bezdratove ezs'],
  alarmInputs: ['alarminputs', 'vstupy ezs'],
  alarmStandbyMa: ['alarmstandbyma', 'klidový odběr ma', 'klidovy odber ma'],
  alarmMa: ['alarmma', 'odběr při poplachu ma', 'odber pri poplachu ma'],
  defaultCable: ['defaultcable', 'kabel', 'výchozí kabel'],
  datasheetUrl: ['datasheeturl', 'datasheet', 'katalogový list'],
};

const REQUIRED: Field[] = ['code', 'category', 'name', 'mounting'];

const CATEGORY_ALIASES: Record<string, (typeof CATALOG_CATEGORIES)[number]> = {
  zásuvka: 'socket',
  'zásuvka 400 v': 'socket400',
  'pevný přívod': 'fixedOutlet',
  vypínač: 'switch',
  'knx tlačítko': 'knxPushbutton',
  svítidlo: 'luminaire',
  žaluzie: 'blind',
  'okenní kontakt': 'windowContact',
  'senzor knx': 'knxSensor',
  'knx modul': 'knxModule',
  rozvaděč: 'panel',
  ostatní: 'other',
  'datová zásuvka': 'dataOutlet',
  'tv zásuvka': 'tvOutlet',
  'wi-fi ap': 'wifiAp',
  'přístupový bod': 'wifiAp',
  kamera: 'camera',
  'ezs detektor': 'ezsDetector',
  'pohybové čidlo ezs': 'ezsDetector',
  'magnetický kontakt': 'ezsContact',
  'klávesnice ezs': 'ezsKeypad',
  siréna: 'ezsSiren',
  'ústředna ezs': 'alarmPanel',
  'expandér ezs': 'alarmPanel',
  'datový rozvaděč': 'rack',
};
const SENSOR_ALIASES: Record<string, AlarmSensor> = {
  kontakt: 'contact',
  pohyb: 'motion',
  kombinované: 'combined',
  sklo: 'glass',
  kouř: 'smoke',
  co: 'co',
  zaplavení: 'flood',
};
const MOUNTING_ALIASES: Record<string, (typeof MOUNTINGS)[number]> = {
  stěna: 'wall',
  strop: 'ceiling',
  podlaha: 'floor',
  'din lišta': 'din',
};

class CellError extends Error {}

const norm = (s: string) => s.trim().toLowerCase();

function num(v: string): number | null {
  const s = v.replace(/[\s\u00a0]/g, '').replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new CellError(`„${v}“ není číslo.`);
  return n;
}

function bool(v: string): boolean | null {
  const s = norm(v);
  if (s === '') return null;
  if (['ano', 'true', '1', 'yes', 'a'].includes(s)) return true;
  if (['ne', 'false', '0', 'no', 'n'].includes(s)) return false;
  throw new CellError(`„${v}“ není ano/ne.`);
}

function oneOf<T extends string>(v: string, values: readonly T[], aliases: Record<string, T>): T {
  const s = norm(v);
  const direct = values.find((x) => x.toLowerCase() === s);
  const hit = direct ?? aliases[s];
  if (!hit) throw new CellError(`„${v}“ není povolená hodnota.`);
  return hit;
}

/**
 * Import vlastních katalogových položek z CSV (M2 C2). Oddělovač středník, čárka nebo tabulátor,
 * UTF-8 i s BOM, česká desetinná čárka. Chybný řádek se přeskočí a nahlásí, ostatní projdou.
 */
export function importCatalogCsv(text: string): CsvImportResult {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const rows = parseCsv(clean, detectDelimiter(firstLine));
  const errors: CsvImportError[] = [];
  const header = rows.shift();
  if (!header)
    return { items: [], errors: [{ line: 1, column: null, message: 'Soubor je prázdný.' }] };

  const col = new Map<Field, number>();
  header.cells.forEach((h, i) => {
    const key = norm(h);
    const field = (Object.keys(HEADERS) as Field[]).find((f) => HEADERS[f].includes(key));
    if (field && !col.has(field)) col.set(field, i);
  });
  const missing = REQUIRED.filter((f) => !col.has(f));
  if (missing.length > 0) {
    return {
      items: [],
      errors: missing.map((f) => ({ line: 1, column: f, message: 'Chybí povinný sloupec.' })),
    };
  }

  const items: CatalogItem[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const get = (f: Field) => {
      const i = col.get(f);
      return i === undefined ? '' : (row.cells[i] ?? '').trim();
    };
    const at: { field: Field | null } = { field: null };
    const read = <T>(f: Field, fn: (v: string) => T): T => {
      at.field = f;
      return fn(get(f));
    };
    try {
      const text = (f: Field) => read(f, (v) => (v === '' ? null : v));
      const electricalFields: Field[] = [
        'powerW',
        'phases',
        'circuitKind',
        'ownCircuit',
        'rcdRequired',
      ];
      const knxFields: Field[] = ['busCurrentMa', 'channels', 'tp1'];
      const phases = read('phases', num);
      if (phases !== null && phases !== 1 && phases !== 3)
        throw new CellError('Fáze jsou 1 nebo 3.');
      const circuitKind = read('circuitKind', (v) =>
        v === '' ? null : oneOf(v, CIRCUIT_KINDS, {}),
      );
      const defaultCable = text('defaultCable');
      const hasElectrical = electricalFields.some((f) => get(f) !== '');
      const hasKnx = knxFields.some((f) => get(f) !== '');
      const alarmFields: Field[] = [
        'alarmSensor',
        'alarmWireless',
        'alarmInputs',
        'alarmStandbyMa',
        'alarmMa',
      ];
      const lvFields: Field[] = [
        'dataPorts',
        'coaxPorts',
        'poeW',
        'speedMbps',
        'ezsBus',
        ...alarmFields,
      ];
      const isUnit = /^(ústředna|expandér) ezs$/i.test(get('category'));
      const hasLv = isUnit || lvFields.some((f) => get(f) !== '');
      const dataPorts = read('dataPorts', num);
      const coaxPorts = read('coaxPorts', num);
      const speedMbps = read('speedMbps', num);
      const ezsBus = read('ezsBus', bool);
      const sensor = read('alarmSensor', (v) =>
        v === '' ? null : oneOf(v, ALARM_SENSORS, SENSOR_ALIASES),
      );
      const wireless = read('alarmWireless', bool);
      const inputs = read('alarmInputs', num);
      const standbyMa = read('alarmStandbyMa', num);
      const alarmMa = read('alarmMa', num);
      const isAlarm = isUnit || alarmFields.some((f) => get(f) !== '');
      const input: CatalogItemInput = {
        code: get('code'),
        category: read('category', (v) => oneOf(v, CATALOG_CATEGORIES, CATEGORY_ALIASES)),
        manufacturer: text('manufacturer'),
        series: text('series'),
        name: get('name'),
        orderCode: text('orderCode'),
        priceCzk: read('priceCzk', num),
        mounting: read('mounting', (v) => oneOf(v, MOUNTINGS, MOUNTING_ALIASES)),
        defaultHeightMm: read('defaultHeightMm', num),
        frameSlots: read('frameSlots', num) ?? 1,
        boxType: text('boxType'),
        electrical: hasElectrical
          ? {
              powerW: read('powerW', num),
              phases: phases as 1 | 3 | null,
              circuitKind,
              ownCircuit: read('ownCircuit', bool),
              rcdRequired: read('rcdRequired', bool),
            }
          : null,
        knx: hasKnx
          ? {
              busCurrentMa: read('busCurrentMa', num),
              channels: read('channels', num),
              tp1: read('tp1', (v) => {
                const t = v.replace(/^tp1-?/i, '');
                if (t === '') return null;
                if (t !== '64' && t !== '256') throw new CellError('Typ TP1 je 64 nebo 256.');
                return t;
              }),
            }
          : null,
        lowVoltage: hasLv
          ? {
              dataPorts,
              coaxPorts,
              poeW: read('poeW', num),
              ...(speedMbps === null ? {} : { speedMbps }),
              ezsBus,
              ...(isAlarm && {
                alarm: {
                  ...(sensor && { sensor }),
                  ...(wireless !== null && { wireless }),
                  ...(isUnit && {
                    unit: /^e/i.test(get('category')) ? ('expander' as const) : ('panel' as const),
                  }),
                  ...(inputs !== null && { inputs }),
                  ...(standbyMa !== null && { standbyMa }),
                  ...(alarmMa !== null && { alarmMa }),
                },
              }),
            }
          : null,
        ports: [
          ...(hasElectrical
            ? [
                {
                  type: 'power' as const,
                  cores: null,
                  cableTypes: defaultCable ? [defaultCable] : [],
                },
              ]
            : []),
          ...(hasKnx ? [{ type: 'knx' as const, cores: null, cableTypes: [] }] : []),
          ...Array.from({ length: dataPorts ?? 0 }, () => ({
            type: 'data' as const,
            cores: null,
            cableTypes: [],
          })),
          ...Array.from({ length: coaxPorts ?? 0 }, () => ({
            type: 'coax' as const,
            cores: null,
            cableTypes: [],
          })),
          ...(ezsBus !== null || (isAlarm && !wireless)
            ? [{ type: 'alarm' as const, cores: null, cableTypes: [] }]
            : []),
        ],
        defaultCable,
        datasheetUrl: text('datasheetUrl'),
      };
      at.field = null;
      const parsed = catalogItemSchema.safeParse(input);
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        errors.push({
          line: row.line,
          column: String(issue.path[0] ?? '') || null,
          message: issue.message,
        });
        continue;
      }
      if (seen.has(parsed.data.code)) {
        errors.push({
          line: row.line,
          column: 'code',
          message: `Kód ${parsed.data.code} je v souboru dvakrát.`,
        });
        continue;
      }
      seen.add(parsed.data.code);
      items.push(parsed.data);
    } catch (e) {
      if (!(e instanceof CellError)) throw e;
      errors.push({ line: row.line, column: at.field, message: e.message });
    }
  }
  return { items, errors };
}
