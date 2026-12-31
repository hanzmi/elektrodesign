import { expect, test } from '@playwright/test';
import { controlProblems, lowContrast } from './a11y';
import { SIZES, openHouse } from './areas';

test('režim na stavbě: výkres jen ke čtení, údaje prvku, vada z výkresu a cesta zpět', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: SIZES.telefon,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const shot = async (name: string) => {
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
  };
  await openHouse(page);
  // v horní liště je jen na úzké obrazovce, na velké by ubrala místo oblastem
  await page.setViewportSize(SIZES.notebook);
  await expect(page.getByTestId('onsite-enter')).toBeHidden();
  await page.setViewportSize(SIZES.telefon);
  await page.getByTestId('onsite-enter').click();
  const view = page.getByTestId('onsite-view');
  await expect(view.locator('svg')).toBeVisible();
  await expect(page.getByTestId('editor')).toHaveCount(0);
  // výkres dostane většinu obrazovky
  expect((await view.boundingBox())!.height).toBeGreaterThan(SIZES.telefon.height * 0.6);
  await shot('plan');

  await page.getByTestId('quick-search').click();
  await page.getByTestId('quick-search-input').fill('Zásuvka za televizí');
  await page.locator('[data-testid="found-object"][data-kind="device"]').first().click();
  const sheet = page.getByTestId('onsite-sheet');
  await expect(sheet).toContainText('Zásuvka za televizí vlevo od okna');
  await expect(sheet).toContainText('mm nad podlahou');
  await shot('device');

  // přiblížení, posun a klepnutí na místnost nic v projektu nezmění
  const saved = await page.getByTestId('save-state').textContent();
  const scale = async () => Number(await view.getAttribute('data-scale'));
  const before = await scale();
  await page.getByRole('button', { name: 'Oddálit' }).click();
  await expect.poll(async () => (await scale()) / before).toBeCloseTo(1 / 1.5, 2);
  await page.getByRole('button', { name: 'Celé podlaží' }).click();
  const box = (await view.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 340, { steps: 5 });
  await page.mouse.up();
  await expect(sheet).toContainText('Zásuvka za televizí');
  await page.getByRole('button', { name: 'Celé podlaží' }).click();
  await page.getByTestId('quick-search').click();
  await page.getByTestId('quick-search-input').fill('Obývací pokoj');
  await page.locator('[data-testid="found-object"][data-kind="room"]').first().click();
  await expect(sheet).toContainText('m²');
  await expect(page.getByTestId('save-state')).toHaveText(saved!);
  await shot('room');
  const problems = await controlProblems(page);
  const { low } = await lowContrast(page);
  expect({ ...problems, low }).toMatchObject({ name: [], target: [], covered: [], low: [] });

  await sheet.getByRole('button', { name: 'Nahlásit vadu' }).click();
  const site = page.locator('.site-page');
  await expect(site.getByLabel('Podlaží')).not.toHaveValue('');
  await expect(site.getByTestId('place-text')).toContainText('Obývací pokoj');
  await site.getByLabel('Co je potřeba opravit').fill('Prasklá dlaždice');
  await shot('defect');
  await site.getByRole('button', { name: 'Uložit vadu' }).click();
  await expect(site.getByRole('article', { name: 'Prasklá dlaždice' })).toBeVisible();
  await expect(page.getByTestId('onsite-defects')).toHaveAttribute('aria-current', 'page');

  // vyřízená žádost se při dalším návratu na záložku neopakuje
  const current = (id: string) =>
    expect(page.getByTestId(id)).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('onsite-entries').click();
  await current('onsite-entries');
  await page.getByTestId('onsite-defects').click();
  await expect(site.getByRole('article', { name: 'Prasklá dlaždice' })).toBeVisible();
  await page.getByTestId('onsite-overview').click();
  await current('onsite-overview');
  await shot('overview');

  // volba patří zařízení a vydrží i nové načtení
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await expect(view.locator('svg')).toBeVisible();
  await page.getByTestId('onsite-leave').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await context.close();
});

test('režim na stavbě: dva prsty přiblíží výkres kolem svého středu', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: SIZES.telefon,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await openHouse(page);
  await page.getByTestId('onsite-enter').click();
  const view = page.getByTestId('onsite-view');
  await expect(view).toHaveAttribute('data-scale', /\d/);
  const before = Number(await view.getAttribute('data-scale'));
  const box = (await view.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const cdp = await context.newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', gap: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [
              { x: x - gap, y, id: 1 },
              { x: x + gap, y, id: 2 },
            ],
    });
  await send('touchStart', 40);
  for (const gap of [50, 60, 70, 80]) await send('touchMove', gap);
  await send('touchEnd', 0);
  await expect
    .poll(async () => Number(await view.getAttribute('data-scale')) / before)
    .toBeCloseTo(2, 1);
  await expect(page.getByTestId('onsite-sheet')).toHaveCount(0);
  await context.close();
});

test('základy na stavbě: řada po řadě jednou rukou, osobní kontrola a stejné plány v základech', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: SIZES.telefon,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const shot = async (name: string) => {
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
  };
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles('../../fixtures/foundation/house-a.edc');
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A');
  await page.getByTestId('onsite-enter').click();
  await page.getByTestId('onsite-content').selectOption('foundation');
  const part = page.getByTestId('onsite-base-part');
  const title = () => part.locator('option:checked').textContent();
  const view = page.getByTestId('onsite-base-view');
  await expect(view.locator('svg text').first()).toBeAttached();
  await expect.poll(title).toContain('Zemnič: díly');
  await expect(page.getByTestId('onsite-base-prev')).toBeDisabled();

  await part.selectOption({
    label: await part.locator('option', { hasText: 'řada 1 z 2' }).innerText(),
  });
  await expect(view).toContainText('B1');
  expect((await view.boundingBox())!.height).toBeGreaterThan(SIZES.telefon.height * 0.45);
  await shot('base-row');
  await page.getByTestId('onsite-base-check').click();
  await expect(page.getByTestId('onsite-base-check')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(title).toMatch(/^✓/);
  await page.getByTestId('onsite-base-next').click();
  await expect.poll(title).toContain('řada 2 z 2');
  await expect(page.getByTestId('onsite-base-check')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('onsite-base-list').click();
  await expect(page.locator('.onsite-list')).toContainText('Tvárnice 25');
  await shot('base-list');
  await page.getByTestId('onsite-base-list').click();
  const problems = await controlProblems(page);
  const { low } = await lowContrast(page);
  expect({ ...problems, low }).toMatchObject({ name: [], target: [], covered: [], low: [] });

  // značka přežije načtení, projekt se nezměnil
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await page.getByTestId('onsite-content').selectOption('foundation');
  await expect(part.locator('option', { hasText: 'řada 1 z 2' })).toHaveText(/^✓/);

  // stejné plány v pracovní ploše Základy
  await page.getByTestId('onsite-leave').click();
  await page.setViewportSize(SIZES.notebook);
  await page.getByRole('button', { name: 'Stavba', exact: true }).click();
  await page.getByRole('button', { name: 'Základy', exact: true }).click();
  await page.getByTestId('base-onsite').click();
  await expect.poll(title).toContain('Pasy: půdorys');
  await page.getByTestId('base-blocks').click();
  await expect.poll(title).toContain('✓');
  await shot('base-desktop');
  await page.getByTestId('base-onsite').click();
  await expect(page.locator('.base-map')).toBeVisible();
  await context.close();
});
