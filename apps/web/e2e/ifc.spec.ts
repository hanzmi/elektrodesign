import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { drawPolyline, newProject, ribbonTab } from './helpers';

test('IFC: uložit stavbu, načíst změnu z jiného programu a převzít ji', async ({ page }) => {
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
  await page.getByTestId('guide-rooms').click();
  await ribbonTab(page, 'Importy');
  await page.getByTestId('open-ifc').click();
  const dialog = page.getByRole('dialog', { name: 'Výměna stavby přes IFC' });
  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('ifc-export').click(),
  ]);
  expect(saved.suggestedFilename()).toMatch(/\.ifc$/);
  const text = readFileSync(await saved.path(), 'utf8');
  const open = (body: string) =>
    dialog.getByTestId('ifc-input').setInputFiles({
      name: 'stavba.ifc',
      mimeType: 'application/x-step',
      buffer: Buffer.from(body),
    });

  await open('něco jiného');
  await expect(dialog.getByTestId('ifc-error')).toHaveText('Soubor není čitelný IFC (STEP).');
  await open(text);
  await expect(dialog.getByTestId('ifc-summary')).toContainText('změn 0');
  await expect(dialog.getByTestId('ifc-apply')).toBeDisabled();

  // jiný program posune podlaží a přidá střechu
  const storey = /#(\d+)=IFCBUILDINGSTOREY\(/.exec(text)![1];
  const changed = text
    .replace(/(IFCBUILDINGSTOREY\(.*,)0\.\);/, '$1150.);')
    .replace(
      'DATA;',
      `DATA;\n#90001=IFCROOF('0YvctVUKr0kugbFTf53O9T',$,'Strecha',$,$,$,$,$,$);\n#90002=IFCRELCONTAINEDINSPATIALSTRUCTURE('0YvctVUKr0kugbFTf53O9V',$,$,$,(#90001),#${storey});`,
    );
  expect(changed).not.toBe(text);
  await open(changed);
  await expect(dialog.getByTestId('ifc-floors')).toContainText('změněných 1');
  await expect(dialog.getByTestId('ifc-lost')).toContainText('IFCROOF × 1');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-ifc.png` });
  await dialog.getByTestId('ifc-apply').click();
  await expect(dialog.getByTestId('ifc-summary')).toContainText('změn 0');
});
