import { it, expect } from 'vitest';
import { invoiceHints, scanHints, invoiceLayout } from './invoice';
it('čte české popisky a nepoužije datum splatnosti ani variabilní symbol', () => {
  expect(
    invoiceHints(
      'Faktura č. FV-2026/01\nDodavatel:\nElektro s.r.o. IČO: 12345678\nDatum vystavení: 2. 4. 2026\nDatum splatnosti: 1.5.2026\nVariabilní symbol: 12\nCelkem k úhradě: 12 345,60 Kč',
    ),
  ).toEqual({
    supplier: 'Elektro s.r.o.',
    number: 'FV-2026/01',
    date: '2026-04-02',
    amount: '12345,60',
  });
});
it('neodhaduje konfliktní cenu, měnu, doplatek po záloze ani neplatné datum', () => {
  for (const s of [
    'Celkem: 100 EUR',
    'K úhradě 500 Kč\nCelkem s DPH 700 Kč',
    'Záloha 200 Kč\nK úhradě 500 Kč',
    'Datum vystavení: 31.2.2026',
    'Číslo faktury: 1\nČíslo faktury: 2',
    '',
  ])
    expect(invoiceHints(s)).toEqual({});
  expect(invoiceHints('Celkem s DPH: 1.234,56 CZK')).toEqual({ amount: '1234,56' });
});
it('ověří samostatnou částku skenu proti české QR platbě', () => {
  const qr = 'SPD*1.0*AM:1234.50*CC:CZK';
  const text = 'Faktura 2030-101\nDODAVATEL\nTest s.r.o.\n1 234,50 Kč';
  expect(scanHints(text, qr)).toEqual({
    supplier: 'Test s.r.o.',
    number: '2030-101',
    amount: '1234,50',
  });
  for (const code of [
    undefined,
    qr.replace('CZK', 'EUR'),
    qr.replace('1234', '1235'),
    'https://example.org',
  ])
    expect(scanHints(text, code).amount).toBeUndefined();
  for (const content of [
    'Záloha\n' + text,
    'Celkem 50 Kč\n' + text,
    'Cena položky 1 234,50 Kč',
    '',
  ])
    expect(scanHints(content, qr).amount).toBeUndefined();
});

it('čte neuspořádané sloupce a samostatnou zálohovou fakturu', () => {
  const cell = (text: string, x: number, y: number, width = 65) => ({
    text,
    x,
    y,
    width,
    height: 10,
  });
  const text = invoiceLayout([
    cell('Test a.s.', 0, 55),
    cell('Zákazník', 300, 55),
    cell('Odběratel', 300, 40),
    cell('12.3.2025', 150, 70),
    cell('Zálohová faktura', 300, 0),
    cell('00123', 300, 20),
    cell('Dodavatel', 0, 40),
    cell('Datum vystavení:', 150, 55),
    cell('Dodavatel je registrován v OR', 0, 100),
    cell('Záloha k úhradě', 200, 90),
    cell('1 200 Kč', 400, 90),
    cell('Celkem s DPH', 200, 80),
    cell('1200 Kč', 400, 80),
  ]);
  expect(invoiceHints(text)).toEqual({
    supplier: 'Test a.s.',
    date: '2025-03-12',
    number: '00123',
    amount: '1200',
  });
  expect(invoiceHints(text + '\nZáloha 100 Kč').amount).toBeUndefined();
  expect(invoiceHints(text.replace('1 200 Kč', '800 Kč')).amount).toBeUndefined();
});
it('oddělí slova OCR a spojí vzdálenou cenu s měnou v popisku', () => {
  const cell = (text: string, x: number, y: number) => ({ text, x, y, width: 40, height: 10 });
  expect(
    invoiceHints(
      invoiceLayout([
        cell('Daňový doklad - faktura č. 99-01', 0, 0),
        cell('Faktura : 99- 01', 0, 120),
        cell('Datum vystavení daňového dokladu:', 0, 50),
        cell('3.4.2025', 200, 50),
        cell('Fakturace', 0, 80),
        cell('celkem Kč', 43, 80),
        cell('2 345,67', 300, 80),
        cell('Dodavatel:', 0, 20),
        cell('Odběratel:', 200, 20),
        cell('Firma', 0, 35),
        cell('Jméno', 200, 35),
      ]),
    ),
  ).toEqual({ supplier: 'Firma', number: '99-01', date: '2025-04-03', amount: '2345,67' });
});
