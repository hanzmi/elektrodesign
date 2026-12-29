import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';
import { loadEdc } from '@ed/io';
import {
  clickMm,
  drawPolyline,
  leaveHome,
  newProject,
  openView,
  pickItem,
  ribbonTab,
  selectMode,
  toggleProposal,
} from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env['SHOT'])
    await page.screenshot({ path: `${process.env['SHOT']}/knx-${name}.png` });
};

/** Pokoj se světlem, žaluzií, šestinásobným tlačítkem a PIR; hybrid dá výstupy na aktory. */
async function setup(page: Page) {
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
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 1500, 1500);
  await pickItem(page, 'GEN-ZAL-MOTOR');
  await clickMm(page, 2500, 2700);
  await pickItem(page, 'GEN-KNX-TL6');
  await clickMm(page, 300, 1500);
  await pickItem(page, 'GEN-KNX-PIR');
  await clickMm(page, 2800, 1500);
  await selectMode(page);
  await toggleProposal(page);
  await page.getByTestId('proposal-mode').selectOption('hybrid');
  await page.getByTestId('proposal-apply').click();
  await openView(page, 'knx');
}

const save = async (page: Page) => {
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const bytes = await readFile((await (await saved).path())!);
  await leaveHome(page);
  return bytes;
};
const button = (page: Page) =>
  page.getByTestId('knx-chain-item').filter({ hasText: 'KNX tlačítko 6násobné' });
const pir = (page: Page) => page.getByTestId('knx-chain-item').filter({ hasText: 'PIR' });
const open = async (page: Page, row: ReturnType<typeof button>) => {
  const head = row.getByTestId('knx-member-open');
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await expect(page.getByTestId('knx-member')).toBeVisible();
};
/** Smaže vazby, které dal návrh, aby zkouška začínala od prázdného tlačítka. */
const clearKeys = async (page: Page) => {
  const remove = button(page).getByTestId('knx-command-remove');
  while ((await remove.count()) > 0) await remove.first().click();
};
const add = async (page: Page, press: string, target: RegExp, action: string) => {
  const form = button(page).getByTestId('knx-add-command');
  await form.getByTestId('knx-add-press').selectOption({ label: press });
  const option = form.getByTestId('knx-add-target').locator('option', { hasText: target });
  await form.getByTestId('knx-add-target').selectOption((await option.getAttribute('value'))!);
  await form.getByTestId('knx-add-action').selectOption(action);
  await form.getByTestId('knx-add').click();
};
const plan = async (page: Page) => {
  await page.getByTestId('knx-plan-open').click();
  await page.getByTestId('knx-plan-apply').click();
  await expect(page.getByTestId('knx-plan-dialog')).toHaveCount(0);
};
const exported = async (page: Page, id: string) => {
  const download = page.waitForEvent('download');
  await page.getByTestId(id).click();
  return readFile((await (await download).path())!, 'utf8');
};

test('šestinásobné tlačítko: světlo a žaluzie na svých pozicích i po uložení a načtení', async ({
  page,
}) => {
  await setup(page);
  await open(page, button(page));
  await clearKeys(page);
  await expect(button(page).getByTestId('knx-free-keys')).toContainText('1, 2, 3, 4, 5, 6');
  // chybějící vazba je u tlačítka i s cestou k opravě
  await expect(button(page).getByTestId('knx-member-issues')).toBeVisible();
  await shot(page, 'bez-povelu');
  await add(page, '1 · krátký', /strop/i, 'toggle');
  await add(page, '4 · krátký', /žaluzi/i, 'up');
  const rows = button(page).getByTestId('knx-command');
  await expect(rows).toHaveCount(2);

  // bez adresy stavu se přepíná naslepo; řádek řekne proč a návrh adres to spraví
  const status = page.getByTestId('knx-ga').getByRole('row', { name: /stav spínání/ });
  await expect(status).toHaveCount(0);
  await expect(rows.first()).toContainText('podle posledního stisku');
  await shot(page, 'bez-stavu');
  await plan(page);
  await expect(rows.first()).toContainText('Nesvítí: zapne (pošle 1). Svítí: vypne (pošle 0).');
  await expect(rows.first().getByTestId('key-command')).toHaveValue('toggle');
  await expect(rows.first().getByTestId('knx-command-output')).toContainText(/AK\d\.A/);
  await expect(rows.last()).toContainText('nahoru až na doraz');
  await expect(rows.last().locator('[data-code]')).toHaveCount(0);
  // žaluzie přepnutí nenabízí
  await expect(rows.last().getByTestId('key-command').locator('option')).not.toContainText([
    'Přepnout',
  ]);
  await rows.first().scrollIntoViewIfNeeded();
  await shot(page, 'tlacitko');

  const texts = await rows.evaluateAll((all) =>
    all.map((r) => [
      ...[...r.querySelectorAll('select')].map((x) => x.value),
      ...[...r.querySelectorAll('input')].map((x) => x.value),
      r.querySelector('[data-testid="knx-command-output"]')!.textContent,
    ]),
  );
  const file = await save(page);
  const links = Object.values(loadEdc(file).project.controlLinks);
  expect(links.map((l) => [l.binding?.key, l.binding?.action]).sort()).toEqual([
    [1, 'toggle'],
    [4, 'up'],
  ]);
  await newProject(page);
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'dum.edc', mimeType: 'application/zip', buffer: file });
  await openView(page, 'knx');
  await open(page, button(page));
  await expect(rows).toHaveCount(2);
  expect(
    await rows.evaluateAll((all) =>
      all.map((r) => [
        ...[...r.querySelectorAll('select')].map((x) => x.value),
        ...[...r.querySelectorAll('input')].map((x) => x.value),
        r.querySelector('[data-testid="knx-command-output"]')!.textContent,
      ]),
    ),
  ).toEqual(texts);

  // z povelu na aktor, z aktoru zpět na tlačítko a do výkresu
  await rows.first().getByTestId('knx-command-output').click();
  const outputs = page.getByTestId('knx-panel-item').getByTestId('knx-output');
  await expect(outputs.first()).toContainText('1 krátký · Přepnout');
  await shot(page, 'aktor');
  await outputs.first().getByTestId('knx-output-control').first().click();
  await expect(rows).toHaveCount(2);
  await rows.first().getByTestId('knx-command-device').click();
  await expect(page.getByTestId('selection-head')).toContainText(/strop/i);
  await page.getByTestId('back-to-view').click();
  await expect(rows).toHaveCount(2);
});

test('pořadí PIR a tlačítka, kolize adres a stejný export z Domů i z KNX', async ({ page }) => {
  await setup(page);
  await plan(page);
  const chain = page.getByTestId('knx-chain-item');
  await expect(chain).toHaveCount(2);
  const names = () => chain.locator('code').allTextContents();
  const before = await names();
  await chain.last().getByTestId('knx-chain-up').click();
  await expect(page.getByTestId('knx-chain-mode')).toHaveText('ruční pořadí');
  // pořadí na kabelu fyzické adresy nemění
  expect(await names()).toEqual([...before].reverse());

  // obsazená fyzická adresa se odmítne a pole ukáže platnou hodnotu
  await open(page, pir(page));
  const index = page.getByTestId('knx-member-index');
  const own = await index.inputValue();
  const taken = before.map((a) => a.split('.')[2]!).find((n) => n !== own)!;
  await index.fill(taken);
  await index.press('Enter');
  await expect(page.getByTestId('knx-member')).toContainText(`1.1.${taken} už je obsazená`);
  await expect(pir(page).locator('code').first()).toHaveText(`1.1.${own}`);
  await shot(page, 'kolize');
  await index.fill('77');
  await index.press('Enter');
  await expect(page.getByTestId('knx-member')).not.toContainText('obsazená');
  await expect(pir(page).locator('code').first()).toHaveText('1.1.77');

  // obsazená skupinová adresa stejně
  const ga = page.getByTestId('knx-ga-address');
  const [a, b] = [await ga.nth(0).inputValue(), await ga.nth(1).inputValue()];
  await ga.nth(1).fill(a);
  await ga.nth(1).press('Enter');
  await expect(page.getByTestId('knx-rejected')).toContainText(`Adresa ${a} už patří jiné funkci`);
  await expect(ga.nth(1)).toHaveValue(b);

  await page.getByTestId('ets-transfer').locator('summary').click();
  await expect(page.getByTestId('ets-transfer')).toContainText('Nepřenese se: přístroje');
  const fromKnx = [await exported(page, 'knx-export'), await exported(page, 'knx-export-xml')];
  expect(fromKnx[0]).toContain(`"${a}"`);
  await ribbonTab(page, 'Exporty');
  await expect(page.getByTestId('ets-transfer')).toBeVisible();
  await shot(page, 'export');
  expect([await exported(page, 'knx-export'), await exported(page, 'knx-export-xml')]).toEqual(
    fromKnx,
  );
});

test('přístroj mimo linii: vybrat linii, nebo ho zapojit ve výkresu', async ({ page }) => {
  await setup(page);
  await openView(page, 'plan');
  await pickItem(page, 'GEN-KNX-TL2');
  await clickMm(page, 2000, 300);
  await selectMode(page);
  await openView(page, 'knx');
  const off = page.getByTestId('knx-off-item').filter({ hasText: 'KNX tlačítko 2násobné' });
  await off.getByTestId('knx-member-open').click();
  await off.getByTestId('knx-member-connect').click();
  await expect(page.getByTestId('manual-bus')).toBeVisible();
  await page.getByTestId('back-to-view').click();
  await page.getByTestId('knx-member-line').selectOption({ index: 1 });
  await expect(page.getByTestId('knx-chain-item')).toHaveCount(3);
  await expect(
    page.getByTestId('knx-chain-item').filter({ hasText: 'KNX tlačítko 2násobné' }),
  ).toContainText(/1\.1\.\d+/);
});
