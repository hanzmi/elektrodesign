import { expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  openConnect,
  pickItem,
  ribbonTab,
  selectMode,
  useTool,
  openView,
  pickProduct,
  openBudget,
  sitePage,
  leaveHome,
} from './helpers';

test('RGB pásek na KNX LED stmívači: kanály, příkon a průřez podle délky kabelu', async ({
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
  await pickItem(page, 'GEN-LED24-RGB');
  await clickMm(page, 1000, 1500);
  await selectMode(page);

  // LED aktor se čtyřmi kanály
  await clickMm(page, 3200, 50);
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-device').first().getByRole('button').first().click();
  await page.getByTestId('pd-kind').selectOption({ label: 'KNX aktor' });
  await page.getByTestId('pd-channel-type').selectOption({ label: 'LED CV' });
  await page.getByTestId('pd-channels').fill('4');
  await page.getByTestId('pd-channels').press('Enter');
  await page.getByTestId('pd-label').fill('AK1');
  await page.getByTestId('pd-label').press('Enter');

  await clickMm(page, 1000, 1500);
  await openConnect(page);
  await page.getByTestId('connect-mode-panel').click();
  await page
    .getByTestId('connect-device')
    .selectOption({ label: 'AK1 · KNX aktor LED CV – volné 4/4' });
  // každá barva má vlastní kanál; dvě na jednom uložit nejdou
  await expect(page.getByTestId('connect-color-1')).toHaveValue('1');
  await expect(page.getByTestId('connect-color-3')).toHaveValue('3');
  await expect(page.getByTestId('connect-color-4')).toHaveCount(0);
  await page.getByTestId('connect-color-3').selectOption('2');
  await expect(page.getByTestId('connect-pair-refusal')).toContainText('vlastní kanál');
  await expect(page.getByTestId('connect-save')).toBeDisabled();
  await page.getByTestId('connect-color-3').selectOption('4');
  if (process.env['SHOT'])
    await page
      .getByTestId('connect-popover')
      .screenshot({ path: `${process.env['SHOT']}-con.png` });
  await page.getByTestId('connect-save').click();
  await expect(page.getByTestId('link-status')).toHaveText('Připojeno: RP/AK1.A+B+D · RP/AK1.A.1');
  await page.getByTestId('connect-popover').getByRole('button', { name: 'Zrušit' }).click();

  for (const [i, w] of ['4,8', '4,8', '4,8'].entries()) {
    await page.getByTestId(`led-watts-${i + 1}`).fill(w);
    await page.getByTestId(`led-watts-${i + 1}`).press('Enter');
  }
  await expect(page.getByTestId('led-watts-sum')).toHaveText('Celkem 14,4 W/m');
  await page.getByTestId('led-length').fill('5');
  await page.getByTestId('led-length').press('Enter');
  await expect(page.getByTestId('led-power')).toHaveText(
    'Všechny barvy naplno: 72 W · společným vodičem V+ teče 3 A',
  );
  await expect(page.getByTestId('led-gap-cable')).toBeVisible();
  await expect(page.getByTestId('led-channels')).toContainText('24 W · 1 A');
  await expect(page.getByTestId('led-channel-no-limit')).toBeVisible();

  // výměna za pásek 12 V CCT: méně kanálů, délka zůstane; zpět vrátí RGB
  await pickProduct(page.getByTestId('strip-swap-to'), 'GEN-LED12-CCT');
  await expect(page.getByTestId('strip-swap')).toContainText('z 24 V na 12 V');
  await expect(page.getByTestId('strip-swap-moved')).toBeVisible();
  await expect(page.getByTestId('strip-swap-dropped')).toHaveCount(0);
  if (process.env['ZZ_SWAP2'])
    await page.getByTestId('strip-swap').screenshot({ path: process.env['ZZ_SWAP2'] });
  await page.getByTestId('strip-swap-apply').click();
  await expect(page.getByTestId('led-watts-sum')).toHaveText('Celkem 14,4 W/m');
  await expect(page.getByTestId('led-watts-3')).toHaveCount(0);
  await expect(page.getByTestId('led-length')).toHaveValue('5');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('led-watts-3')).toBeVisible();
  await expect(page.getByTestId('led-channels')).toContainText('24 W · 1 A');

  // trasa od rozvaděče k pásku
  await ribbonTab(page, 'Elektro');
  await useTool(page, 'Trasa');
  await clickMm(page, 3200, 400);
  await clickMm(page, 1000, 1400);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  await expect(page.getByTestId('led-drops')).toBeVisible();
  await page.getByTestId('led-max-drop').fill('1');
  await page.getByTestId('led-max-drop').press('Enter');
  await expect(page.getByTestId('led-section-result')).toContainText('Doporučený průřez: ');
  await expect(page.getByTestId('led-color-drops').getByRole('listitem')).toHaveCount(3);
  await expect(page.getByTestId('led-method')).toContainText('společným plusem');
  // RGB: společný plus a tři barvy
  await expect(page.getByTestId('led-cable')).toContainText('automaticky: CYKY-O 4×');
  await page.getByTestId('led-section').scrollIntoViewIfNeeded();
  await page.getByTestId('led-method').scrollIntoViewIfNeeded();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-props.png` });

  if (process.env['SHOT']) {
    await pickItem(page, 'GEN-LED24-RGB');
    await page.getByTestId('catalog-search').fill('LED');
    await page.screenshot({ path: `${process.env['SHOT']}-cat.png` });
  }

  await openView(page, 'cables');
  const limit = page.getByTestId('project-led-max-drop');
  await expect(limit).toHaveValue('1');
  await limit.fill('6');
  await limit.press('Enter');
  await openView(page, 'plan');
  await clickMm(page, 1000, 1500);
  await expect(page.getByTestId('led-max-drop')).toHaveValue('6');

  // soupis: pásek v metrech, ne v kusech
  await openBudget(page);
  const strip = sitePage(page).getByRole('row').filter({ hasText: 'GEN-LED24-RGB' });
  await expect(strip.first()).toContainText('5 m');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-bom.png` });
  await leaveHome(page);

  // potřeba pásku proti výkonu zdrojů: nejdřív zdroj chybí, pak stačí
  const shot = process.env['SHOT'];
  await selectMode(page);
  await ribbonTab(page, 'Elektro');
  // bez zdroje ani mimo rozvaděč se bilance neukazuje
  const bars = page.getByTestId('dc-bars');
  await expect(bars).toHaveCount(0);
  if (shot) await page.screenshot({ path: `${shot}-dc1.png` });
  await clickMm(page, 3200, 50);
  await page
    .getByTestId('panel-device')
    .filter({ hasText: 'AK1' })
    .getByRole('button')
    .first()
    .click();
  await expect(page.getByTestId('pd-no-dc')).toBeVisible();
  // proud kanálu: barva odebírá 1 A
  await page.getByTestId('pd-channel-max').fill('0,8');
  await page.getByTestId('pd-channel-max').press('Enter');
  await expect(page.getByTestId('led-channel-over')).toHaveCount(3);
  if (shot) await page.screenshot({ path: `${shot}-over.png` });
  await page.getByTestId('pd-channel-max').fill('4');
  await page.getByTestId('pd-channel-max').press('Enter');
  await expect(page.getByTestId('led-channel-over')).toHaveCount(0);
  await expect(page.getByTestId('led-channels')).toContainText('1 z 4 A');
  await page.getByTestId('pd-add-dc').click();
  await expect(page.getByTestId('pd-no-dc')).toHaveCount(0);
  await page
    .getByTestId('panel-device')
    .filter({ has: page.locator('strong', { hasText: 'GD01' }) })
    .getByRole('button')
    .first()
    .click();
  await expect(page.getByTestId('pd-dc-voltage')).toHaveValue('24');
  await page.getByTestId('pd-dc-power').fill('60');
  await page.getByTestId('pd-dc-power').press('Enter');
  await expect(bars).toContainText('chybí 12 W');
  await page.getByTestId('pd-dc-power').fill('150');
  await page.getByTestId('pd-dc-power').press('Enter');
  await expect(bars).toContainText('72 / 150 W');
  await expect(page.getByTestId('dc-bars')).toContainText('volných 78 W');
  if (shot) await page.screenshot({ path: `${shot}-zdroje.png` });
  await openView(page, 'panel');
  await expect(page.getByTestId('dc-bars')).toContainText('72 / 150 W');

  // jistič zdroje, zdroj sběrnice a zapojení v čelním pohledu
  await openView(page, 'plan');
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  await expect(bars).toHaveCount(0);
  await clickMm(page, 3200, 50);
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-add-knxPsu').click();
  await openView(page, 'panel');
  await page.getByRole('button', { name: 'Rozložit automaticky' }).click();
  const device = (label: string) =>
    page.locator(`[data-testid="panel-front-device"][data-label="${label}"]`);
  await device('GD01').click();
  await page.getByTestId('pd-fed-from').selectOption({ index: 1 });
  await device('G01').click();
  await page.getByTestId('pd-fed-from').selectOption({ index: 1 });
  for (const pole of ['L', 'N', 'PE'])
    await expect(device('G01').locator(`[data-testid="pf-port"][data-pole="${pole}"]`)).toHaveCount(
      1,
    );
  await expect(page.getByTestId('panel-pe-feed')).toHaveCount(2);
  const led = device('AK1');
  for (const pole of ['A', 'B', 'C', 'D', 'V+', 'GND'])
    await expect(led.locator(`[data-testid="pf-port"][data-pole="${pole}"]`)).toHaveCount(1);
  await expect(led.getByTestId('pf-knx')).toHaveCount(1);
  await expect(page.locator('[data-testid="panel-wire"][data-kind="dc"] path')).toHaveCount(2);
  await expect(page.locator('[data-testid="panel-wire"][data-kind="supply"]')).toHaveCount(2);
  await expect(page.getByTestId('panel-knx-bus')).toHaveCount(1);
  await page
    .getByTestId('panel-front')
    .locator('.pf-box')
    .click({ position: { x: 4, y: 4 } });
  if (shot) await page.getByTestId('panel-front').screenshot({ path: `${shot}-front.png` });
  await led.click();
  await expect(page.getByTestId('pd-fed-from')).toContainText('automaticky: GD01');
  if (shot) await page.screenshot({ path: `${shot}-dc2.png` });

  // aktor snese méně než zdroj: pojistková svorka v přívodu V+ a kontrola vložky
  await expect(page.getByTestId('panel-fuse')).toHaveCount(0);
  await page.getByTestId('pd-input-max').fill('5');
  await page.getByTestId('pd-input-max').press('Enter');
  await expect(page.getByTestId('pd-fuse-state')).toContainText(
    'Zdroj GD01 dá až 6,25 A, aktor snese 5 A',
  );
  await expect(page.getByTestId('panel-fuse')).toHaveCount(1);
  // kanály dají 4 × 4 A, ale celý aktor snese jen 5 A
  await expect(page.getByTestId('pd-fuse-auto')).toContainText('počítá se 5 A');
  await expect(page.getByTestId('panel-fuse')).toContainText('5 A');
  await page.getByTestId('pd-fuse').fill('4');
  await page.getByTestId('pd-fuse').press('Enter');
  await expect(page.getByTestId('pd-fuse-auto')).toHaveCount(0);
  await expect(page.getByTestId('panel-fuse')).toContainText('4 A');
  await expect(page.getByTestId('panel-terminal-blocks')).toContainText('pojistkové svorky: 1 ks');
  await expect(page.locator('[data-testid="panel-wire"][data-kind="dc"] path')).toHaveCount(3);

  // druhý stejný zdroj v paralelním provozu se propojí a aktor má společný výkon
  await device('GD01').click();
  await page.getByTestId('pd-parallel').check();
  await expect(page.getByTestId('pd-parallel-state')).toContainText('není další zdroj');
  await page.getByTestId('pd-duplicate').click();
  await expect(page.getByTestId('pd-parallel-state')).toContainText('GD01, společný výkon 300 W');
  await expect(page.locator('[data-testid="panel-wire"][data-kind="dcParallel"] path')).toHaveCount(
    2,
  );
  await device('AK1').click();
  await expect(page.getByTestId('pd-fuse-state')).toContainText('GD01 + GD02 dá až 12,5 A');
  if (shot) await page.screenshot({ path: `${shot}-fuse.png` });

  // pojistka se přetáhne ze svorek na lištu a zpět
  const fuse = (await page.getByTestId('panel-fuse').boundingBox())!;
  const free = (await page
    .locator('[data-testid="panel-slot"][data-row="1"][data-index="10"]')
    .boundingBox())!;
  const drag = async (x: number, y: number, x2: number, y2: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x2, y2, { steps: 6 });
    await page.mouse.up();
  };
  const mid = fuse.y + fuse.height * 0.7;
  await drag(fuse.x + fuse.width / 2, mid, free.x + free.width * 0.25, free.y + free.height / 2);
  await expect(page.getByTestId('panel-fuse')).toHaveCount(0);
  await expect(device('F AK1')).toHaveAttribute('data-index', '10');
  await expect(page.locator('[data-testid="panel-wire"][data-kind="dc"] path')).toHaveCount(3);
  // pojistka kopie aktoru se vejde do druhé půlky téhož modulu
  await device('AK1').click({ position: { x: 20, y: 60 } });
  await page.getByTestId('pd-duplicate').click();
  const second = (await page.getByTestId('panel-fuse').boundingBox())!;
  const half = (await page
    .locator('[data-testid="panel-slot"][data-row="1"][data-index="10"]')
    .boundingBox())!;
  await drag(
    second.x + second.width / 2,
    second.y + second.height * 0.7,
    half.x + half.width * 0.75,
    half.y + half.height / 2,
  );
  await expect(device('F AK2')).toHaveAttribute('data-index', '10.5');
  await expect(device('F AK1')).toHaveAttribute('data-index', '10');
  if (shot) await page.screenshot({ path: `${shot}-fuse-rail.png` });
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(device('AK2')).toHaveCount(0);
  const on = (await device('F AK1').boundingBox())!;
  await drag(on.x + on.width / 2, on.y + on.height / 2, fuse.x + fuse.width / 2, mid);
  await expect(page.getByTestId('panel-fuse')).toHaveCount(1);
  await expect(device('F AK1')).toHaveCount(0);
});

test('zapojená dvojice jednobarevných pásků vyměněná v Osvětlení za CCT dostane druhý kanál', async ({
  page,
}) => {
  await newProject(page);
  await page.getByTestId('guide-draw').click();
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
  await page.getByTestId('guide-rooms').click();
  await page.keyboard.press('Escape');
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-LED24-1');
  await clickMm(page, 1000, 1500);
  await clickMm(page, 2400, 1500);
  await selectMode(page);
  await clickMm(page, 3200, 50);
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-device').first().getByRole('button').first().click();
  await page.getByTestId('pd-kind').selectOption({ label: 'KNX aktor' });
  await page.getByTestId('pd-channel-type').selectOption({ label: 'LED CV' });
  await page.getByTestId('pd-channels').fill('4');
  await page.getByTestId('pd-channels').press('Enter');
  await clickMm(page, 1000, 1500);
  await openConnect(page);
  await page.getByTestId('connect-mode-panel').click();
  await page.getByTestId('connect-device').selectOption({ index: 1 });
  await expect(page.getByTestId('connect-color-2')).toHaveCount(0);
  await page.getByTestId('connect-save').click();
  await page.getByTestId('connect-popover').getByRole('button', { name: 'Zrušit' }).click();

  await page.getByTestId('area-wiring').click();
  await page.getByRole('button', { name: 'Osvětlení', exact: true }).click();
  await page.getByLabel('Spojit pásky').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Spojit světlo' }).click();
  const lux = page.locator('dialog.lux');
  await expect(lux.getByTestId('strip-kind')).toHaveText('Teď použitý: 1 barva');
  await expect(lux.getByTestId('strip-swap-pending')).toHaveCount(0);
  await pickProduct(lux.getByTestId('strip-swap-to'), 'GEN-LED24-CCT');
  // okno výběru zavře jen sebe
  await expect(lux).toBeVisible();
  await expect(lux.getByTestId('strip-swap-next')).toHaveText(/^CCT · /);
  await expect(lux.getByTestId('strip-swap-pending')).toBeVisible();
  if (process.env['ZZ_KIND'])
    await lux.locator('aside').last().screenshot({ path: process.env['ZZ_KIND'] });
  await lux.getByTestId('strip-swap-apply').click();
  await expect(lux.getByTestId('strip-kind')).toHaveText('Teď použitý: CCT');
  await lux.getByRole('button', { name: 'Zavřít', exact: true }).click();

  await clickMm(page, 1000, 1500);
  await openConnect(page);
  await expect(page.getByTestId('connect-color-1')).toHaveValue('1');
  await expect(page.getByTestId('connect-color-2')).toHaveValue('2');
});

test('délka pásku proti výrobci, napájení z obou konců a nákup rolí a profilů', async ({
  page,
}) => {
  await newProject(page);
  await pickItem(page, 'GEN-LED24-1');
  await clickMm(page, 1000, 1500);
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  const set = async (id: string, value: string) => {
    await page.getByTestId(id).fill(value);
    await page.getByTestId(id).press('Enter');
  };
  await set('led-watts', '12');
  await set('led-length', '8');
  await page.getByTestId('strip-spec').click();
  await set('strip-maxRunM', '5');
  await set('strip-rollM', '5');
  await set('strip-loopOhmPerM', '0,05');
  await set('strip-forwardV', '18');
  await expect(page.getByTestId('strip-length')).toContainText('Pomůže napájení z obou konců');
  await page.getByTestId('strip-both').check();
  await expect(page.getByTestId('strip-length')).toContainText('4 m z dovolených 5 m');
  await expect(page.getByTestId('strip-drop')).toContainText('nejnižší jas');
  await expect(page.getByTestId('strip-buy')).toContainText('5 m: 2');
  await page.getByTestId('strip-mounting').click();
  await set('strip-stick', '2');
  await expect(page.getByTestId('strip-sticks')).toContainText('2 m: 4');
  if (process.env['SHOT'])
    await page.getByTestId('led-section').screenshot({ path: `${process.env['SHOT']}-strip.png` });
});
