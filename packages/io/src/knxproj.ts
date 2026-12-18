import { strFromU8, unzipSync } from 'fflate';

/**
 * Čtení projektu ETS5/ETS6 (.knxproj) pro synchronizaci zpět (M8e). Bere jen to, co návrh
 * porovnává: linie, zařízení s fyzickou adresou a skupinové adresy. Parametry zařízení
 * nečte. Chráněné projekty (vnitřní archiv šifrovaný heslem) a ETS4 odmítne kódem chyby.
 */

export type KnxprojErrorCode =
  'not-zip' | 'not-knxproj' | 'protected' | 'unsupported-version' | 'invalid-xml';

export class KnxprojError extends Error {
  override readonly name = 'KnxprojError';
  constructor(
    readonly code: KnxprojErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export interface EtsLine {
  area: number;
  line: number;
  name: string;
}

export interface EtsDevice {
  /** Fyzická adresa „oblast.linie.zařízení“. */
  address: string;
  /** Název z ETS; prázdný nahradí název výrobku. */
  name: string;
  description: string;
  /** Nejbližší pojmenovaný prostor z Budov ETS (místnost, rozvaděč), jinak null. */
  room: string | null;
  /** Skupinové adresy navázané na komunikační objekty, seřazené. */
  groupAddresses: string[];
}

export interface EtsGroupAddress {
  /** „H/S/P“. */
  address: string;
  name: string;
  /** Datový typ „1.001“ (podtyp) nebo „1“ (hlavní typ); null = nezadaný. */
  dpt: string | null;
}

export type EtsWarning = { code: 'deviceWithoutAddress'; name: string };

export interface EtsProject {
  schema: number;
  name: string;
  lines: EtsLine[];
  devices: EtsDevice[];
  groupAddresses: EtsGroupAddress[];
  warnings: EtsWarning[];
}

// ---------------------------------------------------------------- XML

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

const TAG = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Malá čtečka XML: elementy a atributy, text mimo atributy zahodí. ETS jiné nepotřebuje. */
export function parseXml(xml: string): XmlElement {
  const root: XmlElement = { name: '#root', attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;
    if (xml.startsWith('<?', lt)) i = end(xml, '?>', lt);
    else if (xml.startsWith('<!--', lt)) i = end(xml, '-->', lt);
    else if (xml.startsWith('<![CDATA[', lt)) i = end(xml, ']]>', lt);
    else if (xml.startsWith('<!', lt)) i = end(xml, '>', lt);
    else {
      TAG.lastIndex = lt;
      const m = TAG.exec(xml);
      if (!m) throw new KnxprojError('invalid-xml', `Neplatný element na pozici ${lt}.`);
      const [, close, name, rawAttrs, selfClose] = m as unknown as [
        string,
        string,
        string,
        string,
        string,
      ];
      i = TAG.lastIndex;
      const top = stack[stack.length - 1]!;
      if (close) {
        if (top.name !== name || stack.length === 1)
          throw new KnxprojError('invalid-xml', `Neočekávané </${name}>.`);
        stack.pop();
        continue;
      }
      const attrs: Record<string, string> = {};
      for (const a of rawAttrs.matchAll(ATTR)) attrs[a[1]!] = decode(a[2] ?? a[3] ?? '');
      const el: XmlElement = { name, attrs, children: [] };
      top.children.push(el);
      if (!selfClose) stack.push(el);
    }
  }
  if (stack.length !== 1) throw new KnxprojError('invalid-xml', 'Neuzavřený element.');
  const first = root.children[0];
  if (!first) throw new KnxprojError('invalid-xml', 'Prázdné XML.');
  return first;
}

function end(xml: string, token: string, from: number): number {
  const at = xml.indexOf(token, from);
  if (at < 0) throw new KnxprojError('invalid-xml', 'Neuzavřená deklarace nebo komentář.');
  return at + token.length;
}

const child = (el: XmlElement | undefined, name: string) =>
  el?.children.find((c) => c.name === name);
const childrenOf = (el: XmlElement | undefined, name: string) =>
  el?.children.filter((c) => c.name === name) ?? [];

function* descendants(el: XmlElement, name: string): Generator<XmlElement> {
  for (const c of el.children) {
    if (c.name === name) yield c;
    yield* descendants(c, name);
  }
}

// ---------------------------------------------------------------- převody

/** Číslo skupinové adresy z ETS (0–65535) nebo „H/S/P“ → „H/S/P“; null = neplatné. */
export function etsGroupAddress(raw: string): string | null {
  const s = raw.trim();
  if (/^\d+\/\d+\/\d+$/.test(s)) return s;
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (n > 0xffff) return null;
  return `${n >> 11}/${(n >> 8) & 7}/${n & 255}`;
}

/** „DPST-1-1“ → „1.001“, „DPT-1“ → „1“; víc typů → první. */
function etsDpt(raw: string | undefined): string | null {
  const first = raw?.trim().split(/\s+/)[0];
  if (!first) return null;
  const sub = /^DPST-(\d+)-(\d+)$/.exec(first);
  if (sub) return `${sub[1]}.${sub[2]!.padStart(3, '0')}`;
  const main = /^DPT-(\d+)$/.exec(first);
  return main ? main[1]! : null;
}

// ---------------------------------------------------------------- archiv

/** ETS5 a novější (schéma 12+); ETS4 má schéma do 11 a jiné soubory. */
const MIN_SCHEMA = 12;

export function readKnxproj(bytes: Uint8Array): EtsProject {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch (cause) {
    throw new KnxprojError('not-zip', 'Soubor není archiv ZIP.', { cause });
  }
  const text = (path: string) => {
    const f = files[path];
    return f ? strFromU8(f) : null;
  };
  const master = text('knx_master.xml');
  const signature = Object.keys(files).find((f) => /^P-[^/]+\.signature$/.test(f));
  if (!master || !signature) throw new KnxprojError('not-knxproj', 'Soubor není projekt ETS.');
  const projectId = signature.slice(0, -'.signature'.length);

  const ns = /xmlns="[^"]*\/(\d+)"/.exec(master);
  const schema = ns ? Number(ns[1]) : 0;
  if (schema < MIN_SCHEMA)
    throw new KnxprojError('unsupported-version', `Schéma ${schema || '?'} (ETS4) neumím číst.`);

  const zero = text(`${projectId}/0.xml`);
  if (!zero) {
    if (files[`${projectId}.zip`])
      throw new KnxprojError('protected', 'Projekt je chráněný heslem.');
    throw new KnxprojError('not-knxproj', 'V archivu chybí data projektu.');
  }

  const info = text(`${projectId}/project.xml`);
  const name =
    (info && child(child(parseXml(info), 'Project'), 'ProjectInformation')?.attrs['Name']) ?? '';

  const products = new Map<string, string>();
  for (const [path, data] of Object.entries(files)) {
    if (!/^M-[^/]+\/Hardware\.xml$/.test(path)) continue;
    for (const p of descendants(parseXml(strFromU8(data)), 'Product'))
      if (p.attrs['Id'] && p.attrs['Text']) products.set(p.attrs['Id'], p.attrs['Text']);
  }

  const installation = child(
    child(child(parseXml(zero), 'Project'), 'Installations'),
    'Installation',
  );
  return { schema, name, ...readInstallation(installation, products) };
}

function readInstallation(
  inst: XmlElement | undefined,
  products: Map<string, string>,
): Omit<EtsProject, 'schema' | 'name'> {
  const warnings: EtsWarning[] = [];

  // skupinové adresy podle Id (ETS6 odkazuje i zkráceně „GA-1“)
  const gaById = new Map<string, string>();
  const groupAddresses: EtsGroupAddress[] = [];
  const gaRoot = child(inst, 'GroupAddresses');
  if (gaRoot) {
    for (const ga of descendants(gaRoot, 'GroupAddress')) {
      const address = etsGroupAddress(ga.attrs['Address'] ?? '');
      if (!address) continue;
      const id = ga.attrs['Id'] ?? '';
      gaById.set(id, address);
      gaById.set(id.slice(id.lastIndexOf('_') + 1), address);
      groupAddresses.push({
        address,
        name: ga.attrs['Name'] ?? '',
        dpt: etsDpt(ga.attrs['DatapointType']),
      });
    }
  }

  // místnosti: nejbližší pojmenovaný prostor nad odkazem na zařízení
  const roomOf = new Map<string, string>();
  const walkSpaces = (el: XmlElement, room: string | null) => {
    for (const c of el.children) {
      if (c.name === 'Space') walkSpaces(c, c.attrs['Name'] || room);
      else if (c.name === 'DeviceInstanceRef' && room && c.attrs['RefId'])
        roomOf.set(c.attrs['RefId'], room);
    }
  };
  const locations = child(inst, 'Locations');
  if (locations) walkSpaces(locations, null);

  const lines: EtsLine[] = [];
  const devices: EtsDevice[] = [];
  for (const area of childrenOf(child(inst, 'Topology'), 'Area')) {
    const a = Number(area.attrs['Address']);
    for (const line of childrenOf(area, 'Line')) {
      const l = Number(line.attrs['Address']);
      if (!Number.isInteger(a) || !Number.isInteger(l)) continue;
      lines.push({ area: a, line: l, name: line.attrs['Name'] ?? '' });
      for (const dev of descendants(line, 'DeviceInstance')) {
        const name =
          dev.attrs['Name'] ||
          products.get(dev.attrs['ProductRefId'] ?? '') ||
          dev.attrs['ProductRefId'] ||
          '';
        const index = dev.attrs['Address'];
        if (index === undefined || !/^\d+$/.test(index)) {
          warnings.push({ code: 'deviceWithoutAddress', name });
          continue;
        }
        const linked = new Set<string>();
        for (const ref of descendants(dev, 'ComObjectInstanceRef')) {
          for (const id of (ref.attrs['Links'] ?? '').split(/\s+/)) {
            const ga = id && gaById.get(id);
            if (ga) linked.add(ga);
          }
        }
        for (const tag of ['Send', 'Receive']) {
          for (const c of descendants(dev, tag)) {
            const ga = gaById.get(c.attrs['GroupAddressRefId'] ?? '');
            if (ga) linked.add(ga);
          }
        }
        devices.push({
          address: `${a}.${l}.${index}`,
          name,
          description: dev.attrs['Description'] ?? '',
          room: roomOf.get(dev.attrs['Id'] ?? '') ?? null,
          groupAddresses: [...linked].sort(compareGroupAddress),
        });
      }
    }
  }
  return { lines, devices, groupAddresses, warnings };
}

function compareGroupAddress(x: string, y: string): number {
  const a = x.split('/').map(Number);
  const b = y.split('/').map(Number);
  return a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
}
