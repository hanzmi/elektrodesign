import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { KnxprojError, etsGroupAddress, parseXml, readKnxproj } from './knxproj';

const dir = (name: string) =>
  fileURLToPath(new URL(`../../../fixtures/knxproj/${name}`, import.meta.url));

/** Zabalí složku fixture do ZIP jako export ETS. */
function zipDir(root: string, extra: Record<string, Uint8Array> = {}): Uint8Array {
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

describe('parseXml', () => {
  it('čte elementy, atributy, entity a přeskočí komentáře a deklaraci', () => {
    const root = parseXml(
      `<?xml version="1.0"?><!-- x --><A b="1 &amp; 2" c='&#x10D;&#269;'><B/><C d="&lt;&quot;&gt;"></C></A>`,
    );
    expect(root.name).toBe('A');
    expect(root.attrs).toEqual({ b: '1 & 2', c: 'čč' });
    expect(root.children.map((c) => c.name)).toEqual(['B', 'C']);
    expect(root.children[1]!.attrs['d']).toBe('<">');
  });

  it('odmítne neuzavřený element', () => {
    expect(() => parseXml('<A><B></A>')).toThrow();
  });
});

describe('etsGroupAddress', () => {
  it('převede číslo ETS na tříúrovňovou adresu', () => {
    expect(etsGroupAddress('2305')).toBe('1/1/1');
    expect(etsGroupAddress('6401')).toBe('3/1/1');
    expect(etsGroupAddress('65535')).toBe('31/7/255');
    expect(etsGroupAddress('1/2/3')).toBe('1/2/3');
    expect(etsGroupAddress('70000')).toBeNull();
    expect(etsGroupAddress('x')).toBeNull();
  });
});

describe('readKnxproj', () => {
  it('ETS6: název, linie, zařízení se segmenty a skupinové adresy', () => {
    const p = readKnxproj(zipDir(dir('ets6')));
    expect(p.schema).toBe(21);
    expect(p.name).toBe('Rodinný dům & garáž');
    expect(p.lines).toEqual([
      { area: 1, line: 1, name: 'Přízemí' },
      { area: 1, line: 2, name: 'Garáž' },
    ]);
    expect(p.devices).toEqual([
      {
        address: '1.1.1',
        name: 'Spínací aktor 8násobný',
        description: '',
        room: null,
        groupAddresses: ['1/1/1', '1/1/2', '1/1/6'],
      },
      {
        address: '1.1.2',
        name: 'Tlačítko obývák',
        description: 'u dveří',
        room: 'Obývák',
        groupAddresses: ['1/1/1'],
      },
      { address: '1.1.7', name: 'Čidlo koupelna', description: '', room: null, groupAddresses: [] },
    ]);
    expect(p.groupAddresses).toEqual([
      { address: '1/1/1', name: 'Obývák – strop', dpt: '1.001' },
      { address: '1/1/2', name: 'Kuchyň linka', dpt: '1.001' },
      { address: '1/1/6', name: 'Zahrada', dpt: null },
      { address: '3/1/1', name: 'Ložnice žaluzie "okno"', dpt: '1.008' },
    ]);
    expect(p.warnings).toEqual([{ code: 'deviceWithoutAddress', name: 'Nenaprogramovaný' }]);
  });

  it('ETS5: zařízení přímo v linii, vazby přes Connectors a hlavní datový typ', () => {
    const p = readKnxproj(zipDir(dir('ets5')));
    expect(p.schema).toBe(20);
    expect(p.name).toBe('Chata');
    expect(p.devices).toEqual([
      {
        address: '0.1.10',
        name: 'Aktor žaluzií',
        description: '',
        room: null,
        groupAddresses: ['0/0/1', '31/7/255'],
      },
    ]);
    expect(p.groupAddresses).toEqual([
      { address: '0/0/1', name: 'Žaluzie nahoru/dolů', dpt: '1' },
      { address: '31/7/255', name: 'Poslední', dpt: null },
    ]);
  });

  it('chráněný projekt ohlásí heslo', () => {
    const inner = zipSync({ '0.xml': strToU8('<KNX/>') });
    const bytes = zipSync({
      'knx_master.xml': readFileSync(join(dir('ets6'), 'knx_master.xml')),
      'P-0C33.signature': new Uint8Array(),
      'P-0C33.zip': inner,
    });
    expect(() => readKnxproj(bytes)).toThrow(expect.objectContaining({ code: 'protected' }));
  });

  it('ETS4 a jiné soubory odmítne s kódem chyby', () => {
    const ets4 = zipSync({
      'knx_master.xml': strToU8('<KNX xmlns="http://knx.org/xml/project/11"/>'),
      'P-0D44.signature': new Uint8Array(),
      'P-0D44/Project.xml': strToU8('<KNX/>'),
    });
    const code = (bytes: Uint8Array) => {
      try {
        readKnxproj(bytes);
      } catch (e) {
        expect(e).toBeInstanceOf(KnxprojError);
        return (e as KnxprojError).code;
      }
      return null;
    };
    expect(code(ets4)).toBe('unsupported-version');
    expect(code(strToU8('nejsem zip'))).toBe('not-zip');
    expect(code(zipSync({ 'a.txt': strToU8('a') }))).toBe('not-knxproj');
  });
});
