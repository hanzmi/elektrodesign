import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { writeXlsx } from './xlsx';
import { XlsxReadError, readXlsx } from './xlsx-read';

const book = (sheet: string, extra: Record<string, string> = {}) =>
  zipSync(
    Object.fromEntries(
      Object.entries({
        'xl/workbook.xml':
          '<workbook><sheets><sheet name="Ceny &amp; práce" sheetId="1" r:id="rId7"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels':
          '<Relationships><Relationship Id="rId7" Target="/xl/worksheets/a.xml"/></Relationships>',
        'xl/worksheets/a.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
        ...extra,
      }).map(([k, v]) => [k, strToU8(v)]),
    ),
  );
const code = (bytes: Uint8Array) => {
  try {
    readXlsx(bytes);
  } catch (e) {
    return e instanceof XlsxReadError ? e.code : e;
  }
  return null;
};

it('přečte vlastní sešit: listy, texty, čísla i prázdné buňky', () => {
  const rows = [
    ['Položka', 'Cena'],
    ['Kabel <3×1,5> & "J"', 12.5],
    [],
    [null, 'jen druhý sloupec'],
  ];
  const [first, second] = readXlsx(
    writeXlsx([
      { name: 'Ceny', rows },
      { name: 'Práce', rows: [['x']] },
    ]),
  );
  expect(first).toEqual({ name: 'Ceny', rows });
  expect(second!.name).toBe('Práce');
});

it('sdílené a formátované texty, výsledek vzorce, chyba a vynechané řádky', () => {
  const bytes = book(
    '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" s="3"/><c r="C2"><f>1+1</f><v>2</v></c>' +
      '<c r="D2" t="e"><v>#N/A</v></c><c r="E2" t="str"><f>x</f><v>text</v></c><c r="F2"><f>C2*2</f><v></v></c></row>',
    {
      'xl/sharedStrings.xml':
        '<sst><si><t>nic</t></si><si><r><t xml:space="preserve">CYKY </t></r><r><t>3x1,5</t></r><rPh><t>fon</t></rPh></si></sst>',
    },
  );
  const [sheet] = readXlsx(bytes);
  expect(sheet!.name).toBe('Ceny & práce');
  expect(sheet!.rows).toEqual([[], ['CYKY 3x1,5', null, 2, null, 'text', null]]);
});

it('odmítne jiný soubor, starý XLS a přerostlý list', () => {
  expect(code(strToU8('a;b;c'))).toBe('not-xlsx');
  expect(code(zipSync({ 'a.txt': strToU8('x') }))).toBe('not-xlsx');
  expect(code(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toBe('old-xls');
  expect(code(book('<row r="2000000"><c r="A1"><v>1</v></c></row>'))).toBe('too-big');
});
