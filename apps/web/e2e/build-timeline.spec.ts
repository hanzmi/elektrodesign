import { readFileSync } from 'node:fs';
import { type Project, createSeededIdGenerator, execute, saveStages } from '@ed/core';
import { loadEdc, saveEdc } from '@ed/io';
import { type Page, expect, test } from '@playwright/test';

test.setTimeout(90_000);
const shot = async (page: Page, name: string) => {
  if (process.env['SHOTS'])
    await page.getByTestId('visual-viewport').screenshot({ path: `/tmp/shots/${name}.png` });
};
function house(): Project {
  const { project } = loadEdc(readFileSync('../../fixtures/foundation/house-a.edc'));
  const stage = {
    ...{ id: 'zaklady', name: 'Základy', state: 'todo' as const, budgetCents: null, note: '' },
    ...{ from: '2027-04-01', to: '2027-04-10', tasks: [], docs: [] },
  };
  return execute(project, saveStages({ stages: [stage] }), {
    ids: createSeededIdGenerator(5),
    actor: 'user',
  }).state;
}
async function open(page: Page) {
  const p = house();
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    ...{ name: 'Dum.edc', mimeType: 'application/zip' },
    buffer: Buffer.from(saveEdc(p)),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue(p.name);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.getByTestId('space-view-visual').click();
  await expect(page.getByTestId('visual-viewport')).toHaveAttribute('data-backend', 'webgl', {
    timeout: 20_000,
  });
  await page.getByTestId('build-panel').locator('summary').first().click();
  await page.getByTestId('build-on').check();
}

test('stavba v čase: zemnič před betonáží, dočasně skrytá deska a návrat beze změny projektu', async ({
  page,
}) => {
  await open(page);
  const undo = page.getByRole('button', { name: /^Zpět/ }).first();
  const now = page.getByTestId('build-now');
  const total = await page.getByTestId('build-total').textContent();
  await expect(now).toHaveText('Před začátkem stavby');
  await page.getByTestId('build-step-rebar').getByRole('button').click();
  await expect(now).toHaveAttribute('data-step', 'rebar');
  await expect(page.getByTestId('build-check')).toContainText('Výztuž a sítě');
  await page.waitForTimeout(400);
  await shot(page, 'build-rebar');
  await page.getByTestId('build-next').click();
  await expect(now).toHaveAttribute('data-step', 'slab');
  await page.waitForTimeout(400);
  await shot(page, 'build-slab');
  await page.getByTestId('build-lift-slab').check();
  await page.waitForTimeout(400);
  await shot(page, 'build-lifted');
  await page.getByTestId('build-restore').click();
  await expect(page.getByTestId('build-lift-slab')).not.toBeChecked();
  // klávesnice posouvá čas zpět
  await page.getByTestId('build-slider').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(now).toHaveAttribute('data-step', 'rebar');
  await page.getByTestId('build-play').click();
  await expect(now).toHaveAttribute('data-step', 'slab');
  await page.getByTestId('build-play').click();
  expect(await page.getByTestId('build-total').textContent()).toBe(total);
  await expect(undo).toBeDisabled();
});

test('úprava postupu: etapa dá termín, kruh nejde uložit, Zpět vrátí výchozí', async ({ page }) => {
  await open(page);
  const slab = page.getByTestId('build-step-slab');
  await expect(slab).toHaveAttribute('data-state', 'undated');
  await page.getByTestId('build-edit').click();
  const row = page.getByTestId('build-plan-slab');
  await row.getByLabel('Etapa harmonogramu').selectOption({ label: 'Základy' });
  await row.getByText(/^Navazuje na/).click();
  await row.getByRole('checkbox', { name: 'Střecha' }).check();
  await expect(page.getByTestId('build-plan-save')).toBeDisabled();
  await expect(page.getByText('Návaznosti kroků vedou do kruhu.')).toBeVisible();
  await row.getByRole('checkbox', { name: 'Střecha' }).uncheck();
  await page.getByTestId('build-plan-save').click();
  await expect(slab).toHaveAttribute('data-state', 'planned');
  await expect(slab).toContainText('10. 4. 2027');
  await page.getByTestId('build-mode').selectOption('day');
  await expect(slab).toHaveAttribute('data-built', 'false');
  await page.getByTestId('build-next').click();
  await expect(slab).toHaveAttribute('data-built', 'true');
  await expect(page.getByTestId('build-step-walls')).toHaveAttribute('data-built', 'false');
  await page.getByRole('button', { name: /^Zpět/ }).first().click();
  await expect(slab).toHaveAttribute('data-state', 'undated');
});
