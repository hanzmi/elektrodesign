import { strToU8, zlibSync } from 'fflate';

const TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return ~c >>> 0;
}
function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  out.set(strToU8(type), 4);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
  return out;
}
/** PNG bez prohlížeče: RGB po 8 bitech v sRGB a popisy jako iTXt v UTF-8. */
export function writePng(
  image: { width: number; height: number; data: Uint8Array | Uint8ClampedArray },
  text: Readonly<Record<string, string>> = {},
): Uint8Array {
  const { width, height, data } = image;
  const row = width * 3 + 1;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    // filtr 2: rozdíl proti řádku výš, hladké plochy se tím výrazně zmenší
    raw[y * row] = 2;
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) {
        const i = (y * width + x) * 4 + c;
        raw[y * row + 1 + x * 3 + c] = data[i]! - (y ? data[i - width * 4]! : 0);
      }
  }
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set([8, 2, 0, 0, 0], 8);
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', head),
    chunk('sRGB', Uint8Array.of(0)),
    ...Object.entries(text).map(([k, v]) =>
      chunk('iTXt', Uint8Array.from([...strToU8(k), 0, 0, 0, 0, 0, ...strToU8(v)])),
    ),
    chunk('IDAT', zlibSync(raw, { level: 6 })),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
