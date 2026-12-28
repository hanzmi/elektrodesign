import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, pickItem, selectMode } from './helpers';

// Playwright posuvníky v bezhlavém režimu skrývá
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('čelní pohled: tažení posuvníku posouvá plynule a pohled má jediný posuvník', async ({
  page,
}) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await selectMode(page);
  await page.getByTestId('view-panel').click();
  await page.getByRole('button', { name: 'Jistič', exact: true }).click();
  for (let i = 0; i < 5; i++) await page.getByTestId('panel-zoom-in').click();

  const view = page.getByTestId('panel-zoom-box');
  const size = () =>
    view.evaluate((el) => ({
      top: el.scrollTop,
      max: el.scrollHeight - el.clientHeight,
      bar: (el as HTMLElement).offsetWidth - el.clientWidth,
      client: el.clientHeight,
    }));
  await view.evaluate((el) => el.scrollTo(0, 0));
  // jezdec posuvníku se přesune až s dalším vykresleným snímkem, dřív by myš stiskla dráhu
  await view.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  const s = await size();
  expect(s.bar).toBeGreaterThan(5);
  expect(s.max).toBeGreaterThan(100);

  // posuvník jde za myší: každý krok dolů posune pohled dál dolů
  const box = (await view.boundingBox())!;
  const x = box.x + box.width - s.bar / 2;
  const y = box.y + 40;
  await page.mouse.move(x, y);
  await page.mouse.down();
  let last = 0;
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(x, y + i * 10);
    await page.waitForTimeout(50);
    const { top } = await size();
    expect(top).toBeGreaterThan(last);
    last = top;
  }
  await page.mouse.up();
  // pohyb po puštění už nic neposouvá
  await page.mouse.move(x - 200, y + 100, { steps: 3 });
  expect((await size()).top).toBe(last);

  // kolečko nad posuvníkem posouvá, nepřibližuje
  const zoom = page.getByTestId('panel-zoom-value');
  const before = await zoom.textContent();
  await view.evaluate((el) => el.scrollTo(0, 0));
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await size()).top).toBeGreaterThan(0);
  await expect(zoom).toHaveText(before!);

  // po kliknutí na posuvník tažení přístroje pohled neposune
  await view.evaluate((el) => el.scrollTo(0, 0));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
  await view.evaluate((el) => el.scrollTo(0, 40));
  const fa = page.locator('[data-testid="panel-front-device"][data-label="FA01"]');
  const d = (await fa.boundingBox())!;
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
  await page.mouse.down();
  await page.mouse.move(d.x + d.width / 2 + 60, d.y + d.height / 2 + 30, { steps: 3 });
  expect((await size()).top).toBe(40);
  await page.mouse.up();

  // nástroje jsou v řádku záložek, výkres začíná hned pod ním
  const tabs = (await page.getByTestId('panel-sub-front').boundingBox())!;
  expect(box.y - (tabs.y + tabs.height)).toBeLessThan(80);
  if (process.env['FRONT_SHOT']) {
    await page.getByTestId('panel-front-menu').click();
    await page.screenshot({ path: process.env['FRONT_SHOT'] });
    await page.keyboard.press('Escape');
  }

  // okolí čelního pohledu se samo neposouvá
  const outer = await page
    .locator('.panel-view-main')
    .evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(outer).toBeLessThanOrEqual(0);
});
