import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { type Page, devices, expect, test } from '@playwright/test';

/**
 * Přejímka dvojčete v prohlížeči (#362): najít plochu, změnit fasádu, den a noc. S ACCEPT_OUT=složka
 * uloží i obrázek a celou 36s prezentaci ve Full HD a časy, postup je v docs/plan/prejimka-dvojcete.md.
 */
const OUT = process.env['ACCEPT_OUT'];
const { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
const phone = { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch };
const HOUSE = readFileSync('../../fixtures/twin/acceptance-a.edc');
const times: Record<string, number | string> = {};
async function timed(name: string, work: () => Promise<unknown>) {
  const from = performance.now();
  await work();
  times[name] = Math.round(performance.now() - from);
}
/** Paměť skriptů v MB po úklidu; paměť grafiky prohlížeč neukáže. */
async function heap(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  await cdp.detach();
  return Math.round(usedSize / 1e6);
}
const save = (name: string) => {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${name}.json`, JSON.stringify(times, null, 2));
};

async function journey(page: Page, name: string) {
  for (const k of Object.keys(times)) delete times[k];
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    ...{ name: 'Dum.edc', mimeType: 'application/zip', buffer: HOUSE },
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
  const view = page.getByTestId('visual-viewport');
  await timed('první obraz', async () => {
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await page.getByTestId('space-view-visual').click();
    await expect(view).toHaveAttribute('data-backend', 'webgl', { timeout: 20_000 });
    await expect(page.getByTestId('visual-stats')).toBeAttached();
  });
  times['grafika'] = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')!;
    const info = gl.getExtension('WEBGL_debug_renderer_info')!;
    return String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  });
  const picked = page.getByTestId('visual-picked');
  // líc se hledá klepáním dolů od středu obrazu, jako to dělá člověk
  const box = (await view.boundingBox())!;
  await timed('vybrat fasádu', async () => {
    for (const y of [0.55, 0.62, 0.7, 0.78]) {
      await view.click({ position: { x: box.width * 0.5, y: box.height * y } });
      if (/^Fasáda/.test((await picked.textContent({ timeout: 2000 }).catch(() => '')) ?? ''))
        break;
    }
    await expect(picked).toContainText('Fasáda');
  });
  await page.getByTestId('visual-product').fill('Omítka A');
  await expect(page.getByTestId('visual-impact')).toContainText('Omítka A');
  await timed('změnit fasádu', async () => {
    await page.getByTestId('visual-apply').click();
    await expect(page.getByTestId('visual-impact')).toHaveCount(0);
  });
  const undo = page.getByRole('button', { name: /^Zpět/ }).first();
  const label = await undo.getAttribute('title');
  await page.getByTestId('sun-date').fill('2027-06-21');
  await page.getByTestId('sun-time').fill('12:00');
  await page.waitForTimeout(700);
  const day = await view.screenshot();
  await timed('přepnout na noc', async () => {
    await page.getByTestId('sun-time').fill('23:30');
    await expect(page.getByTestId('sun-result')).toContainText('pod obzorem');
  });
  await page.waitForTimeout(700);
  const night = await view.screenshot();
  expect(night.equals(day)).toBe(false);
  // den a noc není krok v historii
  expect(await undo.getAttribute('title')).toBe(label);
  if (OUT) {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}/${name}-den.png`, day);
    writeFileSync(`${OUT}/${name}-noc.png`, night);
  }
  times['paměť skriptů MB'] = await heap(page);
}

test('počítač: vybrat fasádu, změnit ji a přepnout den a noc', async ({ page }) => {
  test.setTimeout(600_000);
  await journey(page, 'pocitac');
  if (!OUT) return;
  const file = async (name: string, click: () => Promise<unknown>) => {
    const download = page.waitForEvent('download', { timeout: 550_000 });
    await click();
    await (await download).saveAs(`${OUT}/${name}`);
  };
  await page.getByTestId('image-open').click();
  await page.getByTestId('image-size').selectOption('960x540');
  await timed('obrázek 960 × 540', async () => {
    await page.getByTestId('image-run').click();
    await expect(page.getByTestId('image-result')).toBeVisible({ timeout: 200_000 });
  });
  await file('obrazek.png', () => page.getByTestId('image-save').click());
  await page.keyboard.press('Escape');
  save('pocitac');
  await page.getByTestId('clip-open').click();
  await expect(page.getByTestId('clip-video')).toBeEnabled({ timeout: 60_000 });
  let most = 0;
  const watch = setInterval(
    () =>
      void heap(page).then(
        (v) => (most = Math.max(most, v)),
        () => {},
      ),
    10_000,
  );
  await timed('video 1 080 snímků Full HD', () =>
    file('prezentace.mp4', () => page.getByTestId('clip-video').click()),
  );
  clearInterval(watch);
  times['paměť skriptů při videu MB'] = most;
  times['kodek'] = (await page.getByTestId('clip-info').getAttribute('data-codec')) ?? '';
  save('pocitac');
});

test.describe('telefon', () => {
  test.use(phone);
  test('telefon: dům je vidět hned, stejná cesta bez nápovědy', async ({ page }) => {
    test.setTimeout(60_000);
    await journey(page, 'telefon');
    save('telefon');
  });
});
