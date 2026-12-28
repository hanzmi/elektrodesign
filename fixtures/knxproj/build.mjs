// Sestaví soubory *.knxproj ze složek fixtures (obsah ZIP jako export ETS) pro e2e testy.
// Spuštění: node fixtures/knxproj/build.mjs
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../packages/io/package.json', import.meta.url));
const { zipSync } = require('fflate');
const here = fileURLToPath(new URL('.', import.meta.url));

for (const name of ['ets5', 'ets6', 'e2e', 'product']) {
  const files = {};
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${entry}/`);
      else files[`${prefix}${entry}`] = [readFileSync(full), { mtime: new Date(2026, 0, 1) }];
    }
  };
  walk(join(here, name), '');
  writeFileSync(
    join(here, `${name}.${name === 'product' ? 'knxprod' : 'knxproj'}`),
    zipSync(files),
  );
}
