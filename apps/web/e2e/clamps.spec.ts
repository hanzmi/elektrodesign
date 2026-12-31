import { expect, test } from '@playwright/test';

test('dvojité svorky: detail spoje, úprava kót, chybějící svorka, požadavky a zápis kontroly', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles('../../fixtures/clamps/house-clamps.edc');
  await expect(page.getByLabel('Název projektu')).toHaveValue('Zkušební spoje');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const view = page.getByTestId('foundation-page');
  await view.getByTestId('base-earth').click();
  await view.getByTestId('earth-joint-mark').first().click();
  const detail = view.getByTestId('clamp-detail');
  const facts = detail.getByTestId('clamp-facts');
  const dim = (id: string) => detail.getByTestId(`clamp-dim-${id}`);
  const commit = async (id: string, value: string) => {
    await detail.getByTestId(id).fill(value);
    await detail.getByTestId(id).press('Enter');
  };
  await expect(detail.locator('h5')).toContainText('U1 · 2 ks');
  await expect(dim('step:A-B')).toContainText('100');
  await expect(dim('gap:A-B')).toContainText('60');
  await expect(dim('edge:A:start')).toContainText('30');
  await detail.scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps.png' });

  // zkrácený přesah: druhá svorka vyčnívá přesně o 10 mm
  await dim('lap').click();
  await detail.getByTestId('clamp-edit-value').fill('160');
  await detail.getByTestId('clamp-edit-save').click();
  await expect(facts).toContainText('Svorka B vyčnívá za konec přesahu o 10 mm');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps-out.png' });
  await detail.getByTestId('clamp-reset').click();
  await expect(facts).not.toContainText('vyčnívá');

  // tažením se posune jedna svorka, druhá zůstane
  await detail.getByTestId('clamp-drawing').evaluate((x) => x.scrollIntoView({ block: 'center' }));
  const body = (await detail.getByTestId('clamp-body-top-B').boundingBox())!;
  await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2);
  await page.mouse.down();
  await page.mouse.move(body.x + body.width / 2 + 12, body.y + body.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect(detail.getByTestId('clamp-axis-A')).toHaveValue('50');
  await expect(detail.getByTestId('clamp-axis-B')).not.toHaveValue('150');
  await detail.getByTestId('clamp-reset').click();

  // chybějící svorka je prázdná pozice, ochrana jde skrýt
  await detail.getByTestId('clamp-fitted-B').uncheck();
  await expect(facts).toContainText('1 ze 2 svorek, chybí B');
  await expect(detail.locator('[data-role=missing]')).not.toHaveCount(0);
  await detail.getByTestId('clamp-guard').click();
  await expect(detail.locator('[data-role=protect]')).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps-missing.png' });
  await detail.getByTestId('clamp-fitted-B').check();

  // požadavek projektu normu nepotvrdí
  const rules = detail.getByTestId('clamp-rules');
  await expect(rules).toContainText('Normový požadavek neověřen');
  await view.getByTestId('earth-rules').click();
  await view.getByTestId('earth-rule-two').click();
  await expect(rules).toContainText('Projekt požaduje 2 ks · zakresleno 2 ks · splněno');
  await expect(rules).toContainText('Normový požadavek neověřen');
  await view.getByTestId('earth-rule').first().scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps-rules.png' });

  // zapsaná kontrola pozná pozdější změnu
  await detail.getByTestId('clamp-check-by').fill('Montér');
  await detail.getByTestId('clamp-check-save').click();
  await expect(detail.getByTestId('clamp-check')).toContainText('Montér');
  await commit('clamp-axis-B', '145');
  await expect(detail.getByTestId('clamp-check')).toContainText('⚠');

  // vývod: stejný detail pro druhý spoj
  await detail.getByTestId('clamp-kind-tee').click();
  await expect(detail.locator('h5')).toContainText('U2 · 2 ks');
  await detail.scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps-lead.png' });

  // montážní list ukazuje totéž
  await view.getByTestId('base-onsite').click();
  const part = view.getByTestId('onsite-base-part');
  const label = await part.locator('option', { hasText: 'U1' }).first().innerText();
  await part.selectOption({ label });
  const sheet = view.getByTestId('onsite-base-view');
  await expect(sheet).toContainText('95');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps-sheet.png' });
  await view.getByTestId('onsite-base-list').click();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps-sheet-list.png' });
  await view.getByTestId('base-onsite').click();

  await page.setViewportSize({ width: 390, height: 800 });
  await detail.scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps-phone.png' });
});

test('spoj uzemnění se otevře i ze svislého řezu', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles('../../fixtures/foundation/house-a.edc');
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const view = page.getByTestId('foundation-page');
  await view.getByTestId('base-earth').click();
  const mark = (await view.getByTestId('earth-joint-mark').first().boundingBox())!;
  await view.getByTestId('base-pin').click();
  await page.mouse.click(mark.x + mark.width / 2, mark.y + mark.height / 2);
  await view.getByTestId('base-cut').click();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps-section.png' });
  await view.getByTestId('section-joint').first().locator('path').click();
  await expect(view.getByTestId('clamp-drawing')).toBeInViewport();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-clamps-section.png' });
});
