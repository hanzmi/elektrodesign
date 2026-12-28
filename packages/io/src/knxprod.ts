import { strFromU8, unzipSync } from 'fflate';
import { type XmlElement, KnxprojError, parseXml } from './knxproj';

/**
 * Čtení databáze výrobků KNX (.knxprod): výrobky, jejich aplikační programy a komunikační
 * objekty. Parametry nečte, takže neví, které objekty jsou při daném nastavení opravdu vidět.
 */

export type KnxprodErrorCode = 'not-zip' | 'not-knxprod' | 'invalid-xml' | 'missing-program';

export class KnxprodError extends Error {
  override readonly name = 'KnxprodError';
  constructor(
    readonly code: KnxprodErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export interface KnxProduct {
  id: string;
  manufacturer: string;
  name: string;
  orderNumber: string;
  /** Odběr ze sběrnice, mA; null = v databázi není. */
  busCurrentMa: number | null;
  /** Aplikační programy, které k výrobku patří. */
  programIds: string[];
}

export interface KnxObjectFlags {
  communication: boolean;
  read: boolean;
  write: boolean;
  transmit: boolean;
}

/** Komunikační objekt v jedné z podob, které mu parametry dovolí. */
export interface KnxObject {
  /** Číslo objektu; v modulu platí jen uvnitř modulu. */
  number: number;
  name: string;
  functionText: string;
  /** Velikost v bitech; null = neuvedená nebo proměnná. */
  bits: number | null;
  /** Datové typy „1.001“ (podtyp) nebo „1“ (hlavní typ). */
  dpts: string[];
  flags: KnxObjectFlags;
  /** Modul, který se může v programu opakovat. */
  module: string | null;
}

export interface KnxProgram {
  id: string;
  name: string;
  number: number | null;
  version: number | null;
  mask: string;
  objects: KnxObject[];
}

export interface KnxProductFile {
  products: KnxProduct[];
  /** Přečte program až na vyžádání; databáze jich může mít mnoho. */
  program(id: string): KnxProgram;
}

function* descendants(el: XmlElement, name: string): Generator<XmlElement> {
  for (const c of el.children) {
    if (c.name === name) yield c;
    yield* descendants(c, name);
  }
}

function xml(data: Uint8Array): XmlElement {
  try {
    return parseXml(strFromU8(data));
  } catch (cause) {
    if (cause instanceof KnxprojError) throw new KnxprodError('invalid-xml', cause.message);
    throw cause;
  }
}

const numberOr = (raw: string | undefined): number | null => {
  const n = raw?.trim() ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** „1 Bit“, „2 Bytes“ → bity; ostatní zápisy (LegacyVarData) null. */
function bitsOf(raw: string | undefined): number | null {
  const m = /^(\d+) (Bit|Byte)s?$/.exec(raw?.trim() ?? '');
  return m ? Number(m[1]) * (m[2] === 'Byte' ? 8 : 1) : null;
}

function dptsOf(raw: string | undefined): string[] {
  const out = new Set<string>();
  for (const part of (raw ?? '').split(/\s+/)) {
    const m = /^(?:DPST-(\d+)-(\d+)|DPT-(\d+))$/.exec(part);
    if (m) out.add(m[3] ?? `${m[1]}.${m[2]!.padStart(3, '0')}`);
  }
  return [...out];
}

function objectOf(attrs: Record<string, string>, module: string | null): KnxObject | null {
  const number = numberOr(attrs['Number']);
  if (number === null) return null;
  const on = (flag: string) => attrs[flag] === 'Enabled';
  return {
    number,
    name: attrs['Text'] || attrs['Name'] || '',
    functionText: attrs['FunctionText'] ?? '',
    bits: bitsOf(attrs['ObjectSize']),
    dpts: dptsOf(attrs['DatapointType']),
    flags: {
      communication: on('CommunicationFlag'),
      read: on('ReadFlag'),
      write: on('WriteFlag'),
      transmit: on('TransmitFlag'),
    },
    module,
  };
}

function readProgram(el: XmlElement): KnxProgram {
  const moduleOf = new Map<XmlElement, string>();
  for (const def of descendants(el, 'ModuleDef'))
    for (const kind of ['ComObject', 'ComObjectRef'])
      for (const o of descendants(def, kind)) moduleOf.set(o, def.attrs['Id'] ?? '');

  const base = new Map<string, XmlElement>();
  for (const o of descendants(el, 'ComObject')) base.set(o.attrs['Id'] ?? '', o);
  const variants: { attrs: Record<string, string>; module: string | null }[] = [];
  const referenced = new Set<string>();
  // odkaz přebírá vlastnosti objektu a prázdné hodnoty nic nepřepisují
  for (const ref of descendants(el, 'ComObjectRef')) {
    const id = ref.attrs['RefId'] ?? '';
    const object = base.get(id);
    if (!object) continue;
    referenced.add(id);
    const own = Object.fromEntries(Object.entries(ref.attrs).filter(([, v]) => v !== ''));
    variants.push({ attrs: { ...object.attrs, ...own }, module: moduleOf.get(object) ?? null });
  }
  for (const [id, o] of base)
    if (!referenced.has(id)) variants.push({ attrs: o.attrs, module: moduleOf.get(o) ?? null });

  const objects = new Map<string, KnxObject>();
  for (const v of variants) {
    const o = objectOf(v.attrs, v.module);
    if (o) objects.set(JSON.stringify(o), o);
  }
  return {
    id: el.attrs['Id'] ?? '',
    name: el.attrs['Name'] ?? '',
    number: numberOr(el.attrs['ApplicationNumber']),
    version: numberOr(el.attrs['ApplicationVersion']),
    mask: el.attrs['MaskVersion'] ?? '',
    objects: [...objects.values()].sort(
      (a, b) => (a.module ?? '').localeCompare(b.module ?? '') || a.number - b.number,
    ),
  };
}

const HARDWARE = /^(M-[^/]+)\/Hardware\.xml$/;
const PROGRAM = /^M-[^/]+\/(M-[^/]+_A-[^/]+)\.xml$/;

export function readKnxprod(bytes: Uint8Array): KnxProductFile {
  let files: Record<string, Uint8Array>;
  try {
    // obrázky a pluginy výrobce se vůbec nerozbalují
    files = unzipSync(bytes, {
      filter: (f) => f.name === 'knx_master.xml' || HARDWARE.test(f.name) || PROGRAM.test(f.name),
    });
  } catch (cause) {
    throw new KnxprodError('not-zip', 'Soubor není archiv ZIP.', { cause });
  }
  const names = new Map<string, string>();
  const master = files['knx_master.xml'];
  if (master)
    for (const m of descendants(xml(master), 'Manufacturer'))
      names.set(m.attrs['Id'] ?? '', m.attrs['Name'] ?? '');

  const products: KnxProduct[] = [];
  for (const [path, data] of Object.entries(files)) {
    const manufacturerId = HARDWARE.exec(path)?.[1];
    if (!manufacturerId) continue;
    for (const hw of descendants(xml(data), 'Hardware')) {
      const programIds = [...descendants(hw, 'ApplicationProgramRef')]
        .map((r) => r.attrs['RefId'] ?? '')
        .filter(Boolean);
      for (const list of hw.children.filter((c) => c.name === 'Products'))
        for (const product of list.children.filter((c) => c.name === 'Product'))
          products.push({
            id: product.attrs['Id'] ?? '',
            manufacturer: names.get(manufacturerId) || manufacturerId,
            name: product.attrs['Text'] || hw.attrs['Name'] || '',
            orderNumber: product.attrs['OrderNumber'] ?? '',
            busCurrentMa: numberOr(hw.attrs['BusCurrent']),
            programIds: [...new Set(programIds)],
          });
    }
  }
  if (products.length === 0)
    throw new KnxprodError('not-knxprod', 'V souboru není žádný výrobek KNX.');

  const paths = new Map<string, string>();
  for (const path of Object.keys(files)) {
    const id = PROGRAM.exec(path)?.[1];
    if (id) paths.set(id, path);
  }
  const cache = new Map<string, KnxProgram>();
  return {
    products: products.sort((a, b) => a.name.localeCompare(b.name, 'cs')),
    program(id) {
      const known = cache.get(id);
      if (known) return known;
      const path = paths.get(id);
      const el = path
        ? [...descendants(xml(files[path]!), 'ApplicationProgram')].find(
            (x) => x.attrs['Id'] === id,
          )
        : undefined;
      if (!el) throw new KnxprodError('missing-program', `Program ${id} v souboru chybí.`);
      const program = readProgram(el);
      cache.set(id, program);
      return program;
    },
  };
}
