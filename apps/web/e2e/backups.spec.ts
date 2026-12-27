import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { loadEdc } from '@ed/io';
import { drawTwoRooms, newProject } from './helpers';

const saved = (page: Page) =>
  expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
const stats = (page: Page) => page.getByTestId('plan-stats');
async function openBackups(page: Page) {
  await page.getByRole('button', { name: 'Moje stavby' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Zálohy' }).click();
  return page.getByTestId('backups');
}
const closeLibrary = (page: Page) => page.getByRole('button', { name: 'Zpět do výkresu' }).click();

/** Dům se 7 stěnami v ruční záloze, pak přibyde podlaží. */
async function backedUpHouse(page: Page) {
  await newProject(page);
  await drawTwoRooms(page);
  await saved(page);
  const backups = await openBackups(page);
  await backups.getByRole('button', { name: 'Zálohovat teď' }).click();
  await expect(backups.getByRole('status')).toHaveText('Aktuální stav je v zálohách.');
  await closeLibrary(page);
  await page.getByRole('button', { name: 'Přidat podlaží' }).click();
  await expect(page.getByTestId('floors')).toContainText('2. podlaží');
}
/** Přepíše uložený projekt nečitelnými daty se stejným ID. */
const corrupt = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const q = indexedDB.open('elektrodesign');
        q.onsuccess = () => {
          const tx = q.result.transaction('autosave', 'readwrite');
          const store = tx.objectStore('autosave');
          const g = store.get('current');
          g.onsuccess = () =>
            store.put({ ...g.result, project: { ...g.result.project, walls: 5 } });
          tx.oncomplete = () => {
            q.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );

test('záloha ukáže rozdíl, obnoví se vedle dosavadní stavby a jde stáhnout', async ({ page }) => {
  await backedUpHouse(page);
  const backups = await openBackups(page);
  const manual = backups.locator('[data-reason="manual"]');
  const download = page.waitForEvent('download');
  await manual.getByRole('button', { name: 'Stáhnout .edc' }).click();
  const file = loadEdc(new Uint8Array(await readFile((await (await download).path())!)));
  expect(Object.keys(file.project.walls)).toHaveLength(7);

  await manual.getByRole('button', { name: 'Obnovit', exact: true }).click();
  await expect(manual.getByRole('group')).toContainText('Stavba: přibude 0, ubude 1, změní se 1');
  await manual.getByRole('button', { name: 'Obnovit jako samostatnou stavbu' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('status')).toContainText('Obnovena záloha');
  await expect(stats(page)).toContainText('Stěny: 7');
  await expect(page.getByTestId('floors')).not.toContainText('2. podlaží');

  await page.getByRole('button', { name: 'Moje stavby' }).click();
  await page.getByRole('button', { name: /Podlaží 2/ }).click();
  await expect(page.getByTestId('floors')).toContainText('2. podlaží');
});

test('po poškození uložené stavby nabídne start poslední zálohu a původní data nechá', async ({
  page,
}) => {
  await backedUpHouse(page);
  await saved(page);
  await corrupt(page);
  await page.reload();
  const banner = page.getByTestId('broken-project');
  await expect(banner).toContainText('nejde načíst');
  await banner.getByRole('button', { name: /Obnovit zálohu z/ }).click();
  await expect(banner).toBeHidden();
  await expect(stats(page)).toContainText('Stěny: 7');
  await page.reload();
  await expect(stats(page)).toContainText('Stěny: 7');
  const backups = await openBackups(page);
  await expect(backups.locator('[data-reason="unreadable"]')).toHaveCount(1);
});

test('chyba zálohy upozorní, ale výkres se uloží', async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (this.name === 'backups') throw new DOMException('Full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await newProject(page);
  await drawTwoRooms(page);
  await saved(page);
  await expect(page.getByText('Průběžnou zálohu se nepodařilo vytvořit.')).toBeVisible();
  await page.reload();
  await expect(stats(page)).toContainText('Stěny: 7');
});

test('Online MCP – obnova zálohy až po schválení, zastarání a návrat', async ({ page }) => {
  test.skip(!process.env.LIVE_MCP, 'Vyžaduje wrangler dev s Durable Objects');
  await backedUpHouse(page);
  await page.getByRole('tab', { name: 'Domů' }).click();
  await page.getByTestId('export-mcp').click();
  await page.getByText('Vytvořit soukromý odkaz').click();
  const input = page.getByLabel('Adresa serveru MCP');
  await expect(input).toBeVisible({ timeout: 6000 });
  const client = new Client({ name: 'online', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(await input.inputValue())));
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const text = (r.content as { text: string }[])[0]!.text;
      if (r.isError) throw Error(text);
      return JSON.parse(text);
    };
    const status = async (proposalId: string) =>
      (await call('proposal_status', { proposalId })).status;
    const find = async (reason: string) =>
      (await call('list_backups')).items.find((b: { reason: string }) => b.reason === reason)
        ?.backupId;
    const floors = page.getByTestId('floors');
    const backupId = await find('manual');
    expect((await call('compare_backup', { backupId })).identical).toBe(false);

    const stale = await call('preview_restore_backup', { backupId });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Zpět', exact: true }).click();
    await page.getByRole('button', { name: 'Vpřed', exact: true }).click();
    expect(await status(stale.proposalId)).toBe('stale');
    await expect(floors).toContainText('2. podlaží');

    const next = await call('preview_restore_backup', { backupId });
    await expect(floors).toContainText('2. podlaží');
    await page.getByRole('button', { name: 'Použít změny' }).click();
    await expect(floors).not.toContainText('2. podlaží');
    await expect.poll(() => status(next.proposalId)).toBe('applied');

    await call('preview_restore_backup', { backupId: await find('restore') });
    await page.getByRole('button', { name: 'Použít změny' }).click();
    await expect(floors).toContainText('2. podlaží');
  } finally {
    await client.close();
  }
});
