import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import {
  clickMm,
  ctrlClickMm,
  drawPolyline,
  drawTwoRooms,
  importUnderlay,
  newProject,
  openFloorSettings,
  screen,
  selectMode,
  setOpeningKind,
  useTool,
} from './helpers';

test.describe('editor půdorysu', () => {
  test.beforeEach(async ({ page }) => newProject(page));

  test('stěny s přichycením, T-styk a automatické místnosti s plochou', async ({ page }) => {
    await drawTwoRooms(page);
    await useTool(page, 'Místnost');
    await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
    await expect(page.getByTestId('plan-stats')).toContainText('Místnosti: 2');

    // výběr místnosti a plocha: světlé rozměry (2000 − 200) × (3000 − 200) mm
    await selectMode(page);
    await clickMm(page, 1000, 1500);
    await expect(page.getByTestId('room-area')).toHaveText('5,04 m²');
    await page.getByLabel('Název', { exact: true }).fill('Zádveří');
    await page.getByLabel('Název', { exact: true }).press('Enter');
    await expect(page.getByTestId('properties')).toContainText('Upraveno ručně');

    // zpět vrátí přejmenování, vpřed ho obnoví
    await page.keyboard.press('Control+z');
    await expect(page.getByLabel('Název', { exact: true })).toHaveValue('');
    await page.keyboard.press('Control+y');
    await expect(page.getByLabel('Název', { exact: true })).toHaveValue('Zádveří');
  });

  test('pravé tlačítko ukončí kreslení stěn a zadané úseky zůstanou', async ({ page }) => {
    const { startWalls } = await import('./helpers');
    await startWalls(page);
    await clickMm(page, 0, 0);
    await clickMm(page, 3000, 0);
    await clickMm(page, 3000, 2000);
    const p = await screen(page, 2000, 3000);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 2');
    // další levý klik začne novou lomenou čáru, ne pokračování té předchozí
    await clickMm(page, 0, 3000);
    await clickMm(page, 1000, 3000);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 3');
    // pravé tlačítko bez rozkreslené stěny kreslení vypne; klik pak nic nekreslí
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(page.getByTestId('wall-draw-exit')).toHaveCount(0);
    await clickMm(page, 0, 5000);
    await clickMm(page, 2000, 5000);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 3');
  });

  test('stěny se přitahují na pravý úhel i při nepřesném klikání', async ({ page }) => {
    // nepřesné body; magnet je srovná na obdélník 4000 × 3000
    await drawPolyline(
      page,
      [
        [0, 0],
        [4000, 200],
        [4180, 3000],
        [20, 3150],
      ],
      true,
    );
    await useTool(page, 'Místnost');
    await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
    await selectMode(page);
    await clickMm(page, 2000, 1500);
    // světlá plocha (4000 − 200) × (3000 − 200)
    await expect(page.getByTestId('room-area')).toHaveText('10,64 m²');
  });

  test('posun stěny tažením protáhne sousední stěny a rohy zůstanou pravoúhlé', async ({
    page,
  }) => {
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
    await useTool(page, 'Místnost');
    await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
    // posun stěn jen v úpravách stěn (nástroj Stěna)
    await useTool(page, 'Stěna');

    // horní (y = 0) stěnu táhneme o 500 mm ven, trochu i do strany
    const from = await screen(page, 2000, 0);
    const to = await screen(page, 2300, -500);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();

    await selectMode(page);
    await clickMm(page, 2000, 1500);
    // (4000 − 200) × (3500 − 200)
    await expect(page.getByTestId('room-area')).toHaveText('12,54 m²');
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 4');

    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('room-area')).toHaveText('10,64 m²');
  });

  test('vnitřní a venkovní kóta stěny jde přepsat', async ({ page }) => {
    await drawPolyline(
      page,
      [
        [0, 1000],
        [4000, 1000],
        [4000, 4000],
        [0, 4000],
      ],
      true,
    );
    await useTool(page, 'Místnost');
    await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
    // kóty jdou přepsat jen v úpravách stěn; plochu místnosti čteme ve výběru
    const roomArea = async (text: string) => {
      await selectMode(page);
      await clickMm(page, 1500, 2500);
      await expect(page.getByTestId('room-area')).toHaveText(text);
      await useTool(page, 'Stěna');
    };
    await useTool(page, 'Stěna');
    await clickMm(page, 2000, 1000);
    const scale = Number(await page.getByTestId('editor').getAttribute('data-scale'));
    const input = page.getByTestId('dimension-input');

    // venkovní kóta je nad stěnou (35 px od líce), vnitřní pod ní (25 px)
    await clickMm(page, 2000, 1000 - 100 - 35 / scale);
    await expect(input).toHaveValue('4200');
    await input.fill('4700');
    await input.press('Enter');

    await clickMm(page, 2000, 1000);
    await clickMm(page, 2000, 1000 + 100 + 25 / scale);
    await expect(input).toHaveValue('4300');
    await input.fill('4000');
    await input.press('Enter');

    // (4200 − 200) × (3000 − 200)
    await roomArea('11,20 m²');

    // volba strany: venkovní kóta 4400 → 4900 posunem levé stěny
    await clickMm(page, 2100, 1000);
    await clickMm(page, 2100, 1000 - 100 - 35 / scale);
    await expect(input).toHaveValue('4400');
    // tlačítka v pořadí podle obrazovky, zvýrazněná je výchozí strana
    await expect(page.getByRole('radio')).toHaveText(['◀ levou', '◀ obě ▶', 'pravou ▶']);
    await expect(page.getByRole('radio', { name: 'pravou ▶' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // klik na stranu hodnotu rovnou zapíše
    await input.fill('4900');
    await page.getByRole('radio', { name: '◀ levou' }).click();
    await expect(input).toBeHidden();
    // (4700 − 200) × 2800
    await roomArea('12,60 m²');
  });

  test('ruční místnost jako polygon', async ({ page }) => {
    await useTool(page, 'Místnost');
    await page.getByTestId('add-room').click();
    for (const [x, y] of [
      [0, 0],
      [2000, 0],
      [2000, 1000],
      [0, 1000],
    ] as const)
      await clickMm(page, x, y);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('plan-stats')).toContainText('Místnosti: 1');
    await selectMode(page);
    await clickMm(page, 1000, 500);
    await expect(page.getByTestId('room-area')).toHaveText('2,00 m²');
    await expect(page.getByTestId('properties')).toContainText('Ručně nakreslený polygon');
  });

  test('otvor na stěně, úprava a smazání; oprava jednoho objektu dvěma akcemi', async ({
    page,
  }) => {
    await drawPolyline(
      page,
      [
        [0, 0],
        [5000, 0],
      ],
      false,
    );
    await useTool(page, 'Otvor');
    await setOpeningKind(page, 'window');
    await clickMm(page, 2500, 0);
    await expect(page.getByTestId('plan-stats')).toContainText('Otvory: 1');

    // akce 1: klik na otvor, akce 2: Delete
    await selectMode(page);
    await clickMm(page, 2500, 0);
    await expect(page.getByTestId('properties')).toContainText('Otvor');
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('plan-stats')).toContainText('Otvory: 0');

    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('plan-stats')).toContainText('Otvory: 1');
  });

  test('tažení úchytu na kraji otvoru mění jeho šířku', async ({ page }) => {
    await drawPolyline(
      page,
      [
        [0, 0],
        [5000, 0],
      ],
      false,
    );
    await useTool(page, 'Otvor');
    await setOpeningKind(page, 'window');
    await clickMm(page, 2500, 0);
    await selectMode(page);

    // okno 1200 mm se středem 2500 → koncový kraj v 3100; táhneme ho na 3500
    const from = await screen(page, 3100, 0);
    const to = await screen(page, 3500, 150);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByLabel('Šířka (mm)')).toHaveValue('1600');

    // počáteční kraj z 1900 na 2300; koncový zůstane v 3500
    const from2 = await screen(page, 1900, 0);
    const to2 = await screen(page, 2300, 0);
    await page.mouse.move(from2.x, from2.y);
    await page.mouse.down();
    await page.mouse.move(to2.x, to2.y, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByLabel('Šířka (mm)')).toHaveValue('1200');

    await page.keyboard.press('Control+z');
    await expect(page.getByLabel('Šířka (mm)')).toHaveValue('1600');

    // kraje 1900–3500; táhneme konec na 2833 (933 mm)
    const dragEndTo2833 = async () => {
      const from3 = await screen(page, 3500, 0);
      const to3 = await screen(page, 2833, 0);
      await page.mouse.move(from3.x, from3.y);
      await page.mouse.down();
      await page.mouse.move(to3.x, to3.y, { steps: 5 });
      await page.mouse.up();
    };
    // okno nezapadává, jen se zaokrouhlí na 10 mm
    await dragEndTo2833();
    await expect(page.getByLabel('Šířka (mm)')).toHaveValue('930');
    await page.keyboard.press('Control+z');
    await expect(page.getByLabel('Šířka (mm)')).toHaveValue('1600');

    // dveře zapadnou na standardních 900 mm
    await setOpeningKind(page, 'door');
    await dragEndTo2833();
    await expect(page.getByLabel('Šířka (mm)')).toHaveValue('900');
  });

  test('kóty odstupů otvoru: zápis do kóty, posun tažením a pole ve vlastnostech', async ({
    page,
  }) => {
    // obdélník 5000 × 3000 se stěnami 200 mm → líce rohových stěn v 100 a 4900 mm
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
    await useTool(page, 'Otvor');
    await setOpeningKind(page, 'door');
    await clickMm(page, 2500, 0);
    await selectMode(page);
    await clickMm(page, 2500, 0);

    // dveře 900 mm se středem 2500 → odstupy 2050 − 100 = 1950 a 4900 − 2950 = 1950
    const before = page.getByLabel('Odstup od stěny – začátek (mm)');
    const after = page.getByLabel('Odstup od stěny – konec (mm)');
    await expect(before).toHaveValue('1950');
    await expect(after).toHaveValue('1950');

    // klik na kótu „začátek“ (nad kótovací čarou 22 px od líce stěny) a zápis hodnoty
    const scale = Number(await page.getByTestId('editor').getAttribute('data-scale'));
    await clickMm(page, (100 + 2050) / 2, 100 + 12 / scale);
    const input = page.getByTestId('dimension-input');
    await expect(input).toHaveValue('1950');
    await input.fill('500');
    await input.press('Enter');
    await expect(input).toBeHidden();
    await expect(before).toHaveValue('500');
    await expect(after).toHaveValue('3400');

    // posun otvoru tažením o 1000 mm
    const from = await screen(page, 1050, 0);
    const to = await screen(page, 2050, 80);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    await expect(before).toHaveValue('1500');

    // pole ve vlastnostech: odstup od konce
    await after.fill('1000');
    await after.press('Enter');
    await expect(before).toHaveValue('2900');

    // zkratky se v textových polích nezpracovávají, proto nejdřív opustíme pole
    await after.blur();
    await page.keyboard.press('Control+z');
    await expect(before).toHaveValue('1500');
  });

  test('přetažení otvoru na jinou stěnu; otvory se nepřekrývají', async ({ page }) => {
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
    await useTool(page, 'Otvor');
    await setOpeningKind(page, 'door');
    await clickMm(page, 2500, 0);
    await clickMm(page, 1000, 0); // druhé dveře 550–1450
    // Ctrl+klik do obsazeného místa vloží dveře do nejbližší volné mezery (1450–2050 je málo → 2950–3850)
    await ctrlClickMm(page, 2600, 0);
    await expect(page.getByTestId('plan-stats')).toContainText('Otvory: 3');
    await selectMode(page);
    const offset = page.getByLabel('Poloha středu od začátku stěny (mm)');
    await clickMm(page, 3400, 0);
    await expect(offset).toHaveValue('3400');

    const drag = async (from: [number, number], to: [number, number]) => {
      const a = await screen(page, ...from);
      const b = await screen(page, ...to);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await page.mouse.up();
    };

    // dveře ze spodní stěny na pravou (vede z 5000,0 do 5000,3000)
    await drag([2500, 0], [5000, 1500]);
    await expect(offset).toHaveValue('1500');
    await clickMm(page, 2500, 0);
    await expect(offset).toHaveCount(0);
    await clickMm(page, 5000, 1500);
    await expect(offset).toHaveValue('1500');

    // zpět na spodní stěnu přes souseda 550–1450 → zapadne vedle něj (1450–2350)
    await drag([5000, 1500], [1300, 0]);
    await expect(offset).toHaveValue('1900');

    // šířka, která by zasáhla do souseda, se odmítne s hláškou
    const width = page.getByLabel('Šířka (mm)');
    await width.fill('2000');
    await width.press('Enter');
    await expect(page.getByRole('alert')).toContainText('překrývá');
    // odmítnutá hodnota zůstane k opravě, Escape vrátí původní
    await expect(width).toHaveValue('2000');
    await width.press('Escape');
    await expect(width).toHaveValue('900');
  });

  test('posuvné dveře do pouzdra: pouzdro se vejde na stěnu a jde otočit', async ({ page }) => {
    await drawPolyline(
      page,
      [
        [0, 0],
        [4000, 0],
      ],
      false,
    );
    await useTool(page, 'Otvor');
    await setOpeningKind(page, 'pocketDoor');
    // klik u začátku stěny: dveře 800 mm se odsunou, aby se pouzdro vešlo (0–800 pouzdro)
    await clickMm(page, 300, 0);
    await expect(page.getByTestId('plan-stats')).toContainText('Otvory: 1');
    await selectMode(page);
    await clickMm(page, 1200, 0);
    const offset = page.getByLabel('Poloha středu od začátku stěny (mm)');
    await expect(offset).toHaveValue('1200');
    await expect(page.getByRole('button', { name: 'Otočit stranu otevírání' })).toHaveCount(0);

    // pouzdro na druhou stranu; posun ke konci stěny, kam by se pouzdro nevešlo, se odmítne
    await page.getByRole('button', { name: 'Pouzdro na druhou stranu' }).click();
    await offset.fill('3500');
    await offset.press('Enter');
    await expect(page.getByRole('alert')).toContainText('pouzdrem přesahuje');
    // odmítnutá hodnota zůstane k opravě, Escape vrátí původní
    await expect(offset).toHaveValue('3500');
    await offset.press('Escape');
    await expect(offset).toHaveValue('1200');
  });

  test('posun uzlu tažením pohne napojenými stěnami a změní plochu', async ({ page }) => {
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
    await useTool(page, 'Místnost');
    await page.getByTestId('add-room').click();
    await clickMm(page, 2000, 1500);
    await selectMode(page);
    await clickMm(page, 2000, 1500);
    await expect(page.getByTestId('room-area')).toHaveText('10,64 m²'); // 3,8 × 2,8

    await useTool(page, 'Stěna');
    const { screen } = await import('./helpers');
    const from = await screen(page, 4000, 3000);
    const to = await screen(page, 5000, 3000);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
    await selectMode(page);
    await clickMm(page, 2000, 1500);
    await expect(page.getByTestId('room-area')).not.toHaveText('10,64 m²');
  });

  test('v nástroji Stěna jde roh přetáhnout; napojené stěny se hýbou už během tažení', async ({
    page,
  }) => {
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
    await useTool(page, 'Stěna');
    const { screen } = await import('./helpers');
    const from = await screen(page, 4000, 3000);
    const to = await screen(page, 5000, 3000);
    const canvas = page.getByTestId('editor').locator('.konvajs-content canvas').first();
    const before = await canvas.screenshot();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    // ještě před puštěním je stěna jinde než na začátku
    const during = await canvas.screenshot();
    expect(during.equals(before)).toBe(false);
    await page.mouse.up();
    // po puštění zůstane stěna v nové poloze
    await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
  });

  test('roh puštěný na stěnu se napojí (T-styk); odtažený zpět před puštěním zůstane volný', async ({
    page,
  }) => {
    await drawPolyline(
      page,
      [
        [0, 0],
        [4000, 0],
      ],
      false,
    );
    await drawPolyline(
      page,
      [
        [2000, 2000],
        [2000, 1000],
      ],
      false,
    );
    await page.getByTestId('wall-draw-exit').click();
    const stats = page.getByTestId('plan-stats');
    await expect(stats).toContainText('Stěny: 2');
    const { screen } = await import('./helpers');
    const from = await screen(page, 2000, 1000);
    const onWall = await screen(page, 2000, 0);
    const away = await screen(page, 2600, 600);
    // přes stěnu a zase pryč: nic se nespojí
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(onWall.x, onWall.y, { steps: 6 });
    await page.mouse.move(away.x, away.y, { steps: 6 });
    await page.mouse.up();
    await expect(stats).toContainText('Stěny: 2');
    // puštěný na stěně: stěna se rozdělí
    await page.mouse.move(away.x, away.y);
    await page.mouse.down();
    await page.mouse.move(onWall.x, onWall.y, { steps: 6 });
    await page.mouse.up();
    await expect(stats).toContainText('Stěny: 3');
  });

  test('stěna dotažená k volným koncům dopočítá rohy; přetažená přes stěnu ji překříží', async ({
    page,
  }) => {
    await drawPolyline(
      page,
      [
        [0, 0],
        [4000, 0],
        [4000, 3000],
        [0, 3000],
      ],
      false,
    );
    await drawPolyline(
      page,
      [
        [-800, 100],
        [-800, 2900],
      ],
      false,
    );
    await page.getByTestId('wall-draw-exit').click();
    const stats = page.getByTestId('plan-stats');
    await expect(stats).toContainText('Stěny: 4');
    const { screen } = await import('./helpers');
    const drag = async (from: [number, number], to: [number, number]) => {
      const a = await screen(page, ...from);
      const b = await screen(page, ...to);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await page.mouse.up();
    };
    // levou stěnu posunout k volným koncům U (mezera 100 mm na obou koncích) → rohy se dopočítají
    await drag([-800, 1500], [0, 1500]);
    await expect(stats).toContainText('Stěny: 4');
    await useTool(page, 'Místnost');
    await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
    await expect(stats).toContainText('Místnosti: 1');
    await selectMode(page);
    await clickMm(page, 2000, 1500);
    await expect(page.getByTestId('room-area')).toHaveText('10,64 m²');

    // nová stěna, její roh přetažený přes horní stěnu → křížení (obě se rozdělí)
    await drawPolyline(
      page,
      [
        [2000, 1500],
        [2000, 1000],
      ],
      false,
    );
    await page.getByTestId('wall-draw-exit').click();
    await expect(stats).toContainText('Stěny: 5');
    await drag([2000, 1000], [2000, -1000]);
    await expect(stats).toContainText('Stěny: 7');
  });

  test('kurzor: ruka nad stěnou a rohem, jinde šipka', async ({ page }) => {
    await drawPolyline(
      page,
      [
        [0, 0],
        [4000, 0],
        [4000, 3000],
      ],
      false,
    );
    // úpravy stěn: ruka nad stěnou
    await page.getByTestId('wall-draw-exit').click();
    const cursor = () =>
      page
        .getByTestId('editor')
        .locator('.konvajs-content')
        .evaluate((el) => (el.parentElement as HTMLElement).style.cursor);
    const { screen } = await import('./helpers');
    const wall = await screen(page, 2000, 0);
    await page.mouse.move(wall.x, wall.y);
    await expect.poll(cursor).toBe('pointer');
    const empty = await screen(page, 2000, 2000);
    await page.mouse.move(empty.x, empty.y);
    await expect.poll(cursor).toBe('');
  });

  test('více podlaží a zarovnání přes dva body', async ({ page }) => {
    await drawPolyline(
      page,
      [
        [0, 0],
        [4000, 0],
      ],
      false,
    );
    await page.getByRole('button', { name: 'Přidat podlaží' }).click();
    await page.getByRole('button', { name: '2. podlaží' }).click();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 0');
    await drawPolyline(
      page,
      [
        [1000, 1000],
        [5000, 1000],
      ],
      false,
    );
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 1');

    await openFloorSettings(page);
    await page.getByRole('button', { name: 'Zarovnat podlaží' }).click();
    await clickMm(page, 1000, 1000);
    await clickMm(page, 5000, 1000);
    await clickMm(page, 0, 0);
    await clickMm(page, 4000, 0);
    await expect(page.getByRole('status')).toHaveText('Podlaží zarovnáno.');

    await page.getByRole('button', { name: '1. podlaží' }).click();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 1');
  });

  test('HST: dělení na dílce zlomkem, typ a směr posunu', async ({ page }) => {
    await drawPolyline(
      page,
      [
        [0, 0],
        [6000, 0],
      ],
      false,
    );
    await useTool(page, 'Otvor');
    await setOpeningKind(page, 'liftSlide');
    await clickMm(page, 3000, 0);
    await selectMode(page);
    await clickMm(page, 3000, 0);
    const width = page.getByLabel('Šířka (mm)');
    await width.fill('4400');
    await width.press('Enter');

    // výchozí: posuvný + fix napůl; 1/3 posuvná, 2/3 fix
    const first = page.getByLabel('Šířka dílce 1 (mm)');
    await expect(first).toHaveValue('2200');
    await first.fill('1/3');
    await first.press('Enter');
    await expect(first).toHaveValue('1467');
    await expect(page.getByLabel('Šířka dílce 2 (mm)')).toHaveValue('2933');
    await expect(page.getByLabel('Typ dílce 1')).toHaveValue('end');
    await expect(page.getByLabel('Typ dílce 2')).toHaveValue('fixed');

    // HST nemá závěs ani stranu otevírání dveří, jen stranu posuvné roviny
    await expect(page.getByRole('button', { name: 'Otočit závěs' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Posuvné dílce na druhou stranu stěny' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);

    // směr posunu otočit; nesmyslná šířka se neuloží
    await page.getByRole('button', { name: 'Otočit směr posunu' }).click();
    await expect(page.getByLabel('Typ dílce 1')).toHaveValue('start');
    await first.fill('5000');
    await first.press('Enter');
    await expect(first).toHaveAttribute('aria-invalid', 'true');
    await first.press('Escape');
    await expect(first).toHaveValue('1467');

    // tři dílce: prostřední posuvný, krajní fix
    await page.getByLabel('Počet dílců').selectOption('3');
    await page.getByLabel('Typ dílce 1').selectOption('fixed');
    await page.getByLabel('Typ dílce 2').selectOption('start');
    await expect(page.getByLabel('Šířka dílce 3 (mm)')).toHaveValue('1467');
    // zpět jedním krokem
    await page.getByRole('button', { name: 'Zpět' }).click();
    await expect(page.getByLabel('Typ dílce 2')).toHaveValue('fixed');
  });

  test('starší automatické uložení se převede na novou verzi; nečitelné se odloží', async ({
    page,
  }) => {
    const v2 = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../../../fixtures/edc/v2-hst-door.project.json', import.meta.url)),
        'utf8',
      ),
    );
    const put = (project: unknown) =>
      page.evaluate(
        (project) =>
          new Promise<void>((resolve, reject) => {
            const q = indexedDB.open('elektrodesign');
            q.onsuccess = () => {
              const tx = q.result.transaction('autosave', 'readwrite');
              tx.objectStore('autosave').put({
                key: 'current',
                project,
                assets: {},
                savedAt: '2026-01-01T00:00:00Z',
              });
              tx.oncomplete = () => {
                q.result.close();
                resolve();
              };
              tx.onerror = () => reject(tx.error);
            };
          }),
        project,
      );
    await put(v2);
    await page.reload();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 1');
    await expect(page.getByTestId('plan-stats')).toContainText('Otvory: 2');

    await put({ schemaVersion: 2, broken: true });
    await page.reload();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 0');
    const kept = await page.evaluate(
      () =>
        new Promise<unknown>((resolve) => {
          const q = indexedDB.open('elektrodesign');
          q.onsuccess = () => {
            const g = q.result.transaction('autosave').objectStore('autosave').get('unreadable');
            g.onsuccess = () => resolve(g.result?.project);
          };
        }),
    );
    expect(kept).toEqual({ schemaVersion: 2, broken: true });
  });

  test('odložený projekt, který už jde načíst, obnoví uživatel jedním klikem', async ({ page }) => {
    const v2 = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../../../fixtures/edc/v2-hst-door.project.json', import.meta.url)),
        'utf8',
      ),
    );
    await page.evaluate(
      (project) =>
        new Promise<void>((resolve, reject) => {
          const q = indexedDB.open('elektrodesign');
          q.onsuccess = () => {
            const tx = q.result.transaction('autosave', 'readwrite');
            tx.objectStore('autosave').put({
              key: 'unreadable',
              project,
              assets: {},
              savedAt: '2026-01-01T00:00:00Z',
            });
            tx.oncomplete = () => {
              q.result.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
      v2,
    );
    await page.reload();
    const banner = page.getByTestId('set-aside');
    await expect(banner).toContainText('Projekt v2');
    await banner.getByRole('button', { name: 'Obnovit odložený projekt' }).click();
    await expect(banner).toBeHidden();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 1 · Otvory: 2');
    // prázdný dosavadní projekt se neodkládá → po znovunačtení už nic nenabízí
    await page.waitForTimeout(800);
    await page.reload();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 1 · Otvory: 2');
    await expect(page.getByTestId('set-aside')).toBeHidden();
  });

  test('automatické uložení obnoví projekt po znovunačtení stránky', async ({ page }) => {
    await drawTwoRooms(page);
    await page.waitForTimeout(800); // debounce autosave
    await page.reload();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 7');
    await expect(page.getByRole('status')).toHaveText('Obnoven automaticky uložený projekt.');
  });
});

test('podklad z importu půdorysu a jeho nová kalibrace', async ({ page }) => {
  await newProject(page);
  await importUnderlay(page, '../../fixtures/rastr/hero-floorplan.png');
  await openFloorSettings(page);
  const scale = page.getByText(/Měřítko: [\d.]+ mm\/px/);
  await expect(scale).toBeVisible();
  const before = await scale.textContent();
  // přeměření dvěma body: změřená vzdálenost 2000 mm se prohlásí za 5000 mm
  await page.getByRole('button', { name: 'Kalibrovat měřítko' }).click();
  await clickMm(page, 0, 0);
  await clickMm(page, 2000, 0);
  await expect(page.getByText('Naměřeno v současném měřítku: 2000 mm')).toBeVisible();
  await page.getByTestId('calibrate-length').fill('5000');
  await page.getByTestId('calibrate-length').press('Enter');
  await page.getByRole('button', { name: 'Použít měřítko' }).click();
  await expect(scale).not.toHaveText(before!);
});

test('HST po změně z okna začíná u podlahy a starší otvor lze opravit ve 3D', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
    ],
    false,
  );
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'window');
  await clickMm(page, 3000, 0);
  await selectMode(page);
  await clickMm(page, 3000, 0);
  const props = page.getByTestId('properties');
  const height = props.getByLabel('Výška (mm)', { exact: true }),
    sill = props.getByLabel('Parapet (mm)');
  await props.getByLabel('Druh otvoru').selectOption('liftSlide');
  await expect(sill).toHaveValue('0');
  await expect(height).toHaveValue('2400');
  const width = props.getByLabel('Šířka (mm)');
  await width.fill('4400');
  await width.press('Enter');
  await height.fill('1500');
  await height.press('Enter');
  await sill.fill('900');
  await sill.press('Enter');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '3D náhled stavby' });
  const input = dialog.getByLabel('Výška od podlahy (mm)');
  await expect(input).toHaveValue('2400');
  await input.fill('2450');
  await dialog.getByText('Protáhnout k podlaze').click();
  await expect(input).toHaveCount(0);
  await dialog.getByText('Zavřít').click();
  await expect(sill).toHaveValue('0');
  await expect(width).toHaveValue('4400');
  await expect(height).toHaveValue('2450');
  await page.keyboard.press('Control+z');
  await expect(sill).toHaveValue('900');
});
