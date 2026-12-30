import { expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  selectMode,
  useTool,
  openView,
  ribbonTab,
  pickProduct,
} from './helpers';

test('datový rozvaděč a kabeláž do hvězdy (v2 S2)', async ({ page }) => {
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
  await pickItem(page, 'GEN-DR');
  await clickMm(page, 400, 300);
  await pickItem(page, 'GEN-DZ-2');
  await clickMm(page, 2000, 300);
  await pickItem(page, 'GEN-KAM');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-TV');
  await clickMm(page, 4300, 300);
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 4');
  // trasa pod stropem po horní stěně
  await useTool(page, 'Trasa');
  await page.getByTestId('route-tool-height').fill('2300');
  await page.getByTestId('route-tool-height').press('Enter');
  await clickMm(page, 200, 120);
  await clickMm(page, 4800, 120);
  await page.keyboard.press('Enter');
  await selectMode(page);

  // pohled Rack: založit rack nad prvkem DR, zvolit typy kabelů
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await page.getByTestId('rack-new-height').fill('18');
  await page.locator('.rack-new').getByLabel('Šířka (mm)').fill('600');
  await page.locator('.rack-new').getByLabel('Hloubka (mm)').fill('800');
  await page.getByTestId('rack-create').click();
  await expect(page.getByTestId('rack-depth')).toHaveValue('800');
  await expect(page.getByTestId('rack-width')).toHaveValue('600');
  await expect(page.getByTestId('rack-height')).toHaveValue('18');
  await page.getByTestId('rack-height').fill('12');
  await page.getByTestId('rack-height').press('Enter');
  await expect(page.getByTestId('rack-card')).toContainText('DR1 · 12 U');
  await page.getByTestId('rack-options').click();
  await page.getByTestId('rack-data-cable').fill('U/UTP Cat6');
  await page.getByTestId('rack-data-cable').press('Enter');
  await page.getByTestId('rack-coax-cable').fill('koax 75 Ω');
  await page.getByTestId('rack-coax-cable').press('Enter');

  // návrh: patch panel, rozbočovač TV a PoE switch; 3 datové porty a 1 koax
  await page.getByTestId('net-tab-overview').click();
  await page.getByTestId('cabling-propose').click();
  await expect(page.getByTestId('cabling-changes')).toContainText('patch panel, 24 portů');
  await page.getByTestId('cabling-apply').click();
  await page.getByTestId('net-tab-rack').click();
  await expect(page.getByTestId('rack-device')).toHaveCount(3);
  await expect(page.locator('[data-testid="rack-device"][data-kind="switch"]')).toHaveCount(1);
  await page.getByTestId('net-tab-ports').click();
  await expect(page.getByTestId('rack-port-row')).toHaveCount(3);
  await page.getByTestId('map-device').selectOption({ index: 1 });
  await expect(page.getByTestId('rack-port-row')).toHaveCount(1);
  await page.getByTestId('map-device').selectOption({ index: 0 });
  await expect(page.getByTestId('rack-ports').first()).toContainText('zásuvka 2');
  await page.getByTestId('net-tab-overview').click();
  // PoE: kamera bez příkonu a switch bez rozpočtu → nelze ověřit
  await expect(page.getByTestId('rack-poe-state')).toContainText('nelze ověřit');
  // opakovaný návrh nic nemění
  await page.getByTestId('cabling-propose').click();
  await expect(page.getByTestId('cabling-nothing')).toBeVisible();

  // ruční přesun portu se zamkne
  await page.getByTestId('net-tab-ports').click();
  await page.getByTestId('rack-port-select').first().selectOption('10');
  await expect(page.getByTestId('rack-port-row').filter({ hasText: 'ručně' })).toHaveCount(1);

  await page.getByTestId('net-tab-rack').click();
  await page.locator('[data-testid="rack-device"][data-kind="switch"] text').click();
  await page.getByTestId('rack-open-ports').click();
  await page.getByLabel('Konektor portu 8', { exact: true }).selectOption('SFP');
  await expect(page.getByLabel('PoE portu 8', { exact: true })).toBeDisabled();
  await page.getByLabel('Rychlost portu 8', { exact: true }).selectOption('10000');
  await page.getByLabel('PoE portu 7', { exact: true }).uncheck();
  await expect(page.getByLabel('PoE portu 6', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Rychlost portu 8', { exact: true })).toHaveValue('10000');
  await page.getByTestId('net-tab-rack').click();
  await page.getByTestId('rack-add-kind').selectOption('switch');
  await pickProduct(page.getByTestId('rack-model'), 'USW-Pro-Max-24-PoE');
  await page.locator('[data-testid="rack-device"][data-kind="switch"] text').last().click();
  await page.getByTestId('rack-open-ports').click();
  await expect(page.getByLabel('Rychlost portu 25', { exact: true })).toHaveValue('10000');
  // tabulka kabelů: slaboproud s ID podle portu, společná trasa bez oddělení = nález
  await openView(page, 'circuits');
  await expect(page.getByTestId('cable-row')).toHaveCount(4);
  await expect(page.getByTestId('cables-table')).toContainText('DR1/P1.');
  await expect(page.getByTestId('cables-table')).toContainText('U/UTP Cat6');
});

test('dva racky: konflikt 2,5Gb AP, propojení switchů, ruční přepojení a schéma', async ({
  page,
}) => {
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
  await pickItem(page, 'GEN-DR');
  await clickMm(page, 400, 300);
  await clickMm(page, 4300, 300);
  await pickItem(page, 'U7-Pro');
  await clickMm(page, 2500, 1500);
  await selectMode(page);
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await page.getByTestId('rack-create').first().click();
  await page.getByTestId('rack-create').first().click();
  const cards = page.getByTestId('rack-card');
  await expect(cards).toHaveCount(2);
  await page.getByTestId('net-tab-links').click();
  await expect(page.getByTestId('network')).toHaveCount(0);
  await page.getByTestId('net-tab-rack').click();
  for (const i of [0, 1]) {
    const card = cards.nth(i);
    await card.getByTestId('rack-add-kind').selectOption('switch');
    await pickProduct(card.getByTestId('rack-model'), 'USW-Pro-24-PoE');
  }
  // AP s portem 2,5 Gb/s na switchi s porty 1 Gb/s
  await page.getByTestId('net-tab-overview').click();
  await page.getByTestId('cabling-propose').click();
  await page.getByTestId('cabling-apply').click();
  await page.getByTestId('net-tab-links').click();

  const nodes = page.getByTestId('network-node');
  await expect(nodes).toHaveCount(2);
  await expect(page.getByTestId('network-diagram')).toContainText('bez spojení se zbytkem sítě');
  await expect(page.getByTestId('network-diagram')).toContainText('⚠');

  await page.getByTestId('network-medium').selectOption('fiber');
  await page.getByTestId('network-add').click();
  await expect(page.getByTestId('network-link')).toHaveCount(1);
  await expect(page.getByTestId('network-link')).toContainText('10 Gb/s');
  await expect(page.getByTestId('network-state')).toHaveText('v pořádku');
  await expect(page.getByTestId('network-edge')).toHaveCount(1);
  await expect(page.getByTestId('network-diagram')).not.toContainText('bez spojení');

  // ruční přepojení na druhý SFP+ port a délka
  const port = page
    .getByTestId('network-link')
    .getByLabel(/Port přístroje/)
    .first();
  await port.selectOption({ label: '26 · SFP+' });
  await expect(port).toHaveValue('25');
  await page.getByTestId('network-length').fill('15');
  await page.getByTestId('network-length').press('Enter');
  await expect(page.getByTestId('network-length')).toHaveValue('15');

  // AP je blíž druhému racku
  await nodes.filter({ hasText: 'DR2/' }).click();
  await expect(page.getByTestId('switch-ports')).toContainText('DR1/SW1 · port 26');
  await expect(page.getByTestId('switch-ports')).toContainText(
    'Prvek umí 2,5 Gb/s, port jen 1 Gb/s',
  );
  await expect(page.getByLabel('Konektor portu 25', { exact: true })).toBeDisabled();
  await page.getByTestId('net-tab-links').click();
  if (process.env['ZZ_NET'])
    await page.getByTestId('network').screenshot({ path: process.env['ZZ_NET'] });

  await page.getByTestId('network-remove').click();
  await expect(page.getByTestId('network-edge')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('network-edge')).toHaveCount(1);
});

test('UniFi brána a záznamník s disky', async ({ page }) => {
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
  await pickItem(page, 'GEN-DR');
  await clickMm(page, 400, 300);
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await page.getByTestId('rack-create').click();
  const add = async (kind: string, model: string) => {
    await page.getByTestId('rack-add-kind').selectOption(kind);
    await pickProduct(page.getByTestId('rack-model'), model);
    await page.locator(`[data-testid="rack-device"][data-kind="${kind}"] text`).click();
  };
  await add('router', 'UDM-Pro');
  await expect(page.getByTestId('rack-device-depth')).toHaveValue('285,6');
  await add('nvr', 'UNVR');
  await page.getByTestId('rack-device-drives').fill('4');
  await page.getByTestId('rack-device-drives').press('Enter');
  await page.getByTestId('rack-device-drive-size').fill('8');
  await page.getByTestId('rack-device-drive-size').press('Enter');
  await expect(page.getByTestId('rack-device-drive-size')).toHaveValue('8');
  await page.getByTestId('net-tab-links').click();
  await page.getByTestId('network-medium').selectOption('dac');
  await page.getByTestId('network-add').click();
  await expect(page.getByTestId('network-diagram')).toContainText('NVR1');
  await expect(page.getByTestId('network-state')).toHaveText('v pořádku');

  await page.getByTestId('net-tab-rack').click();
  // kontrola racku: hloubka, teplo a UPS s dobou zálohy od výrobce
  const row = (key: string) => page.getByTestId(`rack-check-${key}`);
  await page.getByTestId('rack-depth').fill('300');
  await page.getByTestId('rack-depth').press('Enter');
  await expect(row('depth')).toHaveAttribute('data-status', 'over');
  await page.getByTestId('rack-depth').fill('600');
  await page.getByTestId('rack-depth').press('Enter');
  await expect(row('depth')).toHaveAttribute('data-status', 'ok');
  await page.getByTestId('rack-max-heat').fill('100');
  await page.getByTestId('rack-max-heat').press('Enter');
  await expect(row('heat')).toHaveAttribute('data-status', 'over');
  await add('ups', 'UPS-2U');
  await expect(row('ups')).toHaveAttribute('data-status', 'ok');
  await expect(row('ups')).toContainText('Záloha aspoň 8 min');

  // dokumentace racků a výkres slaboproudu
  await page.getByTestId('net-tab-docs').click();
  for (const [button, file] of [
    ['rack-docs-xlsx', 'Patch list.xlsx'],
    ['rack-docs-pdf', 'Dokumentace racků.pdf'],
  ] as const) {
    const download = page.waitForEvent('download');
    await page.getByTestId(button).click();
    expect((await download).suggestedFilename()).toBe(file);
  }
});

test('VLAN a adresy s konfliktem', async ({ page }) => {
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
  await pickItem(page, 'GEN-KAM');
  await clickMm(page, 400, 300);
  await pickItem(page, 'GEN-KAM');
  await clickMm(page, 3000, 300);
  await openView(page, 'rack');
  await page.getByTestId('net-tab-vlan').click();
  await page.getByTestId('vlan-add').click();
  const type = async (id: string, value: string, n = 0) => {
    await page.getByTestId(id).nth(n).fill(value);
    await page.getByTestId(id).nth(n).press('Enter');
  };
  await type('vlan-name', 'Kamery');
  await type('vlan-subnet', '192.168.10.0/24');
  await type('vlan-gateway', '192.168.11.1');
  await expect(page.getByTestId('vlan-state')).toHaveText('brána není v podsíti');
  await type('vlan-gateway', '192.168.10.1');
  await type('vlan-dhcp', '192.168.10.100 - 192.168.10.199');
  await expect(page.getByTestId('vlan-state')).toHaveText('v pořádku');
  await page.getByTestId('address-add').click();
  await page.getByTestId('address-add').click();
  await expect(page.getByTestId('address-add')).toBeDisabled();
  await type('address-ip', '192.168.10.20');
  await type('address-ip', '192.168.10.20', 1);
  await expect(page.getByTestId('address-state').first()).toHaveText('adresu má i jiný prvek');
  await type('address-ip', '192.168.10.21', 1);
  await expect(page.getByTestId('address-state')).toHaveText(['v pořádku', 'v pořádku']);
});

test('odhad pokrytí Wi-Fi podle materiálu a pásma', async ({ page }) => {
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
  await useTool(page, 'Místnost');
  await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
  await selectMode(page);
  await pickItem(page, 'U6-Pro');
  await clickMm(page, 2500, 1500);
  await openView(page, 'rack');
  await page.getByTestId('net-tab-wifi').click();
  await page.getByTestId('wifi-open').click();
  await expect(page.getByTestId('wifi-room')).toContainText('100 %');
  await expect(page.getByTestId('wifi-map')).toBeVisible();
  await page.getByTestId('wifi-band').selectOption('6');
  await expect(page.getByTestId('wifi-ap-issue')).toContainText('nevysílá');
  await expect(page.getByTestId('wifi-room')).toContainText('—');
});

test('automatický návrh tras propojí datové zásuvky do racku a spočítá délky', async ({ page }) => {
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
  await pickItem(page, 'GEN-DR');
  await clickMm(page, 400, 200);
  await pickItem(page, 'GEN-DZ-2');
  await clickMm(page, 4000, 200);
  await selectMode(page);
  const propose = async () => {
    await ribbonTab(page, 'Elektro');
    if (!(await page.getByTestId('auto-route-panel').isVisible()))
      await page.getByTestId('auto-route-open').click();
    await page.getByTestId('auto-route-propose').click();
  };
  // rozvaděč ve výkresu nestačí, rack se zakládá v Síť → Rack
  await propose();
  await expect(page.getByTestId('auto-route-warnings').locator('[data-code=noRack]')).toContainText(
    'založte ho v Elektro → Síť → Rack',
  );

  await page.getByTestId('auto-route-discard').click();
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await page.getByTestId('rack-new-height').fill('12');
  await page.getByTestId('rack-create').click();
  await page.getByTestId('rack-options').click();
  await page.getByTestId('rack-data-cable').fill('U/UTP Cat6');
  await page.getByTestId('rack-data-cable').press('Enter');
  await propose();
  await expect(page.getByTestId('auto-route-length')).toContainText(/0,0 → [1-9][\d,]* m \(\+/);
  if (process.env['SHOT'])
    await page.screenshot({ path: `${process.env['SHOT']}/datove-navrh.png` });
  await page.getByTestId('auto-route-apply').click();
  await expect(page.getByTestId('plan-stats')).toContainText(/Trasy: [1-9]/);
  if (process.env['SHOT'])
    await page.screenshot({ path: `${process.env['SHOT']}/datove-hotovo.png` });
  // Připojit k… u datové zásuvky ukáže port v racku a kabel je ve výkresu vidět
  await page.getByTestId('auto-route-open').click();
  await selectMode(page);
  await clickMm(page, 4000, 200);
  await page.getByTestId('device-connect').click();
  await expect(page.getByTestId('lv-connect-state').first()).toContainText('DR1 · P1, port 01');
  await page.getByTestId('lv-connect-port').first().selectOption({ label: 'P1.07' });
  await expect(page.getByTestId('lv-connect-state').first()).toContainText('port 07');
  if (process.env['SHOT'])
    await page.screenshot({ path: `${process.env['SHOT']}/datove-pripojit.png` });
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(page.getByTestId('lv-connect-state').first()).toContainText('port 01');
  // propojení i trasy zmizí jedním krokem zpět
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(page.getByTestId('plan-stats')).not.toContainText(/Trasy: [1-9]/);
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await expect(page.getByTestId('rack-device')).toHaveCount(0);
});
