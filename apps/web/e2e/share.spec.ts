import { type BrowserContext, expect, test } from '@playwright/test';
import { ORIGIN, shareServer } from '../../../worker/share-memory';
import { controlProblems, lowContrast } from './a11y';
import { SIZES, openHouse } from './areas';

test('stavba se přenese do telefonu, vada se vrátí do počítače a obě změny zůstanou', async ({
  browser,
}) => {
  const server = shareServer();
  const connect = (c: BrowserContext) =>
    c.route('**/api/share/**', async (route) => {
      const req = route.request();
      const body = req.postDataBuffer();
      const { pathname } = new URL(req.url());
      const res = await server.handle(
        new Request(ORIGIN + pathname, {
          method: req.method(),
          headers: { ...(await req.allHeaders()), origin: ORIGIN },
          ...(body && { body: new Uint8Array(body) as unknown as string }),
        }),
      );
      await route.fulfill({
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: Buffer.from(await res.arrayBuffer()),
      });
    });
  const shot = async (p: typeof pc, name: string) => {
    if (process.env['SHOT']) await p.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
  };
  const desk = await browser.newContext({
    viewport: SIZES.notebook,
    serviceWorkers: 'block',
  });
  await connect(desk);
  const pc = await desk.newPage();
  await openHouse(pc);
  await pc.getByTestId('area-home').click();
  await pc.getByTestId('home-files').click();
  await pc.getByTestId('share-start').click();
  await expect(pc.getByTestId('share-qr')).toBeVisible();
  const link = await pc.getByTestId('share-link').inputValue();
  await shot(pc, 'pc');
  const problems = await controlProblems(pc);
  const { low } = await lowContrast(pc);
  expect({ ...problems, low }).toMatchObject({ name: [], target: [], covered: [], low: [] });

  const mobile = await browser.newContext({
    viewport: SIZES.telefon,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  await connect(mobile);
  const phone = await mobile.newPage();
  await phone.goto(link);
  // klíč nezůstane v adrese a nic se neotevře bez potvrzení
  await expect(phone.getByTestId('share-bar')).toContainText('sdílené stavbě');
  expect(new URL(phone.url()).hash).toBe('');
  await shot(phone, 'invite');
  await phone.getByTestId('share-accept').click();
  await expect(phone.getByLabel('Název projektu')).toHaveValue(/^Rekonstrukce/);
  await expect(phone.getByTestId('share-bar')).toHaveCount(0);

  await phone.getByTestId('onsite-enter').click();
  await phone.getByTestId('onsite-defects').click();
  const site = phone.locator('.site-page');
  await site.getByRole('button', { name: '+ Vada' }).click();
  await site.getByLabel('Co je potřeba opravit').fill('Prasklá dlaždice');
  await site.getByRole('button', { name: 'Uložit vadu' }).click();
  await expect(phone.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await phone.getByTestId('onsite-leave').click();
  await phone.getByTestId('area-home').click();
  await phone.getByTestId('home-files').click();
  await phone.getByTestId('share-sync').click();
  await expect(phone.getByTestId('share-sync')).not.toHaveAttribute('aria-busy');
  await shot(phone, 'phone');

  // počítač mezitím stavbu přejmenoval
  await pc.getByLabel('Název projektu').fill('Dům po dohodě');
  await pc.getByLabel('Název projektu').press('Enter');
  await expect(pc.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await pc.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(pc.getByTestId('share-bar')).toContainText('nové změny');
  await shot(pc, 'news');
  await pc.getByTestId('share-accept').click();
  await expect(pc.getByTestId('share-bar')).toHaveCount(0);
  await expect(pc.getByLabel('Název projektu')).toHaveValue('Dům po dohodě');
  await pc.getByTestId('area-site').click();
  await pc.locator('.site-page').getByRole('tab', { name: 'Vady', exact: true }).click();
  await expect(pc.getByRole('article', { name: 'Prasklá dlaždice' })).toBeVisible();

  await phone.getByTestId('share-sync').click();
  await expect(phone.getByLabel('Název projektu')).toHaveValue('Dům po dohodě');

  // stejný odkaz podruhé otevře stavbu, která už v telefonu je, a nezaloží další
  await phone.getByPlaceholder('Např. Rodinný dům Brno').fill('Chata');
  await phone.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await expect(phone.getByLabel('Název projektu')).toHaveValue('Chata');
  await phone.evaluate((hash) => (location.hash = hash), new URL(link).hash);
  await phone.getByTestId('share-accept').click();
  await expect(phone.getByLabel('Název projektu')).toHaveValue('Dům po dohodě');
  await expect(phone.getByTestId('share-bar')).toContainText('nové změny');
  await phone.getByTestId('share-accept').click();
  await expect(phone.getByTestId('share-bar')).toHaveCount(0);
  await phone.getByTestId('area-home').click();
  await phone.getByTestId('home-files').click();
  await expect(phone.locator('.building')).toHaveCount(2);
  // seznam ukazuje i otevřenou stavbu
  await expect(phone.locator('.building', { hasText: 'Dům po dohodě' })).toHaveCount(1);

  // obnovená záloha je další kopie: sama se do telefonu nepošle
  await pc.getByTestId('area-home').click();
  await pc.getByTestId('home-files').click();
  await pc.getByTestId('home-item-backup').getByRole('button').click();
  const backup = pc.getByTestId('backup').first();
  await backup.getByRole('button', { name: 'Obnovit', exact: true }).click();
  await backup.getByRole('button', { name: 'Obnovit jako samostatnou stavbu' }).click();
  await expect(pc.getByText('Obnovena záloha')).toBeVisible();
  await pc.getByTestId('area-home').click();
  await expect(pc.getByText('víc kopií této stavby')).toBeVisible();
  await shot(pc, 'copies');

  // konec sdílení smaže kopii na serveru, druhé zařízení se to dozví
  pc.on('dialog', (d) => d.accept());
  await pc.getByTestId('area-home').click();
  await pc.getByTestId('share-stop').click();
  await expect(pc.getByTestId('share-start')).toBeVisible();
  expect(server.rows.size).toBe(0);
  await phone.getByTestId('share-sync').click();
  await expect(phone.getByText('Sdílená stavba na serveru už není')).toBeVisible();
  await desk.close();
  await mobile.close();
});
