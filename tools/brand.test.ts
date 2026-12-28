import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { brandFiles, brandUrl } from './brand';

const read = (name: string) =>
  readFileSync(new URL(name, brandUrl), 'utf8').replaceAll('\r\n', '\n');
const files = brandFiles(read('stavonaut.svg'));

it('varianty loga odpovídají zdroji (pnpm brand)', () => {
  for (const [name, body] of Object.entries(files)) expect(read(name), name).toBe(body);
  expect(readdirSync(brandUrl).sort()).toEqual(
    [...Object.keys(files), 'stavonaut.svg', 'OFL-Nunito.txt'].sort(),
  );
});

it('logo nepotřebuje písmo ani nic z internetu', () => {
  for (const body of [read('stavonaut.svg'), ...Object.values(files)])
    expect(body).not.toMatch(/<text|font-|<image|href|<style|@import/);
});

it('symbol má v ikoně i vedle nápisu stejný tvar', () => {
  for (const kind of ['', '-tmave-pozadi', '-jednobarevne']) {
    const symbol = /aria-label="Stavonaut">(.*)<\/svg>/.exec(files[`symbol${kind}.svg`]!)![1]!;
    expect(files[`logo${kind}.svg`]).toContain(symbol);
  }
  const colors = new Set(
    files['logo-jednobarevne.svg']!.replace(/<mask.*?<\/mask>/g, '').match(/#[0-9A-F]{3,6}\b/g),
  );
  expect([...colors]).toEqual(['#082D3B']);
});

/** Původní název smí zůstat jen tady. Důvody jsou v docs/ux/UX-B4.md. */
const OLD_NAME = [
  'apps/web/src/locales/cs.json', // oznámení v nápovědě
  'packages/io/src/ifc.ts', // jméno sady vlastností, podle kterého se IFC čte zpět
  'packages/io/src/step.ts', // hlavička datového exportu
  'worker/live.ts', // jméno serveru uložené u klientů MCP
];

it('původní název zůstal jen tam, kde na něm závisí data nebo připojení', () => {
  const root = new URL('../', import.meta.url);
  const names = (dir: string, recursive = true) =>
    readdirSync(new URL(dir + '/', root), { recursive }).map(
      (f) => `${dir}/${String(f).replaceAll('\\', '/')}`,
    );
  const found = [
    ...names('apps/web', false),
    ...names('packages', false).map((dir) => `${dir}/src`),
    'apps/web/src',
    'worker',
    'tools',
  ]
    .flatMap((x) => (/\/src$|^\w+$/.test(x) ? names(x) : [x]))
    .filter((f) => /\.(tsx?|json|html|js)$/.test(f) && !/node_modules|\.test\./.test(f))
    .filter((f) => readFileSync(new URL(f, root), 'utf8').includes('ElektroDesign'));
  expect([...new Set(found)].sort()).toEqual(OLD_NAME);
});
