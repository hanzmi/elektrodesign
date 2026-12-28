import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { type Page, expect, test } from '@playwright/test';
import { saveEdc } from '@ed/io';
import { newProject } from './helpers';

/** Anonymní zkušební dům (fixtures/knx/house.ts) otevřený jako soubor .edc. */
async function openHouse(page: Page) {
  const json = readFileSync(
    new URL('../../../fixtures/knx/house.project.json', import.meta.url),
    'utf8',
  );
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles({
    name: 'dum.edc',
    mimeType: 'application/zip',
    buffer: Buffer.from(saveEdc(JSON.parse(json))),
  });
  await page.getByTestId('view-knx').click();
  await expect(page.getByTestId('knx-view')).toBeVisible();
}

test('návrh KNX: vyřazení položky, uložení, opakování beze změny, export a zpět', async ({
  page,
}) => {
  await openHouse(page);
  await page.getByTestId('knx-plan-open').click();
  const dialog = page.getByTestId('knx-plan-dialog');
  await expect(dialog).toContainText('1/0/1 · 101 Zádveří – Stropní svítidlo – spínání');
  await expect(dialog).toContainText('RD/GW1');
  const items = page.getByTestId('knx-plan-item');
  const total = await items.count();
  await dialog.getByLabel(/^1\/3\/1 · /).uncheck();
  await expect(page.getByTestId('knx-plan-apply')).toHaveText(`Uložit vybrané (${total - 1})`);
  await page.getByTestId('knx-plan-apply').click();
  await expect(dialog).toHaveCount(0);

  const table = page.getByTestId('knx-ga');
  await expect(table).toContainText('stav lamel');
  await expect(table).not.toContainText('101 Zádveří – Stropní svítidlo – stav spínání');

  // druhý návrh nabídne jen vyřazenou adresu
  await page.getByTestId('knx-plan-open').click();
  await expect(items).toHaveCount(1);
  await expect(dialog).toContainText('1/3/1');
  await page.getByTestId('knx-plan-close').click();

  for (const [id, name, content] of [
    ['knx-export', 'skupinove-adresy.csv', '"Osvětlení","1/-/-"'],
    ['knx-export-xml', 'skupinove-adresy.xml', '<GroupRange Name="Osvětlení" RangeStart="2048"'],
  ] as const) {
    const download = page.waitForEvent('download');
    await page.getByTestId(id).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(name);
    expect(readFileSync(await file.path(), 'utf8')).toContain(content);
  }

  // celý návrh je jeden krok
  await page.keyboard.press('Control+z');
  await expect(table).toHaveCount(0);
});

test('šablony místností: volba šablony a přístroje, konflikt obsazené klávesy', async ({
  page,
}) => {
  await openHouse(page);
  await page.getByTestId('knx-plan-open').click();
  const dialog = page.getByTestId('knx-plan-dialog');
  await page.getByTestId('knx-plan-groupAddresses').uncheck();
  await page.getByTestId('knx-plan-busAddresses').uncheck();
  await expect(page.getByTestId('knx-plan-empty')).toBeVisible();
  await page.getByTestId('knx-plan-templates').check();

  const links = page.getByTestId('knx-plan-group-controlLink');
  await expect(links).toContainText('201 Ložnice · KNX tlačítko 4násobné · klávesa 1 krátce');
  await expect(links).not.toContainText('202 Pokoj');
  await dialog.getByLabel('Šablona 202 Pokoj').selectOption({ label: 'Dětský pokoj' });
  await expect(links).toContainText('202 Pokoj');

  // obývák má víc světel: vybírá uživatel, obsazené klávesy zůstanou
  await expect(links).not.toContainText('102 Obývací');
  await page.getByTestId('knx-plan-rooms').getByLabel('Hlavní světlo').selectOption({ index: 2 });
  await page.getByTestId('knx-plan-rooms').getByLabel('Žaluzie').selectOption({ index: 2 });
  await expect(links).toContainText('102 Obývací pokoj s kuchyní');
  await expect(page.getByTestId('knx-plan-conflicts')).toContainText('klávesa už má vazbu');
  if (process.env['ZZ_SHOT']) await page.screenshot({ path: process.env['ZZ_SHOT'] });
  await page.getByTestId('knx-plan-apply').click();
  await expect(dialog).toHaveCount(0);
});

test('struktura adres: úprava střední skupiny platí pro nové adresy', async ({ page }) => {
  await openHouse(page);
  await page.getByRole('combobox', { name: 'Struktura adres' }).selectOption('roles');
  await page.getByTestId('knx-scheme').locator('summary').click();
  const middle = page.getByLabel('Střední Osvětlení spínání', { exact: true });
  await middle.fill('3');
  await expect(page.getByTestId('knx-scheme').getByRole('alert')).toContainText(
    'stejnou střední skupinu',
  );
  await expect(page.getByTestId('knx-scheme-save')).toBeDisabled();
  if (process.env['ZZ_SHOT2']) await page.screenshot({ path: process.env['ZZ_SHOT2'] });
  await middle.fill('7');
  await page.getByTestId('knx-scheme-save').click();
  await page.getByTestId('knx-plan-open').click();
  await expect(page.getByTestId('knx-plan-dialog')).toContainText('1/7/1 · 101 Zádveří');
});

test('Online MCP – šablony místností: výběr, vyřazení položky, potvrzení a vrácení', async ({
  page,
}) => {
  test.skip(!process.env.LIVE_MCP, 'Vyžaduje wrangler dev s Durable Objects');
  await openHouse(page);
  await page.getByRole('tab', { name: 'Domů' }).click();
  await page.getByTestId('export-mcp').click();
  await page.getByText('Vytvořit soukromý odkaz').click();
  const input = page.getByLabel('Adresa serveru MCP');
  await expect(input).toBeVisible({ timeout: 6000 });
  const client = new Client({ name: 'knx', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(await input.inputValue())));
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const text = (r.content as { text: string }[])[0]!.text;
      if (r.isError) throw Error(text);
      return JSON.parse(text);
    };
    const { rooms } = await call('list_room_templates');
    const bedroom = rooms.find((r: { room: string }) => r.room === '201 Ložnice');
    expect(bedroom.templateId).toBe('bedroom');
    expect((await call('preview_room_templates')).status).toBe('needsChoice');
    await expect(page.getByTestId('mcp-items')).toHaveCount(0);

    const args = { rooms: [{ roomId: bedroom.roomId }], busAddresses: true };
    const preview = await call('preview_room_templates', args);
    expect(preview).toMatchObject({ status: 'pending', total: 28, nextOffset: 25 });
    await expect(call('preview_room_templates', args)).rejects.toThrow('Čeká návrh');
    const { proposalId } = preview;
    const more = await call('proposal_status', { proposalId, offset: preview.nextOffset });
    expect(more).toMatchObject({ status: 'pending', nextOffset: null });
    expect(more.details).toHaveLength(3);

    await page.getByTestId('mcp-items').getByRole('checkbox').first().uncheck();
    if (process.env['ZZ_SHOT3']) await page.screenshot({ path: process.env['ZZ_SHOT3'] });
    await page.getByText('Použít změny').click();
    expect(await call('proposal_status', { proposalId })).toMatchObject({
      status: 'applied',
      applied: 27,
    });
    const knx = await call('list_knx');
    expect(knx.groupAddresses).toHaveLength(12);
    expect((await call('ets_csv', { format: 'xml' })).xml).toContain('DPTs="DPST-1-1"');

    await call('undo_proposal', { proposalId });
    await page.getByText('Použít změny').click();
    expect((await call('list_knx')).groupAddresses).toEqual([]);
  } finally {
    await client.close();
  }
});

test('centrální povel, scéna a časový program: adresa, nálezy a zpět', async ({ page }) => {
  await openHouse(page);
  const section = page.getByTestId('knx-functions');
  await page.getByTestId('knx-fn-add-central').click();
  const central = page.getByTestId('knx-fn-central');
  await expect(central).toContainText('Celý dům – světla zapnout/vypnout');
  await expect(central).toContainText('nemá skupinovou adresu');
  const count = async () =>
    Number(/(\d+)/.exec((await page.getByTestId('knx-fn-members').innerText()) ?? '')![1]);
  const all = await count();
  expect(all).toBeGreaterThan(3);
  await page.getByTestId('knx-fn-members').locator('summary').click();
  await page.getByTestId('knx-fn-members').getByRole('checkbox').first().uncheck();
  expect(await count()).toBe(all - 1);

  await page.getByTestId('knx-fn-add-scenes').click();
  await page.getByTestId('knx-scene-name').fill('Kino');
  await page.getByTestId('knx-scene-name').press('Enter');
  await page.getByTestId('knx-scene-add').selectOption({ index: 1 });
  await expect(page.getByTestId('knx-scene-state')).toHaveCount(1);
  await page.getByTestId('knx-fn-add-schedule').click();
  const program = page.getByTestId('knx-fn-schedule');
  await program.getByTestId('knx-fn-at').selectOption('sunset');
  await program.getByRole('button', { name: 'So' }).click();
  await expect(program.getByRole('button', { name: 'So' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await page.getByTestId('knx-fn-add-delay').selectOption({ index: 1 });
  await page.getByTestId('knx-fn-seconds').fill('90');
  await page.getByTestId('knx-fn-seconds').press('Enter');

  await page.getByTestId('knx-plan-open').click();
  await page.getByTestId('knx-plan-apply').click();
  await expect(central.getByTestId('knx-fn-address')).toHaveText('0/0/1');
  await expect(page.getByTestId('knx-fn-scenes').getByTestId('knx-fn-address')).toHaveText('0/2/1');
  await expect(section).not.toContainText('nemá skupinovou adresu');
  // smazaný povel vezme s sebou adresu i program, který ho spouštěl
  await central.getByTestId('knx-fn-remove').click();
  await expect(central).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(central.getByTestId('knx-fn-address')).toHaveText('0/0/1');
});

test('simulace: přepnutí s vypnutou zpětnou vazbou a bez ní, projekt se nemění', async ({
  page,
}) => {
  await openHouse(page);
  await page.getByTestId('knx-plan-open').click();
  await page.getByTestId('knx-plan-apply').click();
  await page.getByTestId('knx-sim-open').click();
  const key = page.getByTestId('knx-sim-key').filter({ hasText: 'klávesa 2 krátce' }).first();
  const log = page.getByTestId('knx-sim-log');
  const row = page.getByTestId('knx-sim-state').getByRole('row').filter({ hasText: 'RD/AK4.A' });
  await expect(row).toContainText('nesvítí');
  await key.click();
  await expect(row).toContainText('svítí 100 %');
  await expect(log).toContainText('→ RD/AK4.A');
  await expect(log.getByRole('alert')).toHaveCount(0);
  await row.getByRole('checkbox').uncheck();
  await key.click();
  await expect(row).toContainText('nesvítí');
  await expect(log.getByRole('alert').first()).toContainText('bez zpětné vazby');
  await page.getByTestId('knx-sim-reset').click();
  await expect(log.getByRole('listitem')).toHaveCount(0);
});
