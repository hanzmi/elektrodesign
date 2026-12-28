import { expect, test } from '@playwright/test';
import { makePdf } from '../../../packages/import/src/pdf/make-pdf';
import {
  clickMm,
  newProject,
  openFloorSettings,
  setOpeningKind,
  ribbonTab,
  useTool,
} from './helpers';

/**
 * Syntetický výkres (žádná soukromá data): dům 6 × 4 m se zdivem 300 mm v měřítku 1 : 50
 * (17 pt), dveře 900 mm (51 pt) s obloukem a kódem d.01, druhý výskyt kódu ve „výpisu prvků“.
 */
function housePdf(opts: { hatch?: boolean; noScale?: boolean; dims?: string } = {}): Buffer {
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
    ...(opts.noScale ? [] : [`BT /F1 8 Tf 700 60 Td (${opts.dims ?? '1 : 50'}) Tj ET`]),
    // kótovací řada pod domem (pero 0,37): body x 100, 200, 251, 440 → na 1 : 50 kóty
    // 1764, 900 a 3334 mm; šikmé tečky 45° a text nad čarou
    ...(opts.dims
      ? [
          '0.37 w 0 0 0 RG 100 80 m 440 80 l S',
          ...[100, 200, 251, 440].map((x) => `${x - 2.1} 77.9 m ${x + 2.1} 82.1 l S`),
          ...[
            [150, '1764'],
            [225.5, '900'],
            [345.5, '3334'],
          ].map(([x, s]) => `BT /F1 8 Tf ${Number(x) - 2.4 * String(s).length} 83 Td (${s}) Tj ET`),
        ]
      : []),
  ].join('\n');
  return Buffer.from(makePdf({ widthPt: 842, heightPt: 595, content }));
}

test.describe('import půdorysu z PDF', () => {
  test.beforeEach(async ({ page }) => newProject(page));

  test('styly navržené z výkresu, náhled, import jedním krokem a profil příště sám', async ({
    page,
  }) => {
    await ribbonTab(page, 'Importy');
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
    await openFloorSettings(page);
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
    await ribbonTab(page, 'Importy');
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
    await ribbonTab(page, 'Importy');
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

  test('kontrola návrhu po importu: seznam, přijetí a oprava do dvou akcí (A5)', async ({
    page,
  }) => {
    await ribbonTab(page, 'Importy');
    await page.getByTestId('import-open').click();
    const dialog = page.getByTestId('import-dialog');
    await dialog.getByTestId('import-file').setInputFiles({
      name: 'dum-test.pdf',
      mimeType: 'application/pdf',
      buffer: housePdf(),
    });
    await expect(dialog.getByTestId('import-summary')).toContainText(
      'Stěn: 4, otvorů: 1, místností: 1',
    );
    await dialog.getByTestId('import-apply').click();

    // panel se otevře sám: 4 stěny, dveře a místnost bez čísla (nejméně jistá nahoře)
    const panel = page.getByTestId('review-panel');
    await expect(panel).toContainText('Ke kontrole (6)');
    const items = panel.getByTestId('review-item');
    await expect(items).toHaveCount(6);
    await expect(items.first()).toHaveAttribute('data-kind', 'room');
    await expect(items.first()).toContainText('Místnost bez čísla');

    // přijetí jedné položky (nezamyká, jen potvrdí)
    await items.first().getByTestId('review-accept').click();
    await expect(items).toHaveCount(5);

    // špatný druh otvoru: akce 1 = klik na položku (vybere a přiblíží), akce 2 = volba druhu
    await items.filter({ hasText: 'Dveře' }).locator('.review-pick').click();
    await expect(page.getByTestId('properties')).toContainText('Otvor');
    await page.getByTestId('properties').getByLabel('Druh otvoru').selectOption('window');
    // ruční úprava návrh přijme
    await expect(items).toHaveCount(4);

    // položka stěny vybere stěnu
    await items.first().locator('.review-pick').click();
    await expect(page.getByTestId('properties')).toContainText('Stěna');

    // chybná stěna: akce 1 = klik na stěnu v plánu (levá, osa x ≈ 680 mm), akce 2 = Delete
    await clickMm(page, 680, 2530);
    await expect(page.getByTestId('properties')).toContainText('Stěna');
    await page.keyboard.press('Delete');
    await expect(items).toHaveCount(3);
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 3 · Otvory: 1');

    // Chybějící otvor vložíme po výběru dveří v galerii.
    await useTool(page, 'Otvor');
    await setOpeningKind(page, 'door');
    await clickMm(page, 3500, 680);
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 3 · Otvory: 2');

    // zbytek přijmout naráz; panel zmizí, entity zůstanou automatické
    await panel.getByTestId('review-accept-all').click();
    await expect(panel).toBeHidden();
  });

  test('kóty nesedí na měřítko z razítka: varování a použití měřítka podle kót', async ({
    page,
  }) => {
    await ribbonTab(page, 'Importy');
    await page.getByTestId('import-open').click();
    const dialog = page.getByTestId('import-dialog');
    await dialog.getByTestId('import-file').setInputFiles({
      name: 'dum-koty.pdf',
      mimeType: 'application/pdf',
      buffer: housePdf({ dims: '1 : 100' }),
    });
    await expect(dialog.getByTestId('import-scale')).toHaveValue('100');
    await dialog.getByTestId('import-advanced').locator('summary').click();
    await dialog.getByLabel('Třída stylu 0.37|#000000|-|-|').selectOption('dimension');
    await expect(dialog.getByTestId('import-warning-scaleMismatch')).toContainText(
      'Kóty (3) odpovídají měřítku 1 : 50, ne 1 : 100.',
    );
    await dialog.getByTestId('import-scale-from-dims').click();
    await expect(dialog.getByTestId('import-scale')).toHaveValue('50');
    await expect(dialog.getByTestId('import-warning-scaleMismatch')).toBeHidden();
  });

  test('měřítko čarou: PDF bez měřítka v razítku', async ({ page }) => {
    await ribbonTab(page, 'Importy');
    await page.getByTestId('import-open').click();
    const dialog = page.getByTestId('import-dialog');
    await dialog.getByTestId('import-file').setInputFiles({
      name: 'dum-bez-meritka.pdf',
      mimeType: 'application/pdf',
      buffer: housePdf({ noScale: true }),
    });
    await expect(dialog.getByTestId('import-scale')).toHaveValue('');
    // bez měřítka se rovnou nabídne měřicí čára
    const canvas = dialog.getByTestId('import-preview');
    await expect(canvas).toHaveAttribute('data-mode', 'measure');
    const box = (await canvas.boundingBox())!;
    const at = (x: number, y: number) => ({
      x: box.x + (x * box.width) / 842,
      y: box.y + (y * box.height) / 595,
    });
    // vnější líc spodní stěny v PDF: y = 100 (list y dolů = 495), x 100–440; konce se přichytí
    const a = at(101, 494);
    const b = at(439, 496);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
    // 340 bodů = 5 997 mm v 1 : 50
    await dialog.getByTestId('import-measure-mm').fill('5997');
    await dialog.getByTestId('import-measure-apply').click();
    await expect(dialog.getByTestId('import-scale')).toHaveValue('50');
    await expect(canvas).toHaveAttribute('data-mode', 'crop');
    await expect(dialog.getByTestId('import-summary')).toContainText('Stěn: 4, otvorů: 1');
    await expect(dialog.getByTestId('import-thicknesses')).toHaveValue('300');
  });

  test('obrázek: změřit čarou a vložit jako podklad', async ({ page }) => {
    // libovolný PNG 400 × 300 px (snímek stránky)
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: 400, height: 300 } });
    await ribbonTab(page, 'Importy');
    await page.getByTestId('import-open').click();
    const dialog = page.getByTestId('import-dialog');
    await dialog.getByTestId('import-file').setInputFiles({
      name: 'plan.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await expect(dialog.getByTestId('import-image-scale')).toContainText('nemá měřítko');
    await expect(dialog.getByTestId('import-apply')).toBeDisabled();
    const canvas = dialog.getByTestId('import-preview');
    const box = (await canvas.boundingBox())!;
    const at = (x: number, y: number) => ({
      x: box.x + (x * box.width) / 400,
      y: box.y + (y * box.height) / 300,
    });
    // 300 px se Shiftem vodorovně = 3 m → 10 mm na pixel
    const a = at(50, 100);
    const b = at(350, 103);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.keyboard.down('Shift');
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await dialog.getByTestId('import-measure-mm').fill('3000');
    await dialog.getByTestId('import-measure-apply').click();
    await expect(dialog.getByTestId('import-image-scale')).toContainText(
      /(9\.9\d|10\.0\d) mm na pixel/,
    );
    await dialog.getByTestId('import-apply').click();
    await expect(dialog).toBeHidden();
    await openFloorSettings(page);
    await expect(page.getByText(/Měřítko: (9\.9\d\d|10\.0\d\d) mm\/px/)).toBeVisible();
    // vložení podkladu je jeden krok zpět
    await page.getByRole('button', { name: 'Zpět' }).click();
    await expect(page.getByText(/mm\/px/)).toBeHidden();
  });

  test('PDF jen s obrázkem (sken): řekne to a vloží ho jako podklad s měřítkem', async ({
    page,
  }) => {
    await ribbonTab(page, 'Importy');
    await page.getByTestId('import-open').click();
    const dialog = page.getByTestId('import-dialog');
    await dialog.getByTestId('import-file').setInputFiles({
      name: 'sken.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(
        makePdf({ widthPt: 842, heightPt: 595, content: '1 1 1 rg 0 0 842 595 re f' }),
      ),
    });
    await expect(dialog.getByTestId('import-raster-note')).toContainText('jen obrázek');
    await expect(dialog.getByTestId('import-pick-wall')).toHaveCount(0);
    const canvas = dialog.getByTestId('import-preview');
    await expect(canvas).toHaveAttribute('data-mode', 'measure');
    const box = (await canvas.boundingBox())!;
    const at = (x: number, y: number) => ({
      x: box.x + (x * box.width) / 842,
      y: box.y + (y * box.height) / 595,
    });
    // 300 bodů vodorovně = 5 292 mm → 1 : 50
    const a = at(100, 300);
    const b = at(400, 302);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.keyboard.down('Shift');
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await dialog.getByTestId('import-measure-mm').fill('5292');
    await dialog.getByTestId('import-measure-apply').click();
    await expect(dialog.getByTestId('import-scale')).toHaveValue(/^(49\.\d|50(\.\d)?)$/);
    await dialog.getByTestId('import-apply').click();
    await expect(dialog).toBeHidden();
    await openFloorSettings(page);
    await expect(page.getByText(/Měřítko: 17\.\d+ mm\/bod/)).toBeVisible();
  });

  test('přiblížený náhled PDF se znovu vykreslí ostře', async ({ page }) => {
    await ribbonTab(page, 'Importy');
    await page.getByTestId('import-open').click();
    const dialog = page.getByTestId('import-dialog');
    await dialog.getByTestId('import-file').setInputFiles({
      name: 'dum-test.pdf',
      mimeType: 'application/pdf',
      buffer: housePdf(),
    });
    const canvas = dialog.getByTestId('import-preview');
    await expect(canvas).toHaveAttribute('data-sharp', 'false');
    for (let i = 0; i < 5; i++) await dialog.getByTestId('import-zoom-in').click();
    await expect(dialog.getByTestId('import-zoom-level')).toHaveText('759 %');
    // po chvíli se viditelný výřez vykreslí v plném rozlišení náhledu
    await expect(canvas).toHaveAttribute('data-sharp', 'true');
    if (process.env['ZZ_SHOT']) await canvas.screenshot({ path: process.env['ZZ_SHOT'] });
    // posun: ostrý výřez se překreslí pro nové místo
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + 300, box.y + 200);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(box.x + 250, box.y + 150, { steps: 3 });
    await page.mouse.up({ button: 'right' });
    await expect(canvas).toHaveAttribute('data-sharp', 'true');
    await dialog.getByTestId('import-zoom-fit').click();
    await expect(canvas).toHaveAttribute('data-sharp', 'false');
  });
});
