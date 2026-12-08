import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { columnName, sheetName, writeXlsx } from './xlsx';

describe('C8: zápis XLSX', () => {
  it('sešit má povinné části, list s hlavičkou tučně, čísla a escapované texty', () => {
    const bytes = writeXlsx([
      {
        name: 'Prvky',
        rows: [
          ['Kód', 'Název', 'Počet'],
          ['GEN-ZAS-1', 'Zásuvka <dvojitá> & "víčko"', 3],
          ['X', null, 1.5],
        ],
        columnWidths: [12, 40, 8],
      },
      { name: 'Rámečky/krabice?', rows: [['A']] },
    ]);
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);
    const s1 = strFromU8(files['xl/worksheets/sheet1.xml']!);
    expect(s1).toContain(
      '<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Kód</t></is></c>',
    );
    expect(s1).toContain('Zásuvka &lt;dvojitá&gt; &amp; &quot;víčko&quot;');
    expect(s1).toContain('<c r="C2"><v>3</v></c>');
    expect(s1).toContain('<c r="C3"><v>1.5</v></c>');
    expect(s1).not.toContain('r="B3"');
    expect(s1).toContain('<col min="2" max="2" width="40" customWidth="1"/>');
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('name="Rámečky krabice"');
  });

  it('stejný vstup dá stejné bajty; prázdný sešit se odmítne', () => {
    const sheet = { name: 'A', rows: [['x', 1]] };
    expect(writeXlsx([sheet])).toEqual(writeXlsx([sheet]));
    expect(() => writeXlsx([])).toThrow();
  });

  it('názvy sloupců a listů', () => {
    expect([0, 25, 26, 51, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'ZZ', 'AAA']);
    expect(sheetName('')).toBe('List');
    expect(sheetName('x'.repeat(40))).toHaveLength(31);
  });
});
