import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { schemasBySuffix } from './expected';

const fixturesDir = fileURLToPath(new URL('..', import.meta.url));
const schemaDir = fileURLToPath(new URL('.', import.meta.url));

const expectedFiles = readdirSync(fixturesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.endsWith('-expected'))
  .flatMap((d) =>
    readdirSync(join(fixturesDir, d.name))
      .filter((f) => f.endsWith('.expected.json'))
      .map((f) => join(d.name, f)),
  );

describe('očekávané výstupy fixtures', () => {
  it('existují', () => {
    expect(expectedFiles.length).toBeGreaterThan(0);
  });

  it.each(expectedFiles)('%s odpovídá schématu', (file) => {
    const entry = Object.entries(schemasBySuffix).find(([suffix]) => file.endsWith(suffix));
    expect(entry, `neznámý typ souboru ${file}`).toBeDefined();
    const data = JSON.parse(readFileSync(join(fixturesDir, file), 'utf8'));
    const result = entry![1].safeParse(data);
    expect(result.success ? [] : result.error.issues).toEqual([]);
    expect(data.$schema).toBe(`../schemas/${entry![0].replace('.json', '.schema.json')}`);
  });

  // JSON Schema soubory se generují z expected.ts; `UPDATE_SCHEMAS=1 pnpm test` je přepíše.
  it.each(Object.entries(schemasBySuffix))('JSON Schema pro %s je aktuální', (suffix, schema) => {
    const path = join(schemaDir, suffix.replace('.json', '.schema.json'));
    const generated = z.toJSONSchema(schema, { io: 'input' });
    if (process.env['UPDATE_SCHEMAS']) {
      writeFileSync(path, JSON.stringify(generated, null, 2) + '\n');
    }
    // porovnáváme obsah, ne formát (soubory formátuje Prettier)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(generated);
  });
});
