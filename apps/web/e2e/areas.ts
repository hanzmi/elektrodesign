import { readFileSync } from 'node:fs';
import { type Page, expect } from '@playwright/test';
import { openBudget } from './helpers';
import { loadEdc, saveEdc } from '@ed/io';

const LONG = 'Obývací pokoj s kuchyňským koutem a jídelnou, přístavba nad garáží';
/** Referenční stavba s dlouhými českými názvy. */
function house() {
  const { project: p, assets } = loadEdc(
    new Uint8Array(readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url))),
  );
  const first = <T extends { id: string }>(
    map: Record<string, T>,
    own: object,
    ok: (x: T) => boolean = () => true,
  ) => {
    const x = Object.values(map).find(ok);
    return x ? { ...map, [x.id]: { ...x, ...own } } : map;
  };
  return saveEdc(
    {
      ...p,
      name: 'Rekonstrukce rodinného domu s přístavbou v Horní Dolní u Nového Města',
      rooms: first(p.rooms, { name: LONG }),
      panels: first(p.panels, { label: 'Hlavní rozvaděč v technické místnosti' }),
      racks: first(p.racks, { label: 'Datový rozvaděč pod schodištěm' }),
      devices: first(p.devices, { label: 'Zásuvka za televizí vlevo od okna' }, (d) =>
        d.catalogCode.startsWith('GEN-ZAS'),
      ),
    },
    { assets },
  );
}
export async function openHouse(page: Page, simple = false) {
  await page.addInitScript((on) => localStorage.setItem('ed.simple', on ? '1' : '0'), simple);
  await page.goto('/');
  // na telefonu stavový řádek výkresu chybí, listy podlaží jsou vždy
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles({
    name: 'dum.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(house()),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue(/^Rekonstrukce/);
}

export const SIZES = {
  telefon: { width: 390, height: 844 },
  tablet: { width: 1024, height: 768 },
  notebook: { width: 1280, height: 900 },
  monitor: { width: 1920, height: 1080 },
  /** Nízké okno, například s otevřeným panelem prohlížeče. */
  nizke: { width: 1280, height: 520 },
  /** Okno 1280 × 900 při 200% zvětšení. */
  zvetseni: { width: 640, height: 450 },
} as const;

const tap = async (page: Page, ...ids: string[]) => {
  for (const id of ids) await page.getByTestId(id).click();
};
const sub = (page: Page, name: string) =>
  page.locator('.panel-view').getByRole('tab', { name, exact: true }).click();
/** Každá oblast a její hlavní pohledy. */
export const AREAS: Record<string, (page: Page) => Promise<unknown>> = {
  'domu-soubory': (p) => tap(p, 'area-home', 'home-files'),
  'domu-import': (p) => tap(p, 'area-home', 'home-import'),
  'domu-export': (p) => tap(p, 'area-home', 'home-export'),
  'domu-nastaveni': (p) => tap(p, 'area-home', 'home-settings'),
  'vykres-pudorys': (p) => tap(p, 'area-plan', 'plan-plan'),
  'vykres-elektro': (p) => tap(p, 'area-wiring', 'plan-electro'),
  topologie: (p) => tap(p, 'area-wiring', 'view-topology'),
  obvody: (p) => tap(p, 'area-wiring', 'view-circuits'),
  kabely: (p) => tap(p, 'area-wiring', 'view-cables'),
  knx: (p) => tap(p, 'area-wiring', 'view-knx'),
  rozvadece: (p) => tap(p, 'area-wiring', 'area-panels'),
  'rozvadec-schema': (p) => sub(p, 'Schéma'),
  'rozvadec-obvody': (p) => sub(p, 'Obvody'),
  'rozvadec-bilance': (p) => sub(p, 'Bilance'),
  'rozvadec-ochrany': (p) => sub(p, 'Ochrany'),
  'rozvadec-skrin': (p) => sub(p, 'Skříň'),
  sit: (p) => tap(p, 'area-wiring', 'view-rack'),
  alarm: (p) => tap(p, 'area-wiring', 'view-alarm'),
  rozpocet: openBudget,
  realizace: (p) => tap(p, 'area-site'),
  kontroly: (p) => tap(p, 'area-plan', 'findings-toggle'),
  napoveda: (p) => tap(p, 'help-toggle'),
  zkratky: (p) => tap(p, 'help-tab-keys'),
  zobrazeni: (p) => tap(p, 'help-toggle', 'ribbon-view'),
  osvetleni: async (p) => {
    await p.getByTestId('area-wiring').click();
    await p.getByRole('button', { name: 'Osvětlení', exact: true }).click();
  },
  '3d': async (p) => {
    await p.getByRole('button', { name: '3D', exact: true }).click();
    await expect(p.locator('dialog[open] canvas').first()).toBeVisible();
  },
  hledani: (p) => p.keyboard.press('Control+k'),
  historie: (p) => tap(p, 'history-open'),
};
/** Jednoduchý režim ukazuje jen Domů, Výkres a Řízení. */
export const SIMPLE_AREAS = {
  'domu-soubory': AREAS['domu-soubory']!,
  'domu-nastaveni': AREAS['domu-nastaveni']!,
  vykres: (p: Page) => tap(p, 'area-plan'),
  rozpocet: AREAS['rozpocet']!,
  realizace: AREAS['realizace']!,
  kontroly: AREAS['kontroly']!,
};
