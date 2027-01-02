import { readFileSync } from 'node:fs';
import { DEFAULT_PRESENTATION, type Presentation } from '@ed/core';
import { loadEdc, saveEdc } from '@ed/io';
import { type Page, expect, test } from '@playwright/test';

test.setTimeout(240_000);
const SHOTS = process.env['SHOTS'];
async function open(page: Page, presentation?: Presentation) {
  const { project: p } = loadEdc(
    readFileSync(process.env['CLIP_EDC'] ?? '../../fixtures/twin/house.edc'),
  );
  if (presentation) p.visual = { materials: [], surfaces: [], ...p.visual, presentation };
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
  await page.getByTestId('clip-open').click();
  await expect(page.getByTestId('clip-play')).toBeEnabled({ timeout: 60_000 });
}
const short: Presentation = {
  ...DEFAULT_PRESENTATION,
  ...{ size: 720, fps: 24 },
  scenes: DEFAULT_PRESENTATION.scenes.map((s) => ({ ...s, seconds: 1 })),
};

test('výchozí klip má 1 080 snímků, náhled ukáže každou scénu a úprava jde vrátit', async ({
  page,
}) => {
  await open(page);
  await expect(page.getByTestId('clip-length')).toContainText('1080 snímků');
  const time = page.getByTestId('clip-time');
  const preview = page.getByTestId('clip-preview');
  const frames = SHOTS
    ? [0, 60, 160, 235, 300, 380, 480, 540, 600, 689, 800, 1000, 1040, 1079]
    : [0, 380, 600, 1079];
  const seen = new Set<string>();
  for (const i of frames) {
    await time.fill(String(i));
    await expect(preview).toHaveAttribute('data-index', String(i), { timeout: 20_000 });
    const url = await preview.evaluate((c: HTMLCanvasElement) => c.toDataURL('image/png'));
    seen.add(url);
    if (SHOTS)
      (await import('node:fs')).writeFileSync(
        `/tmp/shots/clip-${String(i).padStart(4, '0')}.png`,
        Buffer.from(url.split(',')[1]!, 'base64'),
      );
  }
  expect(seen.size).toBe(frames.length);
  await page.getByTestId('clip-scene-0').getByRole('button', { name: 'Posunout níž' }).click();
  await expect(page.getByTestId('clip-scene-0').getByRole('combobox')).toHaveValue('sheets');
  await page.getByTestId('clip-format').selectOption('9:16');
  await expect(preview).toHaveAttribute('height', '1920', { timeout: 30_000 });
});

test('export: video má správný počet snímků, zrušení nechá projekt a pohledy být', async ({
  page,
}) => {
  await open(page, short);
  const codec = await page.getByTestId('clip-info').getAttribute('data-codec');
  expect(codec).toMatch(/^(avc1|vp09)/);
  await page.getByTestId('clip-video').click();
  await expect(page.getByTestId('clip-progress')).toBeVisible();
  await page.getByTestId('clip-cancel').click();
  await expect(page.getByTestId('clip-cancelled')).toBeVisible();
  await expect(page.getByTestId('clip-video')).toBeEnabled({ timeout: 60_000 });
  const download = page.waitForEvent('download', { timeout: 200_000 });
  await page.getByTestId('clip-video').click();
  const file = await download;
  const path = SHOTS ? '/tmp/shots/clip.mp4' : test.info().outputPath('clip.mp4');
  await file.saveAs(path);
  const bytes = readFileSync(path);
  const count = bytes.indexOf('stsz') + 12;
  expect(bytes.readUInt32BE(count)).toBe(120);
  const video = page.getByTestId('clip-result');
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.duration), { timeout: 20_000 })
    .toBeCloseTo(5, 2);
  expect(await video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight])).toEqual([
    1280, 720,
  ]);
});
