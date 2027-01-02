import { zipSync } from 'fflate';

/**
 * Zápis MP4 s jednou obrazovou stopou bez zvuku. Snímky musí jít v pořadí, v jakém se ukazují, a každý
 * trvá stejně dlouho. Popis formátu: ISO/IEC 14496-12 (boxy), 14496-15 (avc1), VP9 in ISOBMFF (vp09).
 */
export interface Mp4Sample {
  data: Uint8Array;
  key: boolean;
}
export interface Mp4Video {
  /** Řetězec kodeku, třeba avc1.640028 nebo vp09.00.40.08. */
  codec: string;
  width: number;
  height: number;
  fps: number;
  /** avcC z kodéru; u VP9 se neposílá a složí se z řetězce kodeku. */
  description?: Uint8Array | undefined;
  samples: readonly Mp4Sample[];
  title?: string;
  /** Poznámka v souboru, třeba revize projektu. */
  comment?: string;
}
type Part = Uint8Array;
const join = (parts: readonly Part[]): Part => {
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of parts) {
    out.set(x, at);
    at += x.length;
  }
  return out;
};
const bytes = (...v: number[]): Part => Uint8Array.from(v);
const u16 = (v: number) => bytes(v >>> 8, v & 255);
const u32 = (v: number) => bytes(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
const text = (s: string) => new TextEncoder().encode(s);
const zero = (n: number) => new Uint8Array(n);
/** Znaky typu boxu jsou Latin-1, kvůli ©. */
const name = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const box = (type: string, ...parts: Part[]): Part => {
  const body = join(parts);
  return join([u32(body.length + 8), name(type), body]);
};
const full = (type: string, flags: number, ...parts: Part[]) => box(type, u32(flags), ...parts);
const MATRIX = join([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32));
/** Jednotka času: každý snímek má přesně tolik dílků. */
const TICKS = 1000;

function entry(v: Mp4Video): Part {
  const head = [
    ...[zero(6), u16(1), zero(16), u16(v.width), u16(v.height)],
    ...[u32(0x480000), u32(0x480000), u32(0), u16(1), zero(32), u16(24), u16(0xffff)],
  ];
  if (v.codec.startsWith('avc1')) {
    if (!v.description) throw new Error('Kodéru chybí popis H.264.');
    return box('avc1', ...head, box('avcC', v.description));
  }
  if (!v.codec.startsWith('vp09')) throw new Error('Kodek neumím zapsat: ' + v.codec);
  const [, profile = 0, level = 40, depth = 8] = v.codec.split('.').map(Number);
  // barvy BT.709, omezený rozsah, 4:2:0 se společnou polohou
  return box(
    'vp09',
    ...head,
    full('vpcC', 0x01000000, bytes(profile, level, (depth << 4) | (1 << 1), 1, 1, 1), u16(0)),
  );
}
function tags(v: Mp4Video): Part[] {
  const tag = (type: string, value: string | undefined) =>
    value ? [box(type, box('data', u32(1), u32(0), text(value)))] : [];
  const list = [...tag('©nam', v.title), ...tag('©cmt', v.comment)];
  if (!list.length) return [];
  const handler = full('hdlr', 0, u32(0), name('mdir'), name('appl'), zero(9));
  return [box('udta', full('meta', 0, handler, box('ilst', ...list)))];
}
/** Začátek souboru; data snímků se připojí hned za něj ve stejném pořadí. */
export function mp4Header(v: Mp4Video): Uint8Array {
  const { samples, width, height } = v;
  if (!samples.length) throw new Error('Video nemá žádný snímek.');
  const scale = v.fps * TICKS;
  const duration = samples.length * TICKS;
  const size = samples.reduce((n, s) => n + s.data.length, 0);
  if (size > 0xfffffff0 - 1_000_000) throw new Error('Video je větší než 4 GB.');
  const ftyp = box('ftyp', name('isom'), u32(0x200), name('isomiso2mp41'));
  const moov = (offset: number) =>
    box(
      'moov',
      full(
        ...(['mvhd', 0] as const),
        ...[u32(0), u32(0), u32(scale), u32(duration), u32(0x10000), u16(0x100), zero(10)],
        ...[MATRIX, zero(24), u32(2)],
      ),
      box(
        'trak',
        full(
          ...(['tkhd', 3] as const),
          ...[u32(0), u32(0), u32(1), u32(0), u32(duration), zero(8), u16(0), u16(0), u16(0)],
          ...[u16(0), MATRIX, u32(width * 65536), u32(height * 65536)],
        ),
        box(
          'mdia',
          // 0x55c4 = jazyk neurčen
          full('mdhd', 0, u32(0), u32(0), u32(scale), u32(duration), u16(0x55c4), u16(0)),
          full('hdlr', 0, u32(0), name('vide'), zero(12), name('Video\0')),
          box(
            'minf',
            full('vmhd', 1, zero(8)),
            box('dinf', full('dref', 0, u32(1), full('url ', 1))),
            box(
              'stbl',
              full('stsd', 0, u32(1), entry(v)),
              full('stts', 0, u32(1), u32(samples.length), u32(TICKS)),
              full(
                'stss',
                0,
                u32(samples.filter((s) => s.key).length),
                ...samples.flatMap((s, i) => (s.key ? [u32(i + 1)] : [])),
              ),
              full('stsc', 0, u32(1), u32(1), u32(samples.length), u32(1)),
              full(
                'stsz',
                0,
                u32(0),
                u32(samples.length),
                ...samples.map((s) => u32(s.data.length)),
              ),
              full('stco', 0, u32(1), u32(offset)),
            ),
          ),
        ),
      ),
      ...tags(v),
    );
  const start = ftyp.length + moov(0).length + 8;
  return join([ftyp, moov(start), u32(size + 8), name('mdat')]);
}
/** Snímky jako soubory v ZIP bez další komprese, pro střih v jiném programu. */
export const frameZip = (files: Record<string, Uint8Array>): Uint8Array =>
  zipSync(files, { level: 0, mtime: new Date(Date.UTC(2000, 0, 1, 12)) });
