import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, openConnect, pickItem, selectMode } from './helpers';

const shot = process.env['SWITCH_SHOT'];

test.describe('svorky spínačů řazení 5, 6 a 7', () => {
  test.beforeEach(async ({ page }) => {
    await newProject(page);
    await drawPolyline(
      page,
      [
        [0, 0],
        [5000, 0],
        [5000, 3000],
        [0, 3000],
      ],
      true,
    );
  });

  test('řazení 5: každý výstup má své svítidlo a vodič', async ({ page }) => {
    await pickItem(page, 'GEN-SP-5');
    await clickMm(page, 1000, 300);
    await pickItem(page, 'GEN-SV-STROP');
    await clickMm(page, 800, 1800);
    await clickMm(page, 1800, 1800);
    await selectMode(page);
    await clickMm(page, 1000, 120);
    await openConnect(page);
    const out1 = page.getByTestId('terminal-output1');
    const out2 = page.getByTestId('terminal-output2');
    await expect(out1).toContainText('volný');
    await out1.getByRole('button').click();
    await clickMm(page, 800, 1800);
    await expect(out1).toContainText('svítidlo CYKY-J 3×1,5');
    await expect(out2).toContainText('volný');
    await out2.getByRole('button').click();
    await clickMm(page, 1800, 1800);
    await expect(out2).toContainText('svítidlo CYKY-J 3×1,5');
    await expect(page.getByTestId('control-list')).toContainText('výstup 2');
    if (shot) await page.screenshot({ path: `${shot}-5.png` });
    // svítidlo je za spínačem i připojené, jeden krok zpět vrátí vazbu i vodič
    await clickMm(page, 1800, 1800);
    await expect(page.getByTestId('link-status')).toHaveText('Řetěz nekončí v rozvaděči');
    await page.keyboard.press('Control+z');
    await clickMm(page, 1800, 1800);
    await expect(page.getByTestId('link-status')).toHaveText('Nepřipojeno');
  });

  test('řazení 6 – 7 – 6: svorkami propojené spínače ovládají stejné svítidlo', async ({
    page,
  }) => {
    await pickItem(page, 'GEN-SP-6');
    await clickMm(page, 600, 300);
    await clickMm(page, 2800, 2700);
    await pickItem(page, 'GEN-SP-7');
    await clickMm(page, 1800, 300);
    await pickItem(page, 'GEN-SP-1');
    await clickMm(page, 600, 2700);
    await pickItem(page, 'GEN-SV-STROP');
    await clickMm(page, 1800, 1500);
    await selectMode(page);

    // svorka na konci ramene značky se dá kliknout přímo ve výkresu
    await clickMm(page, 600, 120);
    const side = (240 / 2.6) * 2.49 * 0.447;
    const depth = 100 + (240 / 2.6) * (2.3 + 2.49 * 0.894);
    await clickMm(page, 600 - side, depth);
    await expect(page.getByTestId('pick-banner')).toContainText('řazení 6 nebo 7');
    // spínač řazení 1 svorky nemá
    await clickMm(page, 600, 2880);
    await expect(page.getByText('Svorky vedou jen mezi spínači řazení 6 a 7.')).toBeVisible();
    await clickMm(page, 1800, 120);
    await expect(page.getByTestId('pick-banner')).toHaveCount(0);

    await clickMm(page, 2800, 2880);
    await openConnect(page);
    await page.getByTestId('terminal-travellerA').getByRole('button').click();
    await clickMm(page, 1800, 120);
    await expect(page.getByTestId('terminal-travellerA')).toContainText('řazení 7');
    await page.getByTestId('control-pick').click();
    await clickMm(page, 1800, 1500);

    await clickMm(page, 1800, 1500);
    await expect(page.getByTestId('controlled-by').getByRole('listitem')).toHaveCount(3);
    if (shot) await page.screenshot({ path: `${shot}-6.png` });
  });

  test('vodič ke svítidlu s vlastním přívodem je vidět i ve vrstvě Silnoproud', async ({
    page,
  }) => {
    await pickItem(page, 'GEN-RZV');
    await clickMm(page, 3200, 300);
    await pickItem(page, 'GEN-SP-6');
    await clickMm(page, 600, 300);
    await pickItem(page, 'GEN-SV-STROP');
    await clickMm(page, 2000, 1800);
    await selectMode(page);
    await clickMm(page, 3200, 50);
    await page.getByTestId('panel-add-breaker').click();
    await clickMm(page, 2000, 1800);
    await openConnect(page);
    await page.getByTestId('connect-device').selectOption({ label: 'FA01 · Jistič' });
    await page.getByTestId('connect-save').click();
    await clickMm(page, 600, 120);
    const teal = () =>
      page.evaluate(() => {
        let n = 0;
        for (const c of document.querySelectorAll('canvas')) {
          const ctx = c.getContext('2d');
          if (!ctx || !c.width) continue;
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          // #0e9384 = ovládací vazba
          for (let i = 0; i < d.length; i += 4)
            if (
              Math.abs(d[i]! - 14) < 40 &&
              Math.abs(d[i + 1]! - 147) < 25 &&
              Math.abs(d[i + 2]! - 132) < 25
            )
              n++;
        }
        return n;
      });
    await page.getByTestId('control-pick').click();
    await clickMm(page, 2000, 1800);
    await expect(page.getByTestId('control-list')).toContainText('spínání');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await clickMm(page, 2600, 2400);
    await expect.poll(teal).toBeGreaterThan(50);
    if (shot) await page.screenshot({ path: `${shot}-c.png` });
  });
});
