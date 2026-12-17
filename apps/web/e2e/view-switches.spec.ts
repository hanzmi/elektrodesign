import { expect, test } from '@playwright/test';
import { newProject, ribbonTab } from './helpers';

test('přepínače v Zobrazení reagují na klik přímo na přepínač i na popisek', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Zobrazení');
  // skutečný klik myší na viditelnou část ovládacího prvku, ne na skrytý input
  const hit = async (selector: string) => {
    const box = (await page.locator(selector).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  const switches = page.locator('.ribbon .fui-Switch');
  await expect(switches).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    const input = switches.nth(i).locator('input');
    const was = await input.isChecked();
    await hit(`.ribbon .fui-Switch >> nth=${i} >> .fui-Switch__indicator`);
    await expect(input).toBeChecked({ checked: !was });
    await hit(`.ribbon .fui-Switch >> nth=${i} >> label`);
    await expect(input).toBeChecked({ checked: was });
  }
  const radios = page.locator('.ribbon .fui-Radio');
  for (const i of [1, 2, 0]) {
    await hit(`.ribbon .fui-Radio >> nth=${i} >> .fui-Radio__indicator`);
    await expect(radios.nth(i).locator('input')).toBeChecked();
  }
});
