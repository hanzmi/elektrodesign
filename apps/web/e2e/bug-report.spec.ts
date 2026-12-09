import { expect, test } from '@playwright/test';
import { newProject } from './helpers';

test.describe('hlášení chyby', () => {
  test('vyfotí okno, výběr oblasti, popisek a odeslání založí issue', async ({ page }) => {
    await newProject(page);
    let sent: { description: string; image: string; context: Record<string, unknown> } | null =
      null;
    await page.route('**/api/bug-report', async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({
        status: 201,
        json: { number: 7, url: 'https://github.com/owner/repo/issues/7' },
      });
    });

    await page.getByTestId('bug-report').click();
    const overlay = page.getByTestId('bug-select');
    await expect(overlay).toBeVisible();
    await expect(overlay).toContainText('Táhnutím vyberte oblast');

    // výběr oblasti 300 × 200 px
    await page.mouse.move(100, 120);
    await page.mouse.down();
    await page.mouse.move(250, 220);
    await page.mouse.move(400, 320);
    await page.mouse.up();

    const dialog = page.getByTestId('bug-dialog');
    await expect(dialog).toBeVisible();
    await expect(overlay).toHaveCount(0);
    const preview = dialog.getByRole('img', { name: 'Vybraná oblast okna' });
    await expect(preview).toBeVisible();
    // výřez má poměr stran vybrané oblasti (3 : 2)
    const size = await preview.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight]);
    expect(size[0]! / size[1]!).toBeCloseTo(1.5, 1);

    await expect(page.getByTestId('bug-send')).toBeDisabled();
    await page.getByTestId('bug-text').fill('Stěna se nedá posunout');
    await page.getByTestId('bug-send').click();

    await expect(dialog.getByRole('status')).toContainText('issue #7');
    await expect(dialog.getByRole('link', { name: 'Otevřít na GitHubu' })).toHaveAttribute(
      'href',
      'https://github.com/owner/repo/issues/7',
    );
    expect(sent!.description).toBe('Stěna se nedá posunout');
    expect(sent!.image).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(sent!.context).toMatchObject({ view: 'plan', tool: 'select' });
  });

  test('Esc výběr zruší, chyba odeslání se ukáže a jde zkusit znovu', async ({ page }) => {
    await newProject(page);
    await page.getByTestId('bug-report').click();
    await expect(page.getByTestId('bug-select')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('bug-select')).toHaveCount(0);

    await page.route('**/api/bug-report', (route) =>
      route.fulfill({ status: 503, json: { error: 'not-configured' } }),
    );
    await page.getByTestId('bug-report').click();
    // klik bez tažení = celé okno
    await page.getByTestId('bug-select').click({ position: { x: 300, y: 300 } });
    await page.getByTestId('bug-text').fill('Něco');
    await page.getByTestId('bug-send').click();
    await expect(page.getByRole('alert')).toContainText('chybí GitHub token');
    await expect(page.getByTestId('bug-download')).toHaveAttribute(
      'href',
      /^data:image\/png;base64,/,
    );
    await expect(page.getByTestId('bug-send')).toBeEnabled();
  });
});
