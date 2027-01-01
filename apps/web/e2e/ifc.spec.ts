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

test('IFC: celý model se vloží do 3D i s tvarem, který převzít nejde', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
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
  const text = readFileSync(await saved.path(), 'utf8');
  const id = (type: string) => new RegExp(`#(\\d+)=${type}\\(`).exec(text)![1];
  const wall = /IFCWALL\('[^']*',[^,]*,[^,]*,[^,]*,[^,]*,(#\d+),/.exec(text)![1];
  const unit = /\.MILLI\.,\.METRE\./.test(text) ? 1000 : 1;
  // IFC má osu y nahoru, projekt dolů
  const pts = [
    [0, 0, 3],
    [4, 0, 3],
    [4, -3, 3],
    [0, -3, 3],
    [2, -1.5, 5],
  ].map((c) => `(${c.map((v) => (v * unit).toFixed(3)).join(',')})`);
  // jehlan jako střecha: síť trojúhelníků převzetí podlaží neumí
  const foreign = text.replace(
    'DATA;',
    `DATA;
#90001=IFCCARTESIANPOINTLIST3D((${pts.join(',')}),$);
#90002=IFCTRIANGULATEDFACESET(#90001,$,.T.,((1,5,2),(2,5,3),(3,5,4),(4,5,1),(1,2,3),(1,3,4)),$);
#90003=IFCSHAPEREPRESENTATION(#${id('IFCGEOMETRICREPRESENTATIONCONTEXT')},'Body','Tessellation',(#90002));
#90004=IFCPRODUCTDEFINITIONSHAPE($,$,(#90003));
#90005=IFCROOF('0YvctVUKr0kugbFTf53O9T',$,'Strecha',$,$,${wall},#90004,$,$);
#90006=IFCRELCONTAINEDINSPATIALSTRUCTURE('0YvctVUKr0kugbFTf53O9V',$,$,$,(#90005),#${id('IFCBUILDINGSTOREY')});`,
  );
  await dialog.getByTestId('ifc-input').setInputFiles({
    name: 'architekt.ifc',
    mimeType: 'application/x-step',
    buffer: Buffer.from(foreign),
  });
  await expect(dialog.getByTestId('ifc-lost')).toContainText('IFCROOF × 1');
  await dialog.getByTestId('ifc-model-insert').click();
  await expect(dialog.getByTestId('ifc-model-name')).toContainText('architekt.ifc');
  await expect(dialog.getByTestId('ifc-model-zMm')).toHaveValue('0');
  await dialog.getByRole('button', { name: 'Zavřít' }).click();
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const view = page.getByRole('dialog', { name: '3D náhled stavby' });
  await expect(view.getByLabel('Model IFC')).toBeChecked();
  const types = view.getByTestId('ifc-types');
  await expect(types.getByRole('checkbox')).not.toHaveCount(0);
  await expect(types.getByLabel('Střecha', { exact: true })).toBeChecked();
  await view.getByLabel('Celá stavba').check();
  await page.waitForTimeout(500);
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-3d.png` });
  await types.getByLabel('Střecha', { exact: true }).uncheck();
  await view.getByLabel('Model IFC').uncheck();
  await expect(types).toBeHidden();
  expect(errors).toEqual([]);
});
