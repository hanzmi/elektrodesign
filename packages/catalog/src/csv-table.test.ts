import { expect, it } from 'vitest';
import { readCsvTable } from './csv';

const utf8 = (s: string) => new TextEncoder().encode(s);

it('české CSV: windows-1250, středníky a desetinné čárky', () => {
  // „Položka;Cena“ a „Vypínač;1,5“ ve windows-1250
  const bytes = Uint8Array.from(
    [...'Polo\x9eka;Cena\r\n\r\nVyp\xedna\xe8;1,5'].map((c) => c.charCodeAt(0)),
  );
  expect(readCsvTable(bytes)).toEqual([['Položka', 'Cena'], [], ['Vypínač', '1,5']]);
});

it('UTF-8 s BOM, tabulátor i čárka', () => {
  expect(readCsvTable(utf8('\uFEFFNázev\tCena\nKabel, 3x1,5\t12,50'))).toEqual([
    ['Název', 'Cena'],
    ['Kabel, 3x1,5', '12,50'],
  ]);
  expect(readCsvTable(utf8('name,price\n"a, b",1.5'))).toEqual([
    ['name', 'price'],
    ['a, b', '1.5'],
  ]);
});
