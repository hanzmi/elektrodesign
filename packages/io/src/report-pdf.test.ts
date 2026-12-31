import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { type ReportBlock, reportPdf, wrapText } from './report-pdf';

const require = createRequire(import.meta.url);
const font = (f: string) =>
  new Uint8Array(readFileSync(require.resolve('@expo-google-fonts/noto-sans/' + f)));
const fonts = {
  regular: font('400Regular/NotoSans_400Regular.ttf'),
  bold: font('700Bold/NotoSans_700Bold.ttf'),
};

it('zalomí text i slovo delší než řádek a nic neztratí', () => {
  const rows = wrapText('aa bb cccccccc\n\nd', 5, (s) => s.length);
  expect(rows).toEqual(['aa bb', 'ccccc', 'ccc', '', 'd']);
});

it('dlouhý deník má víc číslovaných stran; vadná fotka ani neznámý znak ho nezastaví', async () => {
  const blocks: ReportBlock[] = [
    { kind: 'title', text: 'Stavební deník' },
    ...Array.from({ length: 60 }, (_, i): ReportBlock[] => [
      { kind: 'heading', text: `Den ${i + 1}` },
      { kind: 'text', text: 'Příčky a omítky 👷 '.repeat(20) },
    ]).flat(),
    { kind: 'photos', photos: [{ jpeg: new Uint8Array([1, 2]), caption: 'Stěna' }] },
  ];
  const seen: string[] = [];
  const bytes = await reportPdf(blocks, fonts, {
    title: 'Dům',
    date: new Date('2026-12-28'),
    missingPhoto: 'Fotka chybí.',
    page: (n, of) => (seen.push(`${n}/${of}`), `Strana ${n} z ${of}`),
  });
  const count = (await PDFDocument.load(bytes)).getPageCount();
  expect(count).toBeGreaterThan(5);
  expect(seen).toEqual(Array.from({ length: count }, (_, i) => `${i + 1}/${count}`));
});

it('podpisy se nerozdělí: na plné straně začnou na nové', async () => {
  const pages = async (rows: number) => {
    const blocks: ReportBlock[] = [
      ...Array.from({ length: rows }, (): ReportBlock => ({ kind: 'text', text: 'Řádek' })),
      { kind: 'signatures', labels: ['Za objednatele', 'Za zhotovitele'] },
    ];
    const info = { title: 'Protokol', date: new Date(0), missingPhoto: '', page: () => '' };
    return (await PDFDocument.load(await reportPdf(blocks, fonts, info))).getPageCount();
  };
  expect(await pages(10)).toBe(1);
  expect(await pages(41)).toBe(2);
});
