import { expect, test } from '@playwright/test';
import { newProject, useWideFont } from './helpers';

// „Uloženo v prohlížeči“ je delší než „Ukládám…“: lišta se nesmí při uložení zalomit,
// jinak výkres poskočí uživateli pod rukou.
for (const wide of [false, true])
  for (const width of [1260, 1271, 1280, 1366, 1401, 1440, 1501, 1920])
    test(`uložení nezmění výšku horní lišty (šířka ${width}${wide ? ', široké písmo' : ''})`, async ({
      page,
    }) => {
      if (wide) await useWideFont(page);
      await page.setViewportSize({ width, height: 900 });
      await newProject(page);
      const state = page.getByTestId('save-state');
      const heights = await state.evaluate((el) => {
        const bar = el.closest('header')!;
        const text = el.firstChild as Text;
        const shown = text.data;
        const out = ['Prázdný výkres', 'Ukládám…', 'Neuloženo', 'Uloženo v prohlížeči'].map((s) => {
          text.data = s;
          return bar.getBoundingClientRect().height;
        });
        text.data = shown;
        return out;
      });
      expect(new Set(heights).size, heights.join(' / ')).toBe(1);
      expect(heights[0]).toBeLessThan(60);
      // nic nepřeteče mimo okno
      expect(await page.evaluate(() => document.querySelector('.titlebar')!.scrollWidth)).toBe(
        width,
      );
    });
