import { expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  selectMode,
  openConnect,
  openView,
  pickProduct,
} from './helpers';

test.describe('pohled Rozvaděč (M5a)', () => {
  test('rozložení, přesun přístroje, zpět a návrh skříně', async ({ page }) => {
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
    await pickItem(page, 'GEN-RZV');
    await clickMm(page, 3200, 300);
    await selectMode(page);
    await clickMm(page, 3200, 50);
    await expect(page.getByTestId('panel-board')).toContainText('Rozvaděč RP');
    await page.getByTestId('panel-add-rcd').click();
    await page.getByTestId('panel-add-breaker').click();
    await page.getByTestId('panel-add-breaker').click();

    await page.getByTestId('panel-open-view').click();
    const view = page.getByTestId('panel-view');
    await expect(view).toBeVisible();
    await expect(page.getByTestId('panel-unplaced')).toContainText('FI01');
    await expect(page.getByTestId('panel-usage')).toContainText('Skříň není zadaná');

    // automatické rozložení: skříň 1 × 12, chránič a jističe za sebou
    await page.getByTestId('panel-layout').click();
    await expect(page.getByTestId('panel-unplaced')).toHaveCount(0);
    await expect(page.getByTestId('panel-usage')).toHaveText('Obsazeno 6 z 12 TE · volno 6');
    const fa02 = page.locator('[data-testid="panel-front-device"][data-label="FA02"]');
    await expect(fa02).toHaveAttribute('data-index', '5');

    // příslušenství: přidat, změnit počet, vrátit
    await pickProduct(page.getByTestId('accessory-add'), 'OEZ-37379');
    const qty = page.getByTestId('accessory-qty-OEZ-37379');
    await qty.fill('4');
    await qty.press('Enter');
    await expect(qty).toHaveValue('4');
    await qty.blur();
    await expect(page.getByTestId('panel-accessory')).toContainText('OEZ:37379 · balení 20 ks');
    await page.keyboard.press('Control+z');
    await expect(qty).toHaveValue('1');
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('panel-accessory')).toHaveCount(0);

    // kontrola skříně: bez údajů nelze ověřit, malá skříň nevyhoví
    await page.getByTestId('panel-sub-check').click();
    const width = page.getByTestId('check-width');
    await expect(width).toHaveAttribute('data-status', 'unknown');
    await page.getByTestId('check-dimensions').fill('200 x 300 x 90');
    await page.getByTestId('check-dimensions').press('Enter');
    await expect(width).toHaveAttribute('data-status', 'over');
    await expect(width).toContainText('potřeba nejméně 210 mm, skříň 200 mm');
    await expect(page.getByTestId('check-reserve')).toContainText('Řada 1: obsazeno 6 TE');
    await expect(page.getByTestId('check-order')).toContainText('FA02');
    await expect(page.getByTestId('check-loss')).toContainText('známé ztráty');
    if (process.env['ZZ_SHOT']) await page.screenshot({ path: process.env['ZZ_SHOT'] });
    await page.getByTestId('check-dimensions').blur();
    await page.keyboard.press('Control+z');
    await expect(width).toHaveAttribute('data-status', 'unknown');
    await page.getByTestId('panel-sub-front').click();

    // výběr a klik na volné místo = ruční přesun
    await fa02.click();
    await expect(page.getByTestId('panel-view-device')).toContainText('FA02');
    await page.locator('[data-testid="panel-slot"][data-row="0"][data-index="10"]').click();
    await expect(fa02).toHaveAttribute('data-index', '10');
    await expect(page.getByTestId('panel-view-device')).toContainText('ručně umístěno');

    // nové rozložení ruční polohu nezmění; zpět ji vrátí
    await page.getByTestId('panel-layout').click();
    await expect(fa02).toHaveAttribute('data-index', '10');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await expect(fa02).toHaveAttribute('data-index', '5');

    // duplikát se vybere a dostane další označení i místo na liště
    await page.getByTestId('panel-view-device').getByTestId('pd-duplicate').click();
    await expect(page.getByTestId('panel-view-device')).toContainText('FA03');
    await expect(page.locator('[data-testid="panel-front-device"][data-label="FA03"]')).toHaveCount(
      1,
    );
    await page.keyboard.press('Control+z');

    // menší skříň než přístroje → nález s návrhem a jeho použití
    await page.getByTestId('enc-per-row').fill('4');
    await page.getByTestId('enc-per-row').press('Enter');
    await expect(page.getByTestId('panel-issues')).toContainText('navrhuji skříň 1 × 12 TE');
    await page.getByTestId('panel-use-suggested').click();
    await expect(page.getByTestId('panel-issues')).toHaveCount(0);
  });
});

test.describe('schéma a obvody rozvaděče (M5b)', () => {
  test('jednopólové schéma, tabulka obvodů a společný výběr', async ({ page }) => {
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
    await pickItem(page, 'GEN-RZV');
    await clickMm(page, 3200, 300);
    await selectMode(page);
    await clickMm(page, 3200, 50);
    for (const k of ['mainSwitch', 'spd', 'rcd', 'breaker', 'breaker'])
      await page.getByTestId(`panel-add-${k}`).click();
    await page.getByTestId('panel-open-view').click();

    await page.getByTestId('panel-sub-schema').click();
    const sld = page.getByTestId('panel-sld');
    await expect(sld).toBeVisible();
    // výkres A3 (M8a): značky hlavního vypínače, SPD, chrániče a dvou jističů; sloupec na vývod
    await expect(sld.locator('[data-testid="sld-sheet"]')).toHaveCount(1);
    await expect(sld.locator('[data-testid="sld-symbol"]')).toHaveCount(5);
    await expect(sld.locator('[data-testid="sld-column"]')).toHaveCount(4);
    await expect(sld).toContainText('ROZVADĚČ – RP');
    await expect(sld).toContainText('Návrh – ověřit projektantem a revizním technikem.');
    await sld.locator('[data-testid="sld-symbol"][data-label="FA02"]').click();
    await expect(sld.locator('[data-testid="sld-symbol"][data-label="FA02"]')).toHaveClass(
      /selected/,
    );

    await page.getByTestId('panel-sub-circuits').click();
    const rows = page.getByTestId('circuit-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('RP/FA01');
    await expect(rows.nth(0)).toContainText('rezerva');
    await expect(rows.nth(1)).toHaveClass(/selected/);

    await rows.nth(0).click();
    await page.getByTestId('panel-sub-front').click();
    await expect(page.getByTestId('panel-view-device')).toContainText('FA01');
  });
});

test.describe('kontroly a nálezy (M5c)', () => {
  test('nález u zásuvky bez chrániče, proklik do tabulky obvodů, náprava', async ({ page }) => {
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
    await pickItem(page, 'GEN-RZV');
    await clickMm(page, 3200, 300);
    await pickItem(page, 'GEN-ZAS-1');
    await clickMm(page, 600, 300);
    await selectMode(page);
    await clickMm(page, 3200, 50);
    await page.getByTestId('panel-add-breaker').click();
    await clickMm(page, 600, 150);
    await openConnect(page);
    await page.getByTestId('connect-device').selectOption({ label: 'FA01 · Jistič' });
    await page.getByTestId('connect-save').click();

    await page.getByTestId('findings-toggle').click();
    const panel = page.getByTestId('findings-panel');
    await expect(panel).toBeVisible();
    const noRcd = panel.locator('[data-code="socketNoRcd"]');
    await expect(noRcd).toContainText('Zásuvkový obvod RP/FA01 není pod proudovým chráničem.');
    await expect(panel.locator('[data-code="noSpd"]')).toBeVisible();

    await noRcd.click();
    await expect(page.getByTestId('panel-view')).toBeVisible();
    await expect(page.getByTestId('circuit-row').first()).toHaveClass(/selected/);

    // náprava: přepěťová ochrana do rozvaděče → nález zmizí
    await expect(page.getByTestId('area-panels')).toHaveAttribute('aria-current', 'page');
    await page.getByTestId('panel-palette-spd').click();
    await page.getByTestId('findings-back').click();
    await expect(panel).toBeVisible();
    await expect(panel.locator('[data-code="noSpd"]')).toHaveCount(0);

    // hodnota z normy, která chybí, vede na své pravidlo v přehledu norem
    const missing = panel.locator('[data-code="missingValue"]').first();
    const values = missing.locator('xpath=ancestor::details[1]/summary');
    if (await values.count()) await values.click();
    await missing.click();
    await expect(page.locator('[data-testid="compliance-rule"][data-shown]')).toBeVisible();
    await page.getByTestId('help-toggle').click();

    // přidaný přístroj se umístí rovnou na první volné místo lišty
    await page.getByTestId('panel-palette-breaker').click();
    await page.getByTestId('panel-sub-front').click();
    await expect(
      page.locator('[data-testid="panel-front-device"][data-label="FA02"]'),
    ).toBeVisible();
    await expect(page.getByTestId('panel-unplaced')).not.toContainText('FA02');
  });
});

test.describe('zapojení v čelním pohledu', () => {
  test('svorkovnice vývodů podle kabelu, propojka chrániče, vypnutí zobrazení', async ({
    page,
  }) => {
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
    await pickItem(page, 'GEN-RZV');
    await clickMm(page, 3200, 300);
    await pickItem(page, 'GEN-ZAS-1');
    await clickMm(page, 600, 300);
    await selectMode(page);
    await clickMm(page, 3200, 50);
    await page.getByTestId('panel-add-rcd').click();
    await page.getByTestId('panel-add-breaker').click();
    await clickMm(page, 600, 150);
    await openConnect(page);
    await page.getByTestId('connect-device').selectOption({ label: 'FA01 · Jistič' });
    await page.getByTestId('connect-save').click();
    await clickMm(page, 3200, 50);
    await page.getByTestId('panel-open-view').click();
    await page.getByTestId('panel-layout').click();

    // FA01 zatím není pod chráničem: napájí ho vodič z přívodu
    await expect(page.locator('[data-testid="panel-wire"][data-to="FA01"]')).toHaveCount(1);
    await expect(page.getByTestId('panel-busbar')).toHaveCount(0);
    // přiřazení pod chránič přímo v pohledu Rozvaděč
    await page.locator('[data-testid="panel-front-device"][data-label="FA01"]').click();
    await page.getByTestId('pd-fed-from').selectOption({ label: 'FI01 · Chránič' });
    await expect(page.locator('[data-testid="panel-wire"][data-to="FA01"]')).toHaveCount(0);

    const group = page.locator('[data-testid="panel-terminal-group"][data-label="FA01"]');
    await expect(group).toHaveAttribute('data-conductors', 'L,N,PE');
    // patrová svorka: L, N a PE nad sebou, N a PE z ní vedou na přípojnice
    await expect(group.locator('rect.pf-term')).toHaveCount(3);
    await expect(page.locator('[data-testid="panel-net"][data-bar="N FI01"]')).toHaveAttribute(
      'data-count',
      '1',
    );
    await expect(page.locator('[data-testid="panel-net"][data-bar="N"]')).toHaveCount(0);
    // N obvodu pod chráničem na N svorkovnici chrániče, PE na společné PE přípojnici
    await expect(page.locator('[data-testid="panel-bridge"][data-label="N FI01"]')).toHaveAttribute(
      'data-count',
      '2', // N z chrániče a vývod FA01
    );
    await expect(page.locator('[data-testid="panel-bridge"][data-label="N"]')).toHaveAttribute(
      'data-count',
      '2', // propojka z PE a vstupní N chrániče
    );
    // PE řadové svorky jde DIN lištou: žádný vodič, lišta se zvýrazní po kliknutí
    const peBar = page.locator('[data-testid="panel-bridge"][data-label="PE"]');
    await expect(peBar).toHaveAttribute('data-count', '3'); // PEN, propojka na N, MET
    await expect(peBar).toHaveAttribute('data-rail', '1');
    await expect(page.locator('[data-testid="panel-net"][data-bar="PE"]')).toHaveCount(0);
    await expect(page.getByTestId('panel-rail-pe')).toHaveCount(1); // FA01 je vybraný
    await peBar.click();
    await expect(page.getByTestId('panel-rail-pe-note')).toHaveText('PE vede DIN lištou');
    await peBar.click();
    await expect(page.getByTestId('panel-rail-pe')).toHaveCount(0);
    await expect(page.locator('[data-testid="panel-rcd-n"][data-rcd="FI01"]')).toHaveCount(1);
    await expect(page.getByTestId('panel-pen-to-pe')).toHaveCount(1);
    // klik na N přípojnici zvýrazní vše, co je na ni připojené
    const barN = page.locator('[data-testid="panel-bridge"][data-label="N"]');
    const barFi = page.locator('[data-testid="panel-bridge"][data-label="N FI01"]');
    await barFi.click();
    await expect(page.locator('[data-testid="panel-net"][data-bar="N FI01"]')).toHaveClass(/hl/);
    await expect(page.getByTestId('panel-rcd-n')).toHaveClass(/hl/);
    await expect(page.getByTestId('panel-n-feed')).toHaveClass(/dim/);
    await barN.click();
    await expect(page.getByTestId('panel-n-feed')).toHaveClass(/hl/);
    await expect(page.getByTestId('panel-pen-split')).toHaveClass(/hl/);
    await expect(page.getByTestId('panel-rcd-n')).toHaveClass(/dim/);
    await barN.click();
    await expect(page.locator('.panel-front .dim, .panel-front .hl')).toHaveCount(0);
    await expect(page.getByTestId('panel-terminal-rail')).toHaveCount(1);
    await expect(page.locator('[data-testid="panel-busbar"][data-from="FI01"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="panel-wire"][data-to="FI01"]')).toHaveCount(1);
    await expect(page.getByTestId('panel-feed').locator('option').first()).toHaveText(
      'Přívod (přípojka ze sítě – hlavní rozvaděč)',
    );
    await expect(page.getByTestId('panel-incoming')).toHaveAttribute(
      'data-conductors',
      'L1,L2,L3,PEN',
    );
    await expect(page.getByTestId('panel-pen-split')).toHaveCount(1);
    await expect(page.getByTestId('panel-met')).toHaveCount(1);
    // klik na přívod: volba sítě projektu
    await page.getByTestId('panel-incoming').locator('rect.pf-term').first().click();
    await expect(page.getByTestId('incoming-detail')).toBeVisible();
    await page.getByTestId('incoming-network').selectOption('TN-S');
    await expect(page.getByTestId('panel-incoming')).toHaveAttribute(
      'data-conductors',
      'L1,L2,L3,N,PE',
    );
    await expect(page.getByTestId('panel-pen-split')).toHaveCount(0);
    await page.getByTestId('incoming-network').selectOption('TN-C-S');
    await expect(page.getByTestId('panel-pen-split')).toHaveCount(1);
    // automatický výběr svorek: kabel L/N/PE → jedna patrová svorka
    await expect(group.getByTestId('panel-lnpe')).toHaveCount(1);
    await expect(page.getByTestId('panel-terminal-blocks')).toContainText('L/N/PE: 1 ks');

    // klik na svorky vybere jistič
    await group.locator('rect.pf-term').first().click();
    await expect(page.getByTestId('panel-view-device')).toContainText('FA01');

    // fáze: chránič 2F na L1+L3, jistič 1F na L2 → nesoulad v Kontrolách
    await page.locator('[data-testid="panel-front-device"][data-label="FI01"]').click();
    await page.getByTestId('pd-phase-count').selectOption('2');
    await page.getByTestId('pd-phases').selectOption('L1,L3');
    await expect(
      page.locator(
        '[data-testid="panel-front-device"][data-label="FI01"] [data-testid="pf-phase"]',
      ),
    ).toHaveText('L1+L3');
    await page.locator('[data-testid="panel-front-device"][data-label="FA01"]').click();
    await page.getByTestId('pd-phase-count').selectOption('1');
    await page.getByTestId('pd-phases').selectOption('L2');
    await page.getByTestId('findings-toggle').click();
    await expect(page.getByTestId('findings-panel')).toContainText('chránič FI01 vede jen L1, L3');
    await page.getByTestId('pd-phases').selectOption('L3');
    await expect(page.getByTestId('findings-panel')).not.toContainText('vede jen');
    await page.getByTestId('findings-toggle').click();

    // přívod chrániče vede všemi jeho fázemi v jejich barvách, propojka k jističi jeho fází
    const feed = page.locator('[data-testid="panel-wire"][data-to="FI01"]');
    await expect(feed).toHaveAttribute('data-phases', 'L1,L3');
    await page.locator('[data-testid="panel-front-device"][data-label="FI01"]').click();
    await page.getByTestId('pd-phase-count').selectOption('3');
    await expect(feed).toHaveAttribute('data-phases', 'L1,L2,L3');
    for (const ph of ['l1', 'l2', 'l3'])
      await expect(feed.locator(`path.pf-wire.${ph}`)).toHaveCount(1);
    // svorky chrániče jsou od sebe na jeden modul (36 px), N vpravo
    const ports = await page
      .locator('[data-testid="panel-front-device"][data-label="FI01"] [data-testid="pf-port"]')
      .evaluateAll((els) =>
        els
          .filter((e) => e.getAttribute('cy') === '5')
          .map((e) => [e.getAttribute('data-pole'), Number(e.getAttribute('cx'))] as const),
      );
    expect(ports.map(([pole]) => pole)).toEqual(['L1', 'L2', 'L3', 'N']);
    for (let i = 1; i < ports.length; i++)
      expect(ports[i]![1] - ports[i - 1]![1]).toBeGreaterThan(34);
    await expect(page.locator('[data-testid="panel-busbar"][data-from="FI01"]')).toHaveAttribute(
      'data-phases',
      'L3',
    );
    await expect(group.locator('path.pf-out-wire.l3')).toHaveCount(1);

    // vstupní N chrániče z hlavní N přípojnice; vodiče vybraného chrániče jsou zvýrazněné
    const nFeed = page.locator('[data-testid="panel-n-feed"][data-rcd="FI01"]');
    await expect(nFeed).toHaveClass(/\bhl\b/);
    await expect(page.locator('[data-testid="panel-rcd-n"][data-rcd="FI01"]')).toHaveClass(
      /\bhl\b/,
    );
    await expect(feed.locator('path.pf-wire.hl')).toHaveCount(3);
    await expect(group.locator('path.pf-out-wire.dim')).toHaveCount(1);
    await page.locator('[data-testid="panel-front-device"][data-label="FA01"]').click();
    await expect(nFeed).toHaveClass(/\bdim\b/);
    await expect(group.locator('path.pf-out-wire.hl')).toHaveCount(1);
    // klik mimo přístroje výběr i zvýraznění zruší
    await page.locator('rect.pf-box').click({ position: { x: 4, y: 100 } });
    await expect(page.locator('.panel-front .dim, .panel-front .hl')).toHaveCount(0);

    await page.getByTestId('panel-front-menu').click();
    await page.getByTestId('panel-wiring-toggle').uncheck();
    await expect(page.getByTestId('panel-terminals')).toHaveCount(0);
  });
});

test('KNX aktor: druh a počet kanálů i změna na binární vstup přímo v pohledu Rozvaděč', async ({
  page,
}) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAL-MOTOR');
  await clickMm(page, 1200, 300);
  await selectMode(page);
  await openView(page, 'panel');
  await page.getByRole('button', { name: 'KNX aktor', exact: true }).click();
  const ak = page.locator('[data-testid="panel-front-device"][data-label="AK1"]');
  await ak.click();
  const detail = page.getByTestId('panel-view-device');
  await detail.getByTestId('pd-channel-type').selectOption({ label: 'žaluziový' });
  await detail.getByTestId('pd-channels').fill('8');
  await detail.getByTestId('pd-channels').press('Enter');
  await expect(ak).toContainText('8× žaluziový');
  if (process.env['AK_SHOT']) await page.screenshot({ path: process.env['AK_SHOT'] });
  await detail.getByTestId('pd-channel-type').selectOption({ label: 'stmívací' });
  await expect(ak).toContainText('8× stmívací');
  await detail.getByTestId('pd-channel-type').selectOption({ label: 'žaluziový' });

  // obsazený aktor na binární vstup změnit nejde a důvod je vidět
  await openView(page, 'plan');
  await clickMm(page, 1200, 130);
  await openConnect(page);
  await page.getByTestId('connect-device').selectOption({ index: 1 });
  await page.getByTestId('connect-save').click();
  await openView(page, 'panel');
  await ak.click();
  await expect(detail.getByTestId('pd-unsuitable')).toHaveCount(0);
  // kabel k žaluzii: svorka pro každou žílu – černá, hnědá, modrá (N), zelenožlutá (PE)
  const blind = page.locator('[data-testid="panel-terminal-group"][data-label="AK1.A"]');
  await expect(blind).toHaveAttribute('data-conductors', 'BK,BN,N,PE');
  await expect(blind.locator('rect.pf-term')).toHaveCount(4);
  await expect(blind.locator('path.pf-out-wire')).toHaveCount(2);
  // průchozí svorka pro černou a patrová pro hnědou, N a PE; N a PE na přípojnicích
  await expect(blind.getByTestId('panel-feed-through')).toHaveCount(1);
  await expect(blind.getByTestId('panel-lnpe')).toHaveCount(1);
  await expect(page.locator('[data-testid="panel-net"][data-bar="N"]')).toHaveCount(1);
  // další druhy kanálů: univerzální žaluzii snese, topný ne
  await detail.getByTestId('pd-channel-type').selectOption('universal');
  await expect(detail.getByTestId('pd-unsuitable')).toHaveCount(0);
  await detail.getByTestId('pd-channel-type').selectOption('heating');
  await expect(detail.getByTestId('pd-unsuitable')).toHaveCount(1);
  if (process.env['TERM_SHOT'])
    await page.getByTestId('panel-front').screenshot({ path: process.env['TERM_SHOT'] });
  await detail.getByTestId('pd-channel-type').selectOption({ label: 'stmívací' });
  await expect(detail.getByTestId('pd-unsuitable')).toContainText('1 připojený prvek');
  await detail.getByTestId('pd-channel-type').selectOption({ label: 'žaluziový' });
  await detail.getByTestId('pd-kind').selectOption({ label: 'KNX binární vstup' });
  await expect(page.getByTestId('panel-command-error')).toContainText('nemá dost vývodů');
  await expect(ak).toContainText('žaluziový');

  // bez připojených prvků ano: odpojí je tlačítko v detailu i místní nabídka aktoru
  const off = detail.getByTestId('pd-disconnect-all');
  await expect(off).toHaveText('Odpojit všechny prvky (1)');
  if (process.env['OFF_SHOT']) await page.screenshot({ path: process.env['OFF_SHOT'] });
  await off.click();
  await expect(off).toHaveCount(0);
  await expect(blind).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(blind).toHaveCount(1);
  await ak.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Odpojit všechny prvky (1)' }).click();
  await expect(blind).toHaveCount(0);
  await expect(off).toHaveCount(0);
  await detail.getByTestId('pd-channel-type').selectOption({ label: 'binární vstup' });
  await expect(ak).toContainText('8× vstup');
  await detail.getByTestId('pd-channel-type').selectOption({ label: 'spínací' });
  await expect(detail.getByTestId('pd-kind')).toHaveValue('knxActuator');
  await expect(ak).toContainText('8× spínací');
  await detail.getByTestId('pd-kind').selectOption({ label: 'KNX binární vstup' });
  await expect(detail.getByTestId('pd-channel-type')).toHaveValue('binaryInput');
  await expect(detail.getByTestId('pd-kind')).toHaveValue('knxBinaryInput');
});

test('3F kabel s 5 žilami: svorka L1/N/PE doplněná svorkou pro L2 a L3', async ({ page }) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAS400-16');
  await clickMm(page, 1200, 300);
  await selectMode(page);
  await clickMm(page, 3200, 50);
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-open-view').click();
  await page.getByTestId('panel-layout').click();
  await page.locator('[data-testid="panel-front-device"][data-label="FA01"]').click();
  await page.getByTestId('pd-phase-count').selectOption('3');
  await openView(page, 'plan');
  await clickMm(page, 1200, 130);
  await openConnect(page);
  await page.getByTestId('connect-device').selectOption({ label: 'FA01 · Jistič' });
  await page.getByTestId('connect-save').click();
  await openView(page, 'panel');
  const group = page.locator('[data-testid="panel-terminal-group"][data-label="FA01"]');
  await expect(group).toHaveAttribute('data-conductors', 'L1,L2,L3,N,PE');
  const cores = (id: string) =>
    group
      .getByTestId(id)
      .locator('rect.pf-term')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-core')));
  expect(await cores('panel-lnpe')).toEqual(['L1', 'N', 'PE']);
  expect(await cores('panel-ll')).toEqual(['L2', 'L3']);
  for (const ph of ['l1', 'l2', 'l3'])
    await expect(group.locator(`path.pf-out-wire.${ph}`)).toHaveCount(1);
  if (process.env['LL_SHOT'])
    await page.getByTestId('panel-front').screenshot({ path: process.env['LL_SHOT'] });
});

test('čelní pohled: přiblížení kolečkem a tlačítky, posun tažením, přesun přístroje', async ({
  page,
}) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await selectMode(page);
  await clickMm(page, 3200, 50);
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-open-view').click();
  await page.getByTestId('panel-layout').click();
  const front = page.getByTestId('panel-front');
  const fa = page.locator('[data-testid="panel-front-device"][data-label="FA01"]');
  const width = async () => (await front.boundingBox())!.width;
  const before = await width();

  // kolečko přibližuje u kurzoru: přístroj pod ním zůstane na místě
  const at = (await fa.boundingBox())!;
  const c = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
  await page.mouse.move(c.x, c.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -200);
  await expect.poll(width).toBeGreaterThan(before * 2);
  const box = (await page.getByTestId('panel-zoom-box').boundingBox())!;
  const big = (await fa.boundingBox())!;
  expect(big.x).toBeLessThan(Math.max(c.x, box.x + 1));
  expect(big.x + big.width).toBeGreaterThan(c.x);

  // posun tažením za volné místo nepřesune vybraný přístroj
  await fa.click();
  const index = await fa.getAttribute('data-index');
  const y = box.y + box.height - 40;
  await page.mouse.move(box.x + box.width - 60, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 260, y, { steps: 5 });
  await page.mouse.up();
  expect(await page.getByTestId('panel-zoom-box').evaluate((el) => el.scrollLeft)).toBeGreaterThan(
    50,
  );
  await expect(fa).toHaveAttribute('data-index', index!);

  // zpět na šířku, tlačítka; přesun přístroje tažením funguje i v přiblížení
  await page.getByTestId('panel-zoom-fit').click();
  await expect.poll(width).toBeCloseTo(before, 0);
  await page.getByTestId('panel-zoom-in').click();
  await expect(page.getByTestId('panel-zoom-value')).toContainText('125 %');
  const d = (await fa.boundingBox())!;
  const slot = (await page
    .locator('[data-testid="panel-slot"][data-row="0"][data-index="5"]')
    .boundingBox())!;
  await page.mouse.move(d.x + 10, d.y + 20);
  await page.mouse.down();
  await page.mouse.move(slot.x + 10, d.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect(fa).toHaveAttribute('data-index', '5');
});

test('přístroj přetažený z horní lišty na DIN lištu', async ({ page }) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await selectMode(page);
  await openView(page, 'panel');
  const slot = (index: number) =>
    page.locator(`[data-testid="panel-slot"][data-row="0"][data-index="${index}"]`);
  const dev = (label: string) =>
    page.locator(`[data-testid="panel-front-device"][data-label="${label}"]`);

  // skutečné tažení myší; chránič má 4 moduly, střed pod kurzorem
  const from = (await page.getByTestId('panel-palette-rcd').boundingBox())!;
  const to = (await slot(5).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + 60, { steps: 4 });
  await page.mouse.move(to.x + 2, to.y + 60, { steps: 4 });
  const ghost = page.getByTestId('panel-drop-ghost');
  await expect(ghost).toHaveAttribute('data-free', 'true');
  if (process.env['GHOST_SHOT']) await page.screenshot({ path: process.env['GHOST_SHOT'] });
  await page.mouse.up();
  await expect(ghost).toHaveCount(0);
  await expect(dev('FI01')).toHaveAttribute('data-index', '3');
  await expect(page.getByTestId('panel-view-device')).toContainText('FI01');

  // na obsazeném místě soused uhne; zpět vrátí obojí jedním krokem
  await page.getByTestId('panel-palette-breaker').dragTo(slot(3), { force: true });
  await expect(dev('FA01')).toHaveAttribute('data-index', '3');
  await expect(dev('FI01')).toHaveAttribute('data-index', '4');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('panel-front-device')).toHaveCount(1);
  await expect(dev('FI01')).toHaveAttribute('data-index', '3');
  await page.getByTestId('panel-palette-breaker').dragTo(slot(8));
  await expect(dev('FA01')).toHaveAttribute('data-index', '8');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('panel-front-device')).toHaveCount(1);

  // Delete smaže přístroj vybraný klikem, v poli vlastností maže jen text
  await dev('FI01').click();
  const name = page.getByTestId('panel-view-device').getByRole('textbox').first();
  await name.press('End');
  await name.press('Delete');
  await expect(page.getByTestId('panel-front-device')).toHaveCount(1);
  await dev('FI01').click();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('panel-front-device')).toHaveCount(0);
  await expect(page.getByTestId('panel-view-device')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(dev('FI01')).toHaveCount(1);
});

test('žaluzie na univerzálním aktoru zabere dvojici výstupů', async ({ page }) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAL-MOTOR');
  await clickMm(page, 1200, 300);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 2200, 300);
  await selectMode(page);
  await openView(page, 'panel');
  await page.getByTestId('panel-palette-knxActuator').click();
  await page.locator('[data-testid="panel-front-device"][data-label="AK1"]').click();
  await page.getByTestId('pd-channel-type').selectOption('universal');
  await page.getByTestId('pd-channels').fill('4');
  await page.getByTestId('pd-channels').press('Enter');

  await openView(page, 'plan');
  const connectTo = async (x: number, y: number) => {
    await clickMm(page, x, y);
    await openConnect(page);
    const select = page.getByTestId('connect-device');
    const options = await select.locator('option').allTextContents();
    await select.selectOption({ label: options.find((o) => o.includes('AK1'))! });
  };
  await connectTo(1200, 130);
  await page.getByTestId('connect-save').click();
  // zásuvka na A ani B nesmí, C je volné
  await connectTo(2200, 150);
  const channel = page.getByTestId('connect-channel');
  await expect(channel.locator('option').nth(0)).toBeDisabled();
  await expect(channel.locator('option').nth(1)).toBeDisabled();
  await expect(page.getByTestId('connect-pair-refusal')).toBeVisible();
  await expect(page.getByTestId('connect-save')).toBeDisabled();
  await channel.selectOption('3');
  await expect(page.getByTestId('connect-pair-refusal')).toHaveCount(0);
  await page.getByTestId('connect-save').click();

  await openView(page, 'topology');
  await expect(page.locator('.pd-occ')).toHaveText('3/4');
  await expect(page.getByText('druhý směr žaluzie z výstupu A')).toBeVisible();
});

test('přístroj tažený mezi ostatní je rozestoupí už při tažení', async ({ page }) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await selectMode(page);
  await clickMm(page, 3200, 50);
  for (let i = 0; i < 4; i++) await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-open-view').click();
  await page.getByTestId('panel-layout').click();
  const dev = (label: string) =>
    page.locator(`[data-testid="panel-front-device"][data-label="${label}"]`);
  const order = () =>
    Promise.all(['FA01', 'FA02', 'FA03', 'FA04'].map((l) => dev(l).getAttribute('data-index')));
  expect(await order()).toEqual(['0', '1', '2', '3']);
  const a = (await dev('FA04').boundingBox())!;
  const b = (await dev('FA02').boundingBox())!;
  const y = a.y + a.height * 0.8;
  await page.mouse.move(a.x + a.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, y, { steps: 6 });
  // náhled: FA02 uhnul doprava ještě před puštěním
  expect((await dev('FA02').boundingBox())!.x).toBeGreaterThan(b.x + b.width / 2);
  if (process.env['SPREAD_SHOT']) await page.screenshot({ path: process.env['SPREAD_SHOT'] });
  await page.mouse.up();
  await expect.poll(order).toEqual(['0', '2', '3', '1']);
  await page.keyboard.press('Control+z');
  await expect.poll(order).toEqual(['0', '1', '2', '3']);

  // hlavní vypínač bez zadaných pólů je připojený na všechny tři fáze přívodu
  await page.getByTestId('panel-palette-mainSwitch').click();
  await expect(
    page.locator(
      '[data-testid="panel-wire"][data-to="QM01"], [data-testid="panel-wire"][data-to="Q01"]',
    ),
  ).toHaveAttribute('data-phases', 'L1,L2,L3');
});

test('jistič s chráničem: volba, odkud je napájen', async ({ page }) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await selectMode(page);
  await openView(page, 'panel');
  await page.getByRole('button', { name: 'Chránič', exact: true }).click();
  await page.getByRole('button', { name: 'Jistič s chráničem', exact: true }).click();
  await page.locator('[data-testid="panel-front-device"][data-label="FA01"]').click();
  const fedFrom = page.getByTestId('pd-fed-from');
  const nBar = page.locator('[data-testid="panel-bridge"][data-label="N FI01"]');
  await expect(fedFrom.locator('option:checked')).toHaveText('přívod / hlavní vypínač');
  await expect(nBar).toHaveAttribute('data-count', '1');
  await fedFrom.selectOption({ label: 'FI01 · Chránič' });
  await expect(fedFrom.locator('option:checked')).toHaveText('FI01 · Chránič');
  // N jističe s chráničem vede z N přípojnice chrániče
  await expect(nBar).toHaveAttribute('data-count', '2');
  await fedFrom.selectOption({ label: 'přívod / hlavní vypínač' });
  await expect(nBar).toHaveAttribute('data-count', '1');
});
