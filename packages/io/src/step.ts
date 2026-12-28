/** Soubor STEP (ISO 10303-21): čtení a zápis bez knihovny. */
export class StepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StepError';
  }
}
export interface StepRef {
  ref: number;
}
export interface StepEnum {
  enum: string;
}
export interface StepTyped {
  type: string;
  args: StepValue[];
}
/** Celé číslo; samotné číslo se zapíše jako REAL. */
export interface StepInt {
  int: number;
}
/** Hodnota odvozená podtypem, v souboru `*`. */
export const DERIVED = { derived: true } as const;
export type StepValue =
  null | number | StepInt | typeof DERIVED | string | StepRef | StepEnum | StepTyped | StepValue[];
export interface StepEntity {
  id: number;
  type: string;
  args: StepValue[];
}
export interface StepFile {
  schema: string;
  entities: Map<number, StepEntity>;
}

const TOKEN =
  /\s+|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"[0-9A-Fa-f]*"|#\d+|\.[A-Za-z_][A-Za-z0-9_]*\.|[+-]?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|[A-Za-z_!][A-Za-z0-9_-]*|[(),;=$*]/y;

export function decodeStepText(raw: string): string {
  return raw
    .replace(/''/g, "'")
    .replace(/\\X2\\([0-9A-Fa-f]*)\\X0\\/g, (_, hex: string) =>
      (hex.match(/.{4}/g) ?? []).map((h) => String.fromCharCode(parseInt(h, 16))).join(''),
    )
    .replace(/\\X4\\([0-9A-Fa-f]*)\\X0\\/g, (_, hex: string) =>
      (hex.match(/.{8}/g) ?? [])
        .map((h) => {
          const c = parseInt(h, 16);
          return c <= 0x10ffff ? String.fromCodePoint(c) : '';
        })
        .join(''),
    )
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128))
    .replace(/\\P[A-I]\\/g, '')
    .replace(/\\\\/g, '\\');
}
export function encodeStepText(s: string): string {
  let out = '';
  let wide = '';
  const flush = () => {
    if (wide) out += `\\X2\\${wide}\\X0\\`;
    wide = '';
  };
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 || c > 126) wide += c.toString(16).toUpperCase().padStart(4, '0');
    else {
      flush();
      out += s[i] === "'" ? "''" : s[i] === '\\' ? '\\\\' : s[i];
    }
  }
  flush();
  return `'${out}'`;
}

export function readStep(text: string): StepFile {
  if (!/^\s*ISO-10303-21\s*;/.test(text)) throw new StepError('Soubor není ve formátu STEP.');
  TOKEN.lastIndex = 0;
  let tok = '';
  const next = () => {
    for (;;) {
      if (TOKEN.lastIndex >= text.length) return (tok = '');
      const at = TOKEN.lastIndex;
      const m = TOKEN.exec(text);
      if (!m) throw new StepError(`Neplatný zápis na pozici ${at}.`);
      if (!/^(\s|\/\*)/.test(m[0])) return (tok = m[0]);
    }
  };
  const list = (depth: number): StepValue[] => {
    // tok je „(“
    if (depth > 64) throw new StepError('Příliš hluboké vnoření.');
    const out: StepValue[] = [];
    if (next() === ')') return out;
    for (;;) {
      out.push(value(depth));
      if (tok === ')') return out;
      if (tok !== ',') throw new StepError('Neúplný seznam hodnot.');
      next();
    }
  };
  /** Přečte hodnotu a posune se na další znak. */
  const value = (depth: number): StepValue => {
    const t = tok;
    const c = t[0];
    let v: StepValue;
    if (t === '$' || t === '*') v = null;
    else if (t === '(') v = list(depth + 1);
    else if (c === "'") v = decodeStepText(t.slice(1, -1));
    else if (c === '"') v = t.slice(1, -1);
    else if (c === '#') v = { ref: Number(t.slice(1)) };
    else if (c === '.') v = { enum: t.slice(1, -1).toUpperCase() };
    else if (t && /[\d+-]/.test(c!)) v = Number(t);
    else if (t && /[A-Za-z_]/.test(c!)) {
      if (next() !== '(') throw new StepError('Neplatná hodnota s typem.');
      v = { type: t.toUpperCase(), args: list(depth + 1) };
    } else throw new StepError('Soubor je neúplný.');
    next();
    return v;
  };
  let schema = '';
  const entities = new Map<number, StepEntity>();
  let data = false;
  next();
  while (tok) {
    if (tok.toUpperCase() === 'DATA') {
      data = true;
      while (tok && next() !== ';');
    } else if (tok.toUpperCase() === 'ENDSEC') data = false;
    else if (tok.toUpperCase() === 'FILE_SCHEMA') {
      next();
      const v = list(0);
      schema = String((v[0] as StepValue[] | undefined)?.[0] ?? '').toUpperCase();
    } else if (data && tok[0] === '#') {
      const id = Number(tok.slice(1));
      if (next() !== '=') throw new StepError(`Neplatný záznam #${id}.`);
      const type = next().toUpperCase();
      // složené instance ( TYP(...) TYP(...) ) IFC pro stavbu nepoužívá
      if (type === '(') {
        list0();
      } else {
        if (next() !== '(') throw new StepError(`Neplatný záznam #${id}.`);
        entities.set(id, { id, type, args: list(0) });
      }
      if (next() !== ';') throw new StepError(`Neplatný záznam #${id}.`);
    }
    next();
  }
  return { schema, entities };

  function list0() {
    let depth = 1;
    while (depth && next()) depth += tok === '(' ? 1 : tok === ')' ? -1 : 0;
  }
}

/** Zapisovač: stejná hodnota geometrie se zapíše jen jednou. */
export class StepWriter {
  private lines: string[] = [];
  private seen = new Map<string, StepRef>();
  add(type: string, ...args: StepValue[]): StepRef {
    const body = `${type}(${args.map(write).join(',')})`;
    const shared = /^IFC(CARTESIANPOINT|DIRECTION|AXIS2)/.test(type);
    const old = shared ? this.seen.get(body) : undefined;
    if (old) return old;
    const ref = { ref: this.lines.length + 1 };
    this.lines.push(`#${ref.ref}=${body};`);
    if (shared) this.seen.set(body, ref);
    return ref;
  }
  toString(schema: string, name: string, at: string): string {
    return [
      'ISO-10303-21;',
      'HEADER;',
      `FILE_DESCRIPTION((${encodeStepText('ViewDefinition [notYetAssigned]')}),'2;1');`,
      `FILE_NAME(${encodeStepText(name)},${encodeStepText(at)},(''),(''),'ElektroDesign','ElektroDesign','');`,
      `FILE_SCHEMA((${encodeStepText(schema)}));`,
      'ENDSEC;',
      'DATA;',
      ...this.lines,
      'ENDSEC;',
      'END-ISO-10303-21;',
      '',
    ].join('\n');
  }
}
function write(v: StepValue): string {
  if (v === null) return '$';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new StepError('Neplatné číslo v modelu.');
    const s = String(Number(v.toFixed(6)) || 0).replace('e', 'E');
    return /[.E]/.test(s) ? s : s + '.';
  }
  if (typeof v === 'string') return encodeStepText(v);
  if (Array.isArray(v)) return `(${v.map(write).join(',')})`;
  if ('int' in v) return String(v.int);
  if ('derived' in v) return '*';
  if ('ref' in v) return `#${v.ref}`;
  if ('enum' in v) return `.${v.enum}.`;
  return `${v.type}(${v.args.map(write).join(',')})`;
}
