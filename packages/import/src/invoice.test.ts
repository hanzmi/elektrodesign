import { it, expect } from 'vitest';
import { invoiceHints, scanHints } from './invoice';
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
