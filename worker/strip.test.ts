import { it, expect } from 'vitest';
import { stripProduct, importStrip } from './strip';
it('odděluje WW a CW, čte jen cenu za metr', () => {
  expect(
    stripProduct(
      '<h1>COB CCT 24V</h1> <b>Teplá bílá</b> 7,5 W/m 650 lm/m <br> Studená bílá 8 W/m 750 lm/m Celkem 15,5 W/m 199,90&nbsp;Kč / m',
    ),
  ).toMatchObject({
    voltage: 24,
    watts: 7.5,
    coolWatts: 8,
    lumens: 650,
    coolLumens: 750,
    priceCzk: 199.9,
  });
  expect(stripProduct('<h1>CCT 24 V 20 W/m 2000 lm/m</h1> 899 Kč / 5 m').watts).toBeUndefined();
  expect(stripProduct('<h1>COB 12 V 10 W/m 900 lm/m</h1> 899 Kč / 5 m')).toMatchObject({
    watts: 10,
    lumens: 900,
    priceCzk: undefined,
  });
});
it('nečte neveřejné adresy', async () => {
  for (const url of [
    'https://127.0.0.1/',
    'https://user:pass@shop.cz',
    'file:///etc',
    'https://localhost/',
  ]) {
    const res = await importStrip(
      new Request('https://app.cz/api/strip', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url }),
      }),
    );
    expect(res.status).toBe(422);
  }
});
it('umí jednotkovou cenu Schema.org a nezamění WW+CW za studenou', () => {
  const page =
    '<h1>WW+CW 14 W/m</h1><script type="application/ld+json">{"@type":"Product","offers":{"priceCurrency":"CZK","priceSpecification":{"price":185,"referenceQuantity":{"unitCode":"MTR","value":1}}}}</script>';
  expect(stripProduct(page)).toMatchObject({ priceCzk: 185, coolWatts: undefined });
  expect(stripProduct(page.replace('MTR', 'H87')).priceCzk).toBeUndefined();
});
it('načte cenu s DPH, vynechá doporučení a zachová souhrn CCT', () => {
  const html =
    '<title>CCT</title>' +
    'menu '.repeat(3000) +
    '<h1>CCT</h1>24V 16W/m 240,00 Kč za metr (198,35 Kč za metr bez DPH) Alternativní výrobky 12V 190 Kč/m Specifikace LED pásku Barevná varianta CCT (WW+CW) Světelný tok 1620lm/m (při zapnutí obou barev) Příkon 16W/m';
  expect(stripProduct(html)).toMatchObject({
    voltage: 24,
    priceCzk: 240,
    totalWatts: 16,
    totalLumens: 1620,
    watts: undefined,
    coolWatts: undefined,
  });
});
it('přiřadí tok správné variantě podle nadpisu produktu', () => {
  expect(
    stripProduct(
      '<h1>COB, Denní bílá</h1> Specifikace LED pásku Barevná varianta Teplá bílá Denní bílá Studená bílá Teplota 3000K 4500K 6500K Světelný tok 1290lm/m 1350lm/m 1400lm/m',
    ),
  ).toMatchObject({ cct: false, lumens: 1350 });
});
