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

/** Stránka výrobku s tabulkou parametrů; tvar podle skutečného e-shopu, hodnoty zkrácené. */
const shopPage = (name: string, text: string, rows: [string, string][], price = '') =>
  `<h1>${name}</h1><div class="price"><span>${price}</span></div><p>${text}</p><table>` +
  rows.map(([k, v]) => `<tr><th>${k}:</th><td><a href="x">${v}</a></td></tr>`).join('') +
  '</table><div>Vysílač pro CCT LED pásky | 12-48V | 790&nbsp;Kč s&nbsp;DPH</div><div>zdroje 12V</div>';

it('čte tabulku parametrů, cenu „s DPH / m“ a tok kanálů uvedený před barvou', () => {
  const price = '390&nbsp;Kč</span> <span>s DPH / m</span> <span>322&nbsp;Kč</span> bez DPH / m';
  expect(
    stripProduct(
      shopPage(
        'LED pásek CCT | 20W | 24V',
        'světelný výkon až 2100lm (cca 1100lm ve studené, cca 1000lm v teplé bílé)',
        [
          ['Příkon', '20W/m'],
          ['Provozní napětí', '24V DC'],
          ['Barva svícení', 'CCT'],
          ['Světelný tok', '2100lm'],
        ],
        price,
      ),
    ),
  ).toMatchObject({
    voltage: 24,
    cct: true,
    lumens: 1000,
    coolLumens: 1100,
    watts: undefined,
    coolWatts: undefined,
    totalWatts: 20,
    totalLumens: undefined,
    priceCzk: 390,
  });
});
it('hodnotu „pro CW“ a „pro WW“ nepřehodí a bez rozpisu vrátí jen součet', () => {
  const rows: [string, string][] = [
    ['Příkon', '28,8W/m'],
    ['Provozní napětí', '24V DC'],
    ['Barva svícení', 'CCT'],
    ['Světelný tok', '2684lm'],
  ];
  expect(
    stripProduct(
      shopPage(
        'LED pásek CCT',
        'až 2684lm/m (při zapnutí obou barev) - 1461lm/m pro CW, 1281lm/m pro WW',
        rows,
      ),
    ),
  ).toMatchObject({ lumens: 1281, coolLumens: 1461, totalWatts: 28.8 });
  expect(stripProduct(shopPage('LED pásek CCT', 'silný pásek', rows))).toMatchObject({
    lumens: undefined,
    coolLumens: undefined,
    totalLumens: 2684,
  });
});
it('jednobarevný pásek ve více odstínech není CCT a tok bez „/m“ bere jen u ceny či příkonu za metr', () => {
  const rows: [string, string][] = [
    ['Provozní napětí', '24V DC'],
    ['Barva svícení', 'Teplá bílá - 2700K'],
    ['Barva svícení', 'Studená bílá'],
    ['Světelný tok', '2100lm'],
  ];
  expect(
    stripProduct(shopPage('LED pásek 24V', 'pásek', [['Příkon', '20W/m'], ...rows])),
  ).toMatchObject({ cct: false, voltage: 24, watts: 20, lumens: 2100 });
  expect(stripProduct(shopPage('LED pásek 24V', 'role 5 m', rows)).lumens).toBeUndefined();
});
it('cenu výrobku ze Schema.org bere za metr jen s označením „cena za 1m“', () => {
  const ld =
    '<script type="application/ld+json">[{"@type":"Product","offers":{"price":380,"priceCurrency":"CZK"}}]</script>';
  const page = (label: string) => ld + shopPage('LED pásek 24V', 'pásek', [[label, '50m']]);
  expect(stripProduct(page('Návin na kotouči (cena za 1m)')).priceCzk).toBe(380);
  expect(stripProduct(page('Návin na kotouči')).priceCzk).toBeUndefined();
});
