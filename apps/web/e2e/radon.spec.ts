import { expect, test } from '@playwright/test';

test('odvětrání podloží: chybějící napojení vede na místo, oprava, podklady a doklad', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles('../../fixtures/radon/house-radon.edc');
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const view = page.getByTestId('foundation-page');
  await view.getByTestId('level-services').click();
  await view.getByTestId('pipe-use-radon').click();
  const connected = view.getByTestId('radon-connected');
  await expect(connected).toHaveText('2 ze 2 polí napojena');
  await expect(view.getByTestId('radon-lengths')).toContainText('sběrné 10 m, plné 10 m');
  await expect(view.getByTestId('radon-region')).toHaveCount(2);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-radon.png' });

  // druhá větev přijde o napojení: jeden nález, jedno místo
  await view.getByTestId('pipe-run').nth(1).click();
  await view.getByTestId('pipe-run-settings').click();
  await view.getByTestId('pipe-target-startTarget').selectOption('');
  await expect(connected).toHaveText('1 ze 2 polí napojeno');
  await expect(view.locator('[data-testid=radon-region][data-state=blocked]')).toHaveCount(1);
  await view.getByTestId('pipe-run').first().click();
  await view.getByTestId('radon-issue-fieldBlocked').click();
  await expect(view.getByTestId('pipe-spot')).toBeVisible();
  await expect(view.getByTestId('pipe-part-form')).toContainText('R2.1');
  await expect(view.getByTestId('radon-branch')).toContainText('nemá cestu ven');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-radon-cut.png' });
  await view.getByTestId('pipe-target-startTarget').selectOption({ label: 'R1.3 odbočka' });
  await expect(connected).toHaveText('2 ze 2 polí napojena');
  // vodorovná čára nemá pro prohlížeč výšku, proto se počítá
  await expect(view.getByTestId('radon-trail')).not.toHaveCount(0);
  await expect(view.getByTestId('radon-effect')).toContainText('neověřená');

  // detail prostupu a doklad, který změna sestavy pošle k prověření
  await expect(view.getByTestId('radon-passages')).toHaveText(
    'Prostupy bez úplného detailu: 2 z 2',
  );
  await view.getByTestId('radon-passage-list').click();
  const passage = view.getByTestId('radon-passage').first();
  await passage.getByTestId('pipe-passage').click();
  await passage.getByTestId('pipe-passage-text').fill('Pouzdro podle detailu D2');
  await passage.getByTestId('pipe-passage-seal').fill('Manžeta podle projektu');
  await passage.getByTestId('pipe-passage-save').click();
  await expect(view.getByTestId('radon-passages')).toHaveText(
    'Prostupy bez úplného detailu: 1 z 2',
  );
  await view.getByTestId('radon-records').click();
  await view.getByTestId('radon-record-part').selectOption('');
  await view.getByTestId('radon-record-date').fill('2026-06-01');
  await view.getByTestId('radon-record-add').click();
  await expect(view.getByTestId('radon-record')).toHaveAttribute('data-state', 'valid');
  await view.getByTestId('radon-settings').click();
  await view.getByTestId('radon-mode').selectOption('prepared');
  await expect(view.getByTestId('radon-record')).toHaveAttribute('data-state', 'changed');
  await expect(view.getByTestId('radon-issue-fanReserve')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-radon-docs.png' });
});
