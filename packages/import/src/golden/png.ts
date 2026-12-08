import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import type { GrayImage } from '../raster/image';
import { toGray } from '../raster/image';

/**
 * Minimální čtení PNG pro testy v Node (bez závislosti): 8 bitů na kanál, šedotón, RGB, RGBA,
 * šedotón s alfou, bez prokládání. V prohlížeči obrázek dekóduje canvas.
 */
export function readPngGray(path: string): GrayImage {
  const buf = readFileSync(path);
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[12] !== 0) throw new Error('PNG: jen 8 bitů bez prokládání');
      colorType = body[9]!;
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (!channels) throw new Error(`PNG: nepodporovaný typ barev ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels]! : 0;
      let v = raw[src + x]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = v & 255;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = out.subarray(i * channels, i * channels + channels);
    const [r, g, b, al] =
      channels === 1
        ? [p[0]!, p[0]!, p[0]!, 255]
        : channels === 2
          ? [p[0]!, p[0]!, p[0]!, p[1]!]
          : channels === 3
            ? [p[0]!, p[1]!, p[2]!, 255]
            : [p[0]!, p[1]!, p[2]!, p[3]!];
    rgba.set([r, g, b, al], i * 4);
  }
  return toGray(rgba, width, height);
}
