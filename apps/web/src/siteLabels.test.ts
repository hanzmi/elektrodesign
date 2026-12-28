import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createSeededIdGenerator } from '@ed/core';
import { loadEdc } from '@ed/io';
import { labelsPdf, qrMatrix } from '@ed/io/report';
import jsQR from 'jsqr';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, it } from 'vitest';
import { findLabel, labelUrl } from './siteLabels';

function read(text: string) {
  const code = qrMatrix(text);
  const dot = 4;
  const size = (code.length + 8) * dot;
  const px = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (code[Math.floor(y / dot) - 4]?.[Math.floor(x / dot) - 4])
        px.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
  return jsQR(px, size, size)?.data;
}

it('QR kód každé velikosti přečte nezávislá čtečka', () => {
  for (const n of [1, 14, 15, 26, 27, 42, 43, 62, 63, 84, 85, 106]) {
    const text = 'https://x.cz/?prvek=0123456789ABCDEF'.repeat(4).slice(0, n);
    expect(read(text)).toBe(text);
  }
  expect(() => qrMatrix('x'.repeat(107))).toThrow('dlouhý');
});

it('adresa štítku najde prvek i zařízení, cizí a poškozené ID ne', () => {
  const p = loadEdc(new Uint8Array(readFileSync('fixtures/m4/reference.edc'))).project;
  const device = Object.values(p.devices)[0]!;
  const url = labelUrl('https://elektrodesign.example', device.id);
  expect(read(url)).toBe(url);
  expect(findLabel(p, new URL(url).search)).toMatchObject({
    selection: { kind: 'device', id: device.id },
    floorId: device.floorId,
  });
  const other = createSeededIdGenerator(99).next();
  expect(findLabel(p, `?prvek=${other}`)).toBe('missing');
  expect(findLabel(p, '?prvek=__proto__')).toBe('missing');
  expect(findLabel(p, '')).toBeNull();
});

it('štítky s dlouhým názvem a neznámým znakem se vytvoří na víc stran', async () => {
  const require = createRequire(import.meta.url);
  const font = (f: string) =>
    new Uint8Array(readFileSync(require.resolve('@expo-google-fonts/noto-sans/' + f)));
  const fonts = {
    regular: font('400Regular/NotoSans_400Regular.ttf'),
    bold: font('700Bold/NotoSans_700Bold.ttf'),
  };
  const make = (n: number) =>
    labelsPdf(
      Array.from({ length: n }, (_, i) => ({
        url: `https://x.cz/${i}`,
        title: 'Zásuvka 👷 s velmi dlouhým názvem '.repeat(5),
        lines: ['Kuchyně', ''],
      })),
      fonts,
      { title: 'Štítky', date: new Date('2026-12-28') },
    );
  const pages = async (n: number) =>
    (await pdfjs.getDocument({ data: await make(n) }).promise).numPages;
  expect(await pages(24)).toBe(1);
  expect(await pages(25)).toBe(2);
});
