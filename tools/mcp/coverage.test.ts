import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from '../mcp-docs';
import { docUrl, offered, problems, readSources } from './coverage';
import { type Scenario, scenarios } from './scenarios';

const src = readSources();
const withGui = (file: string, code: string) => ({
  ...src,
  gui: { ...src.gui, [file]: (src.gui[file] ?? '') + code },
});
const without = (name: string, change: (s: Scenario) => Scenario) =>
  scenarios.map((s) => (s.name === name ? change(s) : s));

describe('pokrytí aplikace přes MCP', () => {
  it('každý scénář, příkaz, výstup a nástroj je zařazený', () => {
    // pojistka proti tiše prázdnému čtení zdrojů
    expect(src.commands.length).toBeGreaterThanOrEqual(128);
    expect(new Set(src.commands).size).toBe(offered().commands.length);
    expect(Object.keys(src.gui).length).toBeGreaterThan(80);
    expect(problems(scenarios, src)).toEqual([]);
  });

  it('dokumentace nástrojů odpovídá definicím (pnpm mcp:docs)', async () => {
    expect(readFileSync(docUrl, 'utf8').replaceAll('\r\n', '\n')).toBe(await render());
  });

  it.each([
    ['obrazovku', withGui('editor/Nova.tsx', ''), 'Soubor editor/Nova.tsx nemá scénář.'],
    ['modul exportu', withGui('export/ifc.ts', ''), 'Soubor export/ifc.ts nemá scénář.'],
    [
      'stažení souboru',
      withGui('editor/CableExport.tsx', 'downloadBytes(x)'),
      'editor/CableExport.tsx: výstupů v kódu 2, v mapě 1.',
    ],
    [
      'stažení vlastním odkazem',
      withGui('editor/Panels.tsx', "a.download = 'x.csv'"),
      'editor/Panels.tsx: výstupů v kódu 1, v mapě 0.',
    ],
    [
      'odkaz ke stažení',
      withGui('editor/Panels.tsx', '<a href="/x" download>x</a><a download={x} href="/x" />'),
      'editor/Panels.tsx: výstupů v kódu 2, v mapě 0.',
    ],
    [
      'výběr souboru',
      withGui('editor/Panels.tsx', '<input type="file" />'),
      'editor/Panels.tsx: výběrů souboru v kódu 1, v mapě 0.',
    ],
    [
      'tlačítko',
      withGui('Ribbon.tsx', "<Big icon={<X />} label={t('action.novy')} />"),
      'Tlačítko action.novy nemá scénář.',
    ],
    [
      'automatický návrh',
      withGui('editor/Editor.tsx', 'proposeHeating(p)'),
      'Automatický návrh proposeHeating nemá scénář.',
    ],
    [
      'příkaz bez schématu',
      { ...src, commands: [...src.commands, 'heating.add'] },
      'Příkaz heating.add nemá schéma pro MCP.',
    ],
  ])('zachytí nezařazené: %s', (_what, changed, message) => {
    expect(problems(scenarios, changed)).toEqual([message]);
  });

  it('zachytí nový nástroj a příkaz bez scénáře', () => {
    const offer = offered();
    const more = {
      ...offer,
      tools: [...offer.tools, { ...offer.tools[0]!, name: 'list_heating' }],
      commands: [...offer.commands, { ...offer.commands[0]!, type: 'heating.add' }],
    };
    expect(problems(scenarios, src, more)).toEqual([
      'Nástroj list_heating nemá scénář.',
      'Příkaz heating.add patří 0 scénářům místo jednomu.',
    ]);
  });

  it('nepřijme výjimku bez důvodu, chybějící čtení ani neplatné odkazy', () => {
    const check = (name: string, change: (s: Scenario) => Scenario) =>
      problems(without(name, change), src);
    expect(check('Moje stavby', (s) => ({ ...s, except: ' ' }))).toEqual([
      'Moje stavby: chybí nástroj nebo důvod výjimky.',
    ]);
    expect(
      check('Kabelové trasy', (s) => ({ ...s, automation: { proposeRoutes: { gap: '' } } })),
    ).toEqual(['Kabelové trasy: výjimka bez důvodu.']);
    expect(check('Místnosti', (s) => ({ ...s, tools: ['preview_edit'] }))).toEqual([
      'Místnosti: chybí čtení.',
    ]);
    expect(check('Místnosti', (s) => ({ ...s, files: ['editor/Stare.tsx', ...s.files] }))).toEqual([
      'Soubor editor/Stare.tsx v mapě neexistuje.',
    ]);
    expect(check('Místnosti', (s) => ({ ...s, commands: ['room.', 'rooms.'] }))).toEqual([
      'Místnosti: příkaz rooms. neexistuje.',
    ]);
  });
});
