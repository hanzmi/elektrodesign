import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

/** Negativní testy hranic balíčků z eslint.config.js (SPEC: jádro nesmí importovat profese). */
const eslint = new ESLint();

async function restrictedImports(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === 'no-restricted-imports')
    .map((m) => m.message);
}

// první lintování načítá typovou konfiguraci – pod zátěží celé sady trvá přes výchozích 5 s
describe('hranice balíčků', { timeout: 30_000 }, () => {
  it.each([
    ['packages/core/src/x.ts', "import { electricalModule } from '@ed/electrical';"],
    ['packages/core/src/x.ts', "import { parseProfile } from '@ed/rules';"],
    ['packages/rules/src/x.ts', "import { electricalModule } from '@ed/electrical';"],
    ['packages/io/src/x.ts', "import { useState } from 'react';"],
    ['packages/geometry/src/x.ts', "import { create } from 'zustand';"],
    ['packages/electrical/src/x.ts', "import { App } from '@ed/web';"],
    ['packages/electrical/src/x.ts', "import { parsePanelPage } from '@ed/import';"],
  ])('%s: zakázaný import „%s“', async (file, code) => {
    expect(await restrictedImports(file, `${code}\nexport {};\n`)).not.toEqual([]);
  });

  it.each([
    ['packages/electrical/src/x.ts', "import { History } from '@ed/core';"],
    ['packages/io/src/x.ts', "import { createProject } from '@ed/core';"],
    ['packages/import/src/x.ts', "import { importPanel } from '@ed/electrical';"],
  ])('%s: povolený import „%s“', async (file, code) => {
    expect(await restrictedImports(file, `${code}\nexport {};\n`)).toEqual([]);
  });
});
