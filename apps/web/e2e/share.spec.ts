import { type BrowserContext, type Page, expect, test } from '@playwright/test';
import { ORIGIN, shareServer } from '../../../worker/share-memory';
import { controlProblems, lowContrast } from './a11y';
import { SIZES, openHouse } from './areas';

/** Kontext napojený na server v paměti testu. */
async function connect(c: BrowserContext, server: ReturnType<typeof shareServer>) {
  await c.route('**/api/share/**', async (route) => {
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
  return c.newPage();
}
const shot = async (p: Page, name: string) => {
  if (process.env['SHOT']) await p.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
};
const home = async (p: Page) => {
  await p.getByTestId('area-home').click();
  await p.getByTestId('home-files').click();
};
/** Změny se jinak ohlásí samy do minuty. */
const look = (p: Page) => p.evaluate(() => window.dispatchEvent(new Event('online')));

test('majitel pozve řemeslníka: vidí výkres a vady, ceny ne, a změny obou se spojí', async ({
  browser,
}) => {
  const server = shareServer();
  const desk = await browser.newContext({ viewport: SIZES.notebook, serviceWorkers: 'block' });
  const pc = await connect(desk, server);
  pc.on('dialog', (d) => void d.accept());
  await openHouse(pc);
  await home(pc);
  await pc.getByTestId('share-name').fill('Eva Majitelka');
  await pc.getByTestId('share-start').click();
  await expect(pc.getByTestId('share-person')).toContainText('Eva Majitelka (vy)');
  await pc.getByTestId('share-add').click();
  await pc.getByTestId('share-new-name').fill('Petr Zedník');
  await shot(pc, 'rights');
  await pc.getByTestId('share-invite').click();
  await expect(pc.getByTestId('share-qr')).toBeVisible();
  await expect(pc.getByTestId('share-person')).toHaveCount(2);
  const link = await pc.getByTestId('share-link').inputValue();
  await pc.getByTestId('share-link').scrollIntoViewIfNeeded();
  await shot(pc, 'invite');
  const problems = await controlProblems(pc);
  const { low } = await lowContrast(pc);
  expect({ ...problems, low }).toMatchObject({ name: [], target: [], covered: [], low: [] });

  const mobile = await browser.newContext({
    viewport: SIZES.telefon,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  const phone = await connect(mobile, server);
  phone.on('dialog', (d) => void d.accept());
  await phone.goto(link);
  // klíče nezůstanou v adrese a nic se neotevře bez potvrzení
  await expect(phone.getByTestId('share-bar')).toContainText('sdílené stavbě');
  expect(new URL(phone.url()).hash).toBe('');
  await phone.getByTestId('share-accept').click();
  await expect(phone.getByLabel('Název projektu')).toHaveValue(/^Rekonstrukce/);
  await expect(phone.getByTestId('share-bar')).toHaveCount(0);

  // peníze v Řízení nejsou, výkres jde jen číst
  await phone.getByTestId('area-site').click();
  const tabs = phone.locator('.site-page');
  await expect(tabs.getByRole('tab', { name: 'Vady', exact: true })).toBeVisible();
  for (const name of ['Smlouvy', 'Rozpočet', 'Výdaje'])
    await expect(tabs.getByRole('tab', { name, exact: true })).toHaveCount(0);
  await shot(phone, 'site');
  await phone.getByLabel('Název projektu').fill('Přejmenováno');
  await phone.getByLabel('Název projektu').press('Enter');
  const refused = phone.getByTestId('share-refused');
  await expect(refused).toContainText('můžete v této sdílené stavbě jen číst');
  await shot(phone, 'refused');
  await expect(phone.getByLabel('Název projektu')).toHaveValue(/^Rekonstrukce/);
  await refused.getByRole('button').click();

  await phone.getByTestId('onsite-enter').click();
  await phone.getByTestId('onsite-defects').click();
  const site = phone.locator('.site-page');
  await site.getByRole('button', { name: '+ Vada' }).click();
  await site.getByLabel('Co je potřeba opravit').fill('Prasklá dlaždice');
  await site.getByRole('button', { name: 'Uložit vadu' }).click();
  await expect(phone.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await look(phone);

  // majitelka mezitím stavbu přejmenovala
  await pc.getByTestId('share-hide').click();
  await pc.getByLabel('Název projektu').fill('Dům po dohodě');
  await pc.getByLabel('Název projektu').press('Enter');
  await expect(pc.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await expect(async () => {
    await look(pc);
    await expect(pc.getByTestId('share-bar')).toContainText('Záznamy ze stavby (Petr Zedník)', {
      timeout: 1000,
    });
  }).toPass();
  await shot(pc, 'news');
  await pc.getByTestId('share-accept').click();
  await expect(pc.getByTestId('share-bar')).toHaveCount(0);
  await expect(pc.getByLabel('Název projektu')).toHaveValue('Dům po dohodě');
  await pc.getByTestId('area-site').click();
  await pc.locator('.site-page').getByRole('tab', { name: 'Vady', exact: true }).click();
  await expect(pc.getByRole('article', { name: 'Prasklá dlaždice' })).toBeVisible();

  await phone.getByTestId('onsite-leave').click();
  await home(phone);
  await phone.getByTestId('share-sync').click();
  await expect(phone.getByLabel('Název projektu')).toHaveValue('Dům po dohodě');
  await expect(phone.getByTestId('share-add')).toHaveCount(0);
  await shot(phone, 'people');

  // použitý odkaz už nikoho dalšího nepustí
  await phone.evaluate((hash) => (location.hash = hash), new URL(link).hash);
  await phone.getByTestId('share-accept').click();
  await expect(phone.getByTestId('share-bar')).toContainText('Pozvánka už neplatí');
  await phone.getByTestId('share-bar').getByRole('button', { name: 'Později' }).click();

  // s právem na peníze přijde nový odkaz, stavba v telefonu se jen doplní
  await home(pc);
  const petr = pc.getByTestId('share-person').filter({ hasText: 'Petr Zedník' });
  await petr.getByRole('button', { name: 'Změnit práva' }).click();
  await petr.getByTestId('share-right-money').selectOption('read');
  await petr.getByRole('button', { name: 'Uložit práva' }).click();
  await expect(petr).toContainText('Peníze a smlouvy: jen čte');
  const more = new URL(await pc.getByTestId('share-link').inputValue());
  await phone.evaluate((hash) => (location.hash = hash), more.hash);
  await phone.getByTestId('share-accept').click();
  await expect(phone.getByTestId('share-bar')).toHaveCount(0);
  await phone.getByTestId('area-site').click();
  await expect(tabs.getByRole('tab', { name: 'Smlouvy', exact: true })).toBeVisible();
  await home(phone);
  await expect(phone.locator('.building')).toHaveCount(1);

  // obnovená záloha je další kopie: sama se ostatním nepošle
  await home(pc);
  await pc.getByTestId('home-item-backup').getByRole('button').click();
  const backup = pc.getByTestId('backup').first();
  await backup.getByRole('button', { name: 'Obnovit', exact: true }).click();
  await backup.getByRole('button', { name: 'Obnovit jako samostatnou stavbu' }).click();
  await expect(pc.getByText('Obnovena záloha')).toBeVisible();
  await pc.getByTestId('area-home').click();
  await expect(pc.getByText('víc kopií této stavby')).toBeVisible();

  // odebraný člověk se to dozví a stavba mu zůstane
  await petr.getByRole('button', { name: 'Odebrat' }).click();
  await expect(petr).toHaveCount(0);
  await phone.getByTestId('share-sync').click();
  await expect(phone.getByText('Přístup ke sdílené stavbě vám skončil')).toBeVisible();
  await phone.getByRole('button', { name: 'Zapomenout sdílení' }).click();
  await expect(phone.getByTestId('share-start')).toBeVisible();
  await expect(phone.getByLabel('Název projektu')).toHaveValue('Dům po dohodě');

  // konec sdílení smaže kopii na serveru
  await pc.getByTestId('share-stop').click();
  await expect(pc.getByTestId('share-start')).toBeVisible();
  for (const { rows } of server.rooms.values()) expect(rows.size).toBe(0);
  await desk.close();
  await mobile.close();
});
