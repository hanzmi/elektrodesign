import { expect, test } from '@playwright/test';
import { makePdf } from '../../../packages/import/src/pdf/make-pdf';
import { newProject } from './helpers';

/**
 * Syntetický výkres (žádná soukromá data): dům 6 × 4 m se zdivem 300 mm v měřítku 1 : 50
 * (17 pt), dveře 900 mm (51 pt) s obloukem a kódem d.01, druhý výskyt kódu ve „výpisu prvků“.
 */
function housePdf(opts: { hatch?: boolean } = {}): Buffer {
  const content = [
    // šrafa uvnitř domu: dvě rovnoběžky 8 pt (≈ 141 mm) jiným stylem
    ...(opts.hatch
      ? ['0.25 w 0.631 0.824 0.796 RG 150 200 m 350 200 l S 150 208 m 350 208 l S']
      : []),
    // líce zdiva 1,42 pt, mezera po dveřích x 200–251 na spodní (v PDF) stěně
    '1.42 w 0 0 0 RG',
    '200 100 m 100 100 l 100 327 l 440 327 l 440 100 l 251 100 l S',
    '200 117 m 117 117 l 117 310 l 423 310 l 423 117 l 251 117 l S',
    '200 100 m 200 117 l S 251 100 m 251 117 l S',
    // dveřní oblouk 0,51 pt: závěs (200, 117), poloměr 51 pt
    '0.51 w 200 168 m 228.2 168 251 145.2 251 117 c S',
    'BT /F1 8 Tf 215 190 Td (d.01) Tj ET',
    'BT /F1 8 Tf 700 500 Td (d.01) Tj ET',
    'BT /F1 8 Tf 700 60 Td (1 : 50) Tj ET',
  ].join('\n');
  return Buffer.from(makePdf({ widthPt: 842, heightPt: 595, content }));
}

test.describe('import půdorysu z PDF', () => {
  test.beforeEach(async ({ page }) => newProject(page));

  test('styly navržené z výkresu, náhled, import jedním krokem a profil příště sám', async ({
    page,
  }) => {
    await page.getByTestId('import-open').click();
    const dialog = page.getByTestId('import-dialog');
    await dialog.getByTestId('import-file').setInputFiles({
      name: 'dum-test.pdf',
      mimeType: 'application/pdf',
      buffer: housePdf(),
    });
    // měřítko z textu výkresu
    await expect(dialog.getByTestId('import-scale')).toHaveValue('50');
    // neznámý výkres: styly stěn a otvorů i tloušťka se navrhnou z výkresu, nic se netřídí ručně
    await expect(dialog.getByTestId('import-profile-source')).toContainText('navržené z výkresu');
    await expect(dialog.getByTestId('import-pick-wall')).toHaveValue('1.42|#000000|-|-|');
    await expect(dialog.getByTestId('import-pick-opening')).toHaveValue('0.51|#000000|-|-|');
    await expect(dialog.getByTestId('import-thicknesses')).toHaveValue('300');
    // podrobné nastavení je schované; název profilu se dá změnit tam
    await dialog.getByTestId('import-advanced').locator('summary').click();
    await dialog.getByTestId('import-profile-name').fill('Testovací projektant');
    await expect(dialog.getByTestId('import-summary')).toContainText('Stěn: 4, otvorů: 1');
    await expect(dialog.getByTestId('import-summary')).not.toContainText('Kód');

    await dialog.getByTestId('import-apply').click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 4 · Otvory: 1');
    // podklad z PDF s měřítkem z razítka
    await expect(page.getByText('Měřítko: 17.639 mm/bod')).toBeVisible();
    // pohled se přizpůsobí importovanému půdorysu (6 × 4 m se vejde do plátna)
    await expect
      .poll(async () => Number(await page.getByTestId('editor').getAttribute('data-scale')))
      .toBeGreaterThan(0.1);

    // import je jeden krok zpět
    await page.getByRole('button', { name: 'Zpět' }).click();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 0 · Otvory: 0');
    await page.getByRole('button', { name: 'Vpřed' }).click();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 4 · Otvory: 1');

    // druhý import: uložený profil se nabídne sám (A4), podlaží už není prázdné → nové podlaží
    await page.getByTestId('import-open').click();
    await dialog.getByTestId('import-file').setInputFiles({
      name: 'dum-test.pdf',
      mimeType: 'application/pdf',
      buffer: housePdf(),
    });
    await expect(dialog.getByTestId('import-profile-name')).toHaveValue('Testovací projektant');
    await expect(dialog.getByTestId('import-summary')).toContainText('Stěn: 4, otvorů: 1');
    await expect(dialog).toContainText('import založí nové podlaží');
    await dialog.getByTestId('import-apply').click();
    await expect(page.getByTestId('floors').getByRole('button')).toHaveCount(2);
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 4 · Otvory: 1');
  });

  test('úprava výchozího profilu vytvoří nový profil; šrafa stěnu nevytvoří', async ({ page }) => {
    await page.getByTestId('import-open').click();
    const dialog = page.getByTestId('import-dialog');
    await dialog.getByTestId('import-file').setInputFiles({
      name: 'dum-test.pdf',
      mimeType: 'application/pdf',
      buffer: housePdf({ hatch: true }),
    });
    await dialog.getByTestId('import-advanced').locator('summary').click();
    await dialog.getByLabel('Importní profil').selectOption({ label: 'Allplan – projekce A' });
    await expect(dialog.getByTestId('import-summary')).toContainText('Stěn: 4, otvorů: 1');
    // přiřazené styly jsou nahoře
    const rows = dialog.getByTestId('import-styles').locator('tr');
    await expect(rows.first()).toHaveAttribute('data-key', '1.42|#000000|-|-|');

    // šrafu omylem označí jako stěnu: výchozí profil se nezmění, vznikne kopie
    await dialog.getByLabel('Třída stylu 0.25|#a1d2cb|-|-|').selectOption('wall');
    await expect(dialog.getByTestId('import-profile-name')).toHaveValue(
      'Allplan – projekce A (upraveno)',
    );
    await expect(dialog.getByTestId('import-forked')).toBeVisible();
    // tloušťka 141 mm není ve skladbách: stěna nevznikne, jen varování
    await expect(dialog.getByTestId('import-summary')).toContainText('Stěn: 4, otvorů: 1');
    await expect(dialog.getByTestId('import-delta')).toContainText('stěn: 4 → 4, otvorů: 1 → 1');
    await expect(dialog.getByTestId('import-summary')).toContainText('Nevloženo 1 dvojic');

    // návrat k výchozímu profilu
    await dialog.getByTestId('import-profile-reset').click();
    await expect(dialog.getByTestId('import-profile-name')).toHaveValue('Allplan – projekce A');
    await expect(dialog.getByTestId('import-forked')).toBeHidden();
    await expect(dialog.getByLabel('Třída stylu 0.25|#a1d2cb|-|-|')).toHaveValue('');
  });
});
