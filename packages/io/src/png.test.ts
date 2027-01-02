import { inflateSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { writePng } from './png';

test('PNG nese body, rozměr a český popis', () => {
  const data = Uint8Array.from({ length: 5 * 3 * 4 }, (_, i) => (i * 37) % 256);
  const png = Buffer.from(writePng({ width: 5, height: 3, data }, { Title: 'Dům u lesa' }));
  const chunks: Record<string, Buffer> = {};
  for (let at = 8; at < png.length;) {
    const n = png.readUInt32BE(at);
    chunks[png.toString('latin1', at + 4, at + 8)] = png.subarray(at + 8, at + 8 + n);
    at += n + 12;
  }
  expect([chunks['IHDR']!.readUInt32BE(0), chunks['IHDR']!.readUInt32BE(4)]).toEqual([5, 3]);
  expect(chunks['iTXt']!.toString('utf8')).toBe('Title\0\0\0\0\0Dům u lesa');
  const raw = inflateSync(chunks['IDAT']!);
  const back = Uint8Array.from({ length: 45 });
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < 15; x++)
      back[y * 15 + x] = raw[y * 16 + 1 + x]! + (y ? back[(y - 1) * 15 + x]! : 0);
  expect([...back]).toEqual([...data.filter((_, i) => i % 4 < 3)]);
});
