import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scenarios } from '../mcp/scenarios';
import { render } from '../ux-docs';
import { actions, removed } from './actions';
import { controlsIn, docUrl, problems, readControls, readTests } from './inventory';

const controls = readControls();
const tests = readTests();

describe('inventura ovládání (#131)', () => {
  it('každý ovládací prvek má akci a odkazy platí', () => {
    // pojistka proti tiše prázdnému čtení zdrojů
    expect(controls.length).toBeGreaterThan(500);
    expect(problems(controls, tests)).toEqual([]);
  });

  it('každý scénář MCP má v inventuře aspoň jednu akci', () => {
    const used = new Set(actions.map((x) => x.mcp));
    expect(scenarios.map((s) => s.name).filter((n) => !used.has(n))).toEqual([]);
  });

  it('každou akci prochází test v GUI a každá stará akce má dnešní místo', () => {
    expect(actions.filter((x) => !x.tests.length).map((x) => x.id)).toEqual([]);
    expect(removed.filter((x) => actions.some((y) => y.id === x.id) || !x.now)).toEqual([]);
  });

  it('dokument odpovídá datům (pnpm ux:docs)', async () => {
    expect(readFileSync(docUrl, 'utf8').replaceAll('\r\n', '\n')).toBe(await render());
  });

  it('zachytí prvek bez akce, zmizelé tlačítko, neplatný test i scénář', () => {
    const nova = controlsIn('editor/Nova.tsx', '<p><button onClick={go}>Nové</button></p>');
    expect(problems([...controls, ...nova], tests)).toEqual([
      'editor/Nova.tsx:1 nemá akci: <button onClick={go}>Nové</button>',
    ]);
    const without = controls.filter((c) => !c.text.includes('auto-route-open'));
    expect(problems(without, tests)).toEqual([
      'route.auto: v Ribbon.tsx chybí „autoRoute.unified“.',
    ]);
    const [first] = actions;
    const broken = [
      ...actions,
      { ...first!, id: 'x', path: 'Lišta → Nic', tests: ['neni'], mcp: 'Není' },
    ];
    expect(problems(controls, tests, broken)).toEqual([
      'x: cesta „Lišta → Nic“ nezačíná oblastí.',
      'x: test neni neexistuje.',
      'x: scénář Není neexistuje.',
    ]);
  });
});
