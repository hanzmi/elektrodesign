/**
 * Identifikátory entit ve formátu ULID (26 znaků, Crockford Base32).
 *
 * Generátor je vždy předáván zvenku, aby automatika i testy mohly použít
 * deterministickou variantu se seedem (SPEC: determinismus).
 */
export type Id = string & { readonly __brand: 'Id' };

export interface IdGenerator {
  next(): Id;
}

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export function isId(value: unknown): value is Id {
  return typeof value === 'string' && ULID_RE.test(value);
}

function encodeTime(ms: number): string {
  if (!Number.isInteger(ms) || ms < 0 || ms > 2 ** 48 - 1) {
    throw new RangeError(`Neplatný čas pro ULID: ${ms}`);
  }
  let out = '';
  let rest = ms;
  for (let i = 0; i < 10; i++) {
    out = ALPHABET[rest % 32] + out;
    rest = Math.floor(rest / 32);
  }
  return out;
}

function encodeRandom(bytes: Uint8Array): string {
  // 16 znaků × 5 bitů = 80 bitů z 10 bajtů
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  return out;
}

/** Web Crypto je v prohlížeči i v Node 22; typ deklarujeme bez závislosti na lib DOM. */
function webCrypto(): { getRandomValues<T extends Uint8Array>(array: T): T } {
  const c = (globalThis as { crypto?: { getRandomValues<T extends Uint8Array>(a: T): T } }).crypto;
  if (!c) throw new Error('Web Crypto API není k dispozici.');
  return c;
}

export interface UlidSources {
  now: () => number;
  randomBytes: (n: number) => Uint8Array;
}

/** O jedna větší náhodná část; null, když už větší není. */
function increment(tail: string): string | null {
  const chars = [...tail];
  for (let i = chars.length - 1; i >= 0; i--) {
    const n = ALPHABET.indexOf(chars[i]!) + 1;
    chars[i] = ALPHABET[n % 32]!;
    if (n < 32) return chars.join('');
  }
  return null;
}

/**
 * ID jdou vždy v pořadí vzniku, i když jich víc vznikne v jedné milisekundě nebo se hodiny vrátí.
 * Bez toho by dva stejně postavené projekty řadily a číslovaly části různě.
 */
export function createUlidGenerator(sources?: Partial<UlidSources>): IdGenerator {
  const now = sources?.now ?? (() => Date.now());
  const randomBytes =
    sources?.randomBytes ?? ((n: number) => webCrypto().getRandomValues(new Uint8Array(n)));
  let time = -Infinity;
  let tail = '';
  return {
    next: () => {
      const at = now();
      const more = at <= time ? increment(tail) : null;
      if (more === null) {
        // při vyčerpání náhodné části pokračuje další milisekundou
        const next = at <= time ? time + 1 : at;
        const head = encodeTime(next);
        [time, tail] = [next, encodeRandom(randomBytes(10))];
        return (head + tail) as Id;
      }
      tail = more;
      return (encodeTime(time) + tail) as Id;
    },
  };
}

/** mulberry32 – malý deterministický PRNG pro seedované generátory. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/**
 * Deterministický generátor: stejný seed dá stejnou posloupnost ID.
 * Čas se odvozuje od pevné epochy a pořadí, takže ID jsou i seřaditelná.
 */
export function createSeededIdGenerator(seed: number, epochMs = 1_765_000_000_000): IdGenerator {
  const rand = mulberry32(seed);
  let counter = 0;
  return createUlidGenerator({
    now: () => epochMs + counter++,
    randomBytes: (n) => Uint8Array.from({ length: n }, () => rand() & 0xff),
  });
}
