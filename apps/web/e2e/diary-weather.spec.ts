import { expect, test } from '@playwright/test';
import { newProject } from './helpers';

const table = (header: string, values: unknown[][]) => ({ data: { data: { header, values } } });
const ID = '0-20000-0-11518';

test('počasí ze stanice se doplní samo, změna dne ho přepíše a výpadek nebrání zápisu', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 50.1, longitude: 14.3 });
  let down = false;
  const asked: string[] = [];
  await page.route('**/api/weather/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice('/api/weather/'.length);
    asked.push(path);
    if (down) return route.fulfill({ status: 502, json: {} });
    if (path === 'stations')
      return route.fulfill({
        json: table('WSI,FULL_NAME,GEOGR1,GEOGR2', [
          ['0-20000-0-11723', 'Brno', 16.69, 49.15],
          [ID, 'Praha', 14.26, 50.1],
        ]),
      });
    if (path === 'elements')
      return route.fulfill({
        json: table('OBS_TYPE,WSI,EG_EL_ABBREVIATION', [
          ['10M', ID, 'T'],
          ['10M', '0-20000-0-11723', 'T'],
        ]),
      });
    const day = /^day\/[\d-]+\/(\d{4})(\d\d)(\d\d)$/.exec(path);
    if (!day || day[3] === '03') return route.fulfill({ status: 404, json: {} });
    const dt = `${day[1]}-${day[2]}-${day[3]}T10:00:00Z`;
    return route.fulfill({
      json: table('ELEMENT,DT,VAL,QUALITY', [
        ['T', dt, Number(day[3]), 0],
        ['SRA10M', dt, 0.4, 0],
      ]),
    });
  });
  await newProject(page);
  await page.getByRole('button', { name: 'Realizace', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Stavební deník' });
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await d.getByLabel('Datum').fill('2026-12-01');
  await d.getByRole('button', { name: 'Doplňovat počasí ze stanice ČHMÚ' }).click();
  await d.getByRole('button', { name: 'Seřadit podle mé polohy' }).click();
  const pick = d.getByRole('combobox', { name: 'Stanice ČHMÚ' });
  await expect(pick.locator('option').nth(1)).toHaveText(/^Praha · \d km$/);
  await pick.selectOption(ID);
  const weather = d.getByLabel('Počasí', { exact: true });
  await expect(weather).toHaveValue('ČHMÚ Praha, 6–12 h: 1 až 1 °C, srážky 0,4 mm');
  // ruční část zůstane, měření se při změně dne přepíše
  await d.getByRole('button', { name: 'Jasno' }).click();
  await d.getByLabel('Datum').fill('2026-12-02');
  await expect(weather).toHaveValue(/^\S+ · ČHMÚ Praha, 6–12 h: 2 až 2 °C, srážky 0,4 mm$/);
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-weather.png' });
  await d.getByLabel('Datum').fill('2026-12-03');
  await expect(d.getByRole('status')).toContainText('nemá data');
  await expect(weather).not.toHaveValue(/ČHMÚ/);
  down = true;
  await d.getByLabel('Datum').fill('2026-12-04');
  await expect(d.getByRole('status')).toContainText('nejdou načíst');
  await d.getByLabel('Provedené práce').fill('Zdění');
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await expect(d.locator('article')).toHaveCount(1);
  // poloha telefonu se nikam neposílá
  expect(asked.join()).not.toMatch(/50\.1|14\.3/);
  // další den se počasí doplní bez klepnutí
  down = false;
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await d.getByLabel('Datum').fill('2026-12-05');
  await expect(weather).toHaveValue(/ČHMÚ Praha/);
});
