import { expect, test } from 'vitest';
import { mp4Header } from '.';

const samples = [5, 3, 4].map((n, i) => ({ data: new Uint8Array(n).fill(i + 1), key: i === 0 }));
const find = (b: Uint8Array, type: string) => {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 4; i <= b.length - 4; i++)
    if ([0, 1, 2, 3].every((k) => b[i + k] === type.charCodeAt(k)))
      return { size: view.getUint32(i - 4), at: (n: number) => view.getUint32(i + 4 + n * 4) };
  return null;
};

test('hlavička popíše délku, klíčové snímky a začátek dat', () => {
  const head = mp4Header({
    ...{ codec: 'avc1.640028', width: 1920, height: 1080, fps: 30 },
    ...{ description: Uint8Array.of(1, 100, 0, 40), samples, comment: 'revize abc' },
  });
  expect([find(head, 'mdhd')!.at(3), find(head, 'mdhd')!.at(4)]).toEqual([30_000, 3000]);
  expect([find(head, 'stsz')!.at(2), find(head, 'stsz')!.at(3)]).toEqual([3, 5]);
  expect([find(head, 'stss')!.at(1), find(head, 'stss')!.at(2)]).toEqual([1, 1]);
  // data začínají hned za hlavičkou
  expect(find(head, 'stco')!.at(2)).toBe(head.length);
  expect(find(head, 'mdat')!.size).toBe(12 + 8);
  expect(new TextDecoder().decode(head)).toContain('revize abc');
});
test('bez popisu kodeku nebo bez snímků soubor nevznikne', () => {
  const v = { codec: 'avc1.640028', width: 2, height: 2, fps: 25, samples };
  expect(() => mp4Header(v)).toThrow('H.264');
  expect(() => mp4Header({ ...v, codec: 'av01.0' })).toThrow('neumím');
  expect(() => mp4Header({ ...v, codec: 'vp09.00.40.08', samples: [] })).toThrow('snímek');
  expect(find(mp4Header({ ...v, codec: 'vp09.00.40.08' }), 'vpcC')).not.toBeNull();
});
