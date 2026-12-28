import { expect, test } from '@playwright/test';
import { newProject, ribbonTab } from './helpers';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const table = (header: string, values: unknown[][]) => ({ data: { data: { header, values } } });

test('místo stavby z adresy i klepnutím, počasí pak bere nejbližší stanici', async ({
  page,
  context,
}) => {
  let tiles = 0;
  await page.route('https://ags.cuzk.gov.cz/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes('/tile/')) {
      tiles++;
      // SHOT: obrázek se skutečnou mapou
      return process.env['SHOT']
        ? route.continue()
        : route.fulfill({ contentType: 'image/png', body: PIXEL });
    }
    const nic = url.searchParams.get('SingleLine') !== 'Václavské náměstí 1';
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        candidates: nic
          ? []
          : [{ address: 'Václavské náměstí 1, Praha', location: { x: 14.42968, y: 50.08023 } }],
      },
    });
  });
  await page.route('**/api/weather/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/stations'))
      return route.fulfill({
        json: table('WSI,FULL_NAME,GEOGR1,GEOGR2', [
          ['0-1-0-1', 'Brno', 16.69, 49.15],
          ['0-1-0-2', 'Praha', 14.42, 50.09],
        ]),
      });
    if (path.endsWith('/elements'))
      return route.fulfill({
        json: table('OBS_TYPE,WSI,EG_EL_ABBREVIATION', [
          ['10M', '0-1-0-1', 'T'],
          ['10M', '0-1-0-2', 'T'],
        ]),
      });
    return route.fulfill({
      json: table('ELEMENT,DT,VAL,QUALITY', [['T', '2026-12-01T10:00:00Z', 4, 0]]),
    });
  });
  await newProject(page);
  await page.getByRole('button', { name: 'Realizace', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Stavební deník' });
  await d.getByRole('button', { name: 'Karta stavby' }).click();
  expect(tiles).toBe(0);
  await d.getByRole('button', { name: 'Vybrat místo na mapě' }).click();
  const search = d.getByLabel('Hledat adresu');
  await search.fill('Nikde 9');
  await search.press('Enter');
  await expect(d.getByRole('status')).toContainText('nenašla');
  await search.fill('Václavské náměstí 1');
  await search.press('Enter');
  await d.getByRole('button', { name: 'Václavské náměstí 1, Praha' }).click();
  const chosen = d.getByText(/^Místo stavby:/);
  await expect(chosen).toContainText('50,08023° s. š., 14,42968° v. d.');
  await expect(d.getByLabel('Adresa', { exact: true })).toHaveValue('Václavské náměstí 1, Praha');

  // posun mapy místo nezmění, klepnutí ano
  const map = d.getByRole('application');
  const pin = d.getByTestId('site-map-pin');
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  const before = (await pin.boundingBox())!;
  await page.mouse.move(box.x + 200, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 240, box.y + 130, { steps: 4 });
  await page.mouse.up();
  await expect(chosen).toContainText('50,08023');
  expect(Math.abs((await pin.boundingBox())!.x - before.x - 40)).toBeLessThan(8);
  await page.mouse.click(box.x + 300, box.y + 260);
  await expect(chosen).not.toContainText('50,08023');
  const after = (await pin.boundingBox())!;
  expect(Math.abs(after.x + after.width / 2 - box.x - 300)).toBeLessThan(3);
  expect(Math.abs(after.y + after.height - box.y - 260)).toBeLessThan(3);
  if (process.env['SHOT']) {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: process.env['SHOT'] + '-map.png' });
    await d.getByRole('button', { name: 'Letecký snímek' }).click();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: process.env['SHOT'] + '-photo.png' });
  }
  // poloha zařízení
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 48.15, longitude: 17.1 });
  await d.getByRole('button', { name: 'Moje poloha' }).click();
  await expect(d.getByRole('status')).toContainText('mimo území');
  await context.setGeolocation({ latitude: 50.06, longitude: 14.45 });
  await d.getByRole('button', { name: 'Moje poloha' }).click();
  await expect(chosen).toContainText('50,06000° s. š., 14,45000° v. d.');
  const text = await chosen.textContent();
  await d.getByRole('button', { name: 'Uložit kartu' }).click();
  await d.getByRole('button', { name: 'Karta stavby' }).click();
  await expect(chosen).toHaveText(text!);
  page.once('dialog', (x) => x.accept());
  await d.getByRole('button', { name: 'Zrušit' }).click();
  await page.keyboard.press('Escape');

  await ribbonTab(page, 'Elektro');
  await page.getByTestId('open-energy').click();
  const energy = page.getByRole('dialog', { name: 'Fotovoltaika, baterie a řízení spotřeby' });
  await energy.getByRole('button', { name: 'Převzít z místa stavby: 50,1°' }).click();
  await expect(energy.getByTestId('energy-latitude')).toHaveValue(/^50[.,]1$/);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Realizace', exact: true }).click();
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await d.getByLabel('Datum').fill('2026-12-01');
  await expect(d.getByLabel('Počasí', { exact: true })).toHaveValue(/^ČHMÚ Praha, .*4 až 4 °C$/);
});
