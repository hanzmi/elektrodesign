import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { KnxprodError, readKnxprod } from './knxprod';

const root = fileURLToPath(new URL('../../../fixtures/knxproj/product', import.meta.url));

function productFile(extra: Record<string, Uint8Array> = {}): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const walk = (d: string, prefix: string) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
      else files[`${prefix}${name}`] = readFileSync(full);
    }
  };
  walk(root, '');
  return zipSync({ ...files, ...extra });
}

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    return e instanceof KnxprodError ? e.code : e;
  }
  return null;
};

describe('readKnxprod', () => {
  it('výrobky s výrobcem, objednacím číslem a odběrem; chybějící odběr zůstane neznámý', () => {
    const { products } = readKnxprod(productFile());
    expect(products).toMatchObject([
      { name: 'Modulový aktor', orderNumber: 'MOD-1', busCurrentMa: null },
      {
        name: 'Stmívací aktor 2×',
        manufacturer: 'Zkušební výrobce',
        orderNumber: 'AKT-2',
        busCurrentMa: 12,
        programIds: ['M-00FA_A-0001-10-0000'],
      },
    ]);
  });

  it('objekty programu: odkaz přepisuje typ a velikost, prázdná hodnota ne', () => {
    const program = readKnxprod(productFile()).program('M-00FA_A-0001-10-0000');
    expect(program).toMatchObject({ name: 'Stmívání 2×', number: 1, version: 16, mask: 'MV-07B0' });
    expect(program.objects.map((o) => [o.number, o.functionText, o.bits, o.dpts])).toEqual([
      [0, 'Spínání', 1, ['1.001']],
      [1, 'Stmívání', 4, ['3']],
      [2, 'Hodnota', 8, []],
      [3, 'Stav', 1, ['1.001']],
      [3, 'Stav hodnoty', 8, ['5.001', '5.004']],
      [4, 'Spínání', 1, ['1.001']],
    ]);
    expect(program.objects[3]!.flags).toEqual({
      communication: true,
      read: true,
      write: false,
      transmit: true,
    });
  });

  it('objekt v modulu je označený', () => {
    const program = readKnxprod(productFile()).program('M-00FA_A-0002-10-0000');
    expect(program.objects).toMatchObject([{ number: 0, module: 'M-00FA_A-0002-10-0000_MD-1' }]);
  });

  it('chybný soubor ohlásí důvod', () => {
    expect(codeOf(() => readKnxprod(strToU8('x')))).toBe('not-zip');
    expect(codeOf(() => readKnxprod(zipSync({ 'a.txt': strToU8('x') })))).toBe('not-knxprod');
    expect(codeOf(() => readKnxprod(productFile({ 'M-00FA/Hardware.xml': strToU8('<A>') })))).toBe(
      'invalid-xml',
    );
    expect(codeOf(() => readKnxprod(productFile()).program('M-00FA_A-0003-10-0000'))).toBe(
      'missing-program',
    );
  });
});
