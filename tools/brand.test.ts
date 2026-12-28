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
