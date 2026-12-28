/**
 * QR kód podle ISO/IEC 18004: bajtový režim, oprava chyb M, verze 1–6 (nejvýš 106 bajtů).
 * Vlastní zápis místo knihovny; čitelnost hlídá test čtečkou jsQR.
 */
/** Verze → [opravných bajtů na blok, počet bloků]. */
const BLOCKS = [
  [10, 1],
  [16, 1],
  [26, 1],
  [18, 2],
  [24, 2],
  [16, 4],
] as const;
const total = (v: number) => {
  const free = (16 * v + 128) * v + 64 - (v > 1 ? 25 : 0);
  return Math.floor(free / 8);
};
const capacity = (v: number) => total(v) - BLOCKS[v - 1]![0] * BLOCKS[v - 1]![1];

/** Násobení v tělese GF(256) s polynomem 0x11D. */
function mul(a: number, b: number): number {
  let r = 0;
  for (let i = 7; i >= 0; i--) {
    r = (r << 1) ^ ((r >>> 7) * 0x11d);
    if ((b >>> i) & 1) r ^= a;
  }
  return r;
}
function divisor(n: number): number[] {
  const out = Array<number>(n).fill(0);
  out[n - 1] = 1;
  for (let i = 0, root = 1; i < n; i++, root = mul(root, 2))
    for (let j = 0; j < n; j++) out[j] = mul(out[j]!, root) ^ (out[j + 1] ?? 0);
  return out;
}
function remainder(data: readonly number[], by: readonly number[]): number[] {
  const out = by.map(() => 0);
  for (const b of data) {
    const factor = b ^ out.shift()!;
    out.push(0);
    by.forEach((c, i) => (out[i] = out[i]! ^ mul(c, factor)));
  }
  return out;
}

function codewords(bytes: Uint8Array, v: number): number[] {
  const bits: number[] = [];
  const push = (value: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(4, 4);
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  const size = capacity(v);
  push(0, Math.min(4, size * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8)
    data.push(bits.slice(i, i + 8).reduce((n, b) => n * 2 + b, 0));
  for (let pad = 0xec; data.length < size; pad ^= 0xec ^ 0x11) data.push(pad);

  const [ec, count] = BLOCKS[v - 1]!;
  const by = divisor(ec);
  const short = Math.floor(size / count);
  const longer = size % count;
  const blocks: number[][] = [];
  for (let i = 0, at = 0; i < count; i++) {
    const n = short + (i >= count - longer ? 1 : 0);
    blocks.push(data.slice(at, at + n));
    at += n;
  }
  const checks = blocks.map((b) => remainder(b, by));
  const out: number[] = [];
  for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.length) out.push(b[i]!);
  for (let i = 0; i < ec; i++) for (const c of checks) out.push(c[i]!);
  return out;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Čím vyšší číslo, tím hůř se kód čte. */
function penalty(m: readonly (readonly boolean[])[]): number {
  const n = m.length;
  const lines = [...m, ...m.map((_, x) => m.map((row) => row[x]!))];
  let score = 0;
  for (const l of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && l[i] === l[i - 1]) run++;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    const text = l.map((b) => (b ? '1' : '0')).join('');
    for (const like of ['10111010000', '00001011101'])
      for (let i = text.indexOf(like); i >= 0; i = text.indexOf(like, i + 1)) score += 40;
  }
  for (let y = 1; y < n; y++)
    for (let x = 1; x < n; x++) {
      const c = m[y]![x];
      if (c === m[y - 1]![x] && c === m[y]![x - 1] && c === m[y - 1]![x - 1]) score += 3;
    }
  const dark = m.flat().filter(Boolean).length / (n * n);
  return score + Math.floor(Math.abs(dark * 100 - 50) / 5) * 10;
}

/** Řádky kódu bez okraje; `true` = černý bod. Okolo patří 4 body prázdného místa. */
export function qrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const v = BLOCKS.findIndex((_, i) => bytes.length <= capacity(i + 1) - 2) + 1;
  if (!v) throw Error('Text je pro QR kód příliš dlouhý.');
  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const fixed = m.map((row) => [...row]);
  const put = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    m[y]![x] = dark;
    fixed[y]![x] = true;
  };
  for (let i = 0; i < n; i++) {
    put(6, i, i % 2 === 0);
    put(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [n - 4, 3],
    [3, n - 4],
  ] as const)
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        put(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
  if (v > 1)
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++)
        put(n - 7 + dx, n - 7 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  const format = (mask: number) => {
    let rem = mask;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((mask << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) put(8, i, bit(i));
    put(8, 7, bit(6));
    put(8, 8, bit(7));
    put(7, 8, bit(8));
    for (let i = 9; i < 15; i++) put(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) put(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) put(8, n - 15 + i, bit(i));
    put(8, n - 8, true);
  };
  format(0);

  const data = codewords(bytes, v);
  let at = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++)
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? n - 1 - k : k;
        if (fixed[y]![x] || at >= data.length * 8) continue;
        m[y]![x] = ((data[at >>> 3]! >>> (7 - (at & 7))) & 1) === 1;
        at++;
      }
  }
  const flip = (mask: number) => {
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) if (!fixed[y]![x] && MASKS[mask]!(x, y)) m[y]![x] = !m[y]![x];
  };
  let best = 0;
  let least = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask);
    format(mask);
    const score = penalty(m);
    if (score < least) [best, least] = [mask, score];
    flip(mask);
  }
  flip(best);
  format(best);
  return m;
}
