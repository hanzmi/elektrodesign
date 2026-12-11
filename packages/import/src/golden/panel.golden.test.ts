import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { extractPdfPage } from '../pdf/extract';
import { type PanelImport, parsePanelPage, resolveFeeds } from '../panel/parse';
import type { Id } from '@ed/core';
import { panelImportToPayload } from '../panel/to-command';
import { readDum01File, readExpected } from './dum01';

interface Expected {
  source: { file: string; sha256: string };
  panel: Record<string, unknown>;
  rcds: { match: 'exact' | 'contains'; items: Record<string, unknown>[] };
  outputs: { match: 'exact' | 'contains'; items: Record<string, unknown>[] };
}

/** Porovná jen klíče, které expected uvádí (výsledek smí mít navíc např. polohu `at`). */
function subset(exp: unknown, act: unknown, path: string, errors: string[]): void {
  if (exp !== null && typeof exp === 'object' && !Array.isArray(exp)) {
    if (act === null || typeof act !== 'object') {
      errors.push(`${path}: čekán objekt, je ${JSON.stringify(act)}`);
      return;
    }
    for (const [k, v] of Object.entries(exp))
      subset(v, (act as Record<string, unknown>)[k], `${path}.${k}`, errors);
    return;
  }
  if (JSON.stringify(exp) !== JSON.stringify(act ?? null))
    errors.push(`${path}: čekáno ${JSON.stringify(exp)}, je ${JSON.stringify(act)}`);
}

function items(
  exp: Expected['outputs'],
  act: { designation: string; number?: string | null }[],
  what: string,
  errors: string[],
): void {
  const key = (o: { designation?: unknown; number?: unknown }) =>
    `${String(o.designation)}#${String(o.number ?? '')}`;
  if (exp.match === 'exact' && exp.items.length !== act.length)
    errors.push(`${what}: čekáno ${exp.items.length} položek, je ${act.length}`);
  for (const e of exp.items) {
    const a = act.find((x) => key(x) === key(e));
    if (!a) errors.push(`${what}: chybí ${key(e)}`);
    else subset(e, a, `${what}[${key(e)}]`, errors);
  }
}

function compare(exp: Expected, imp: PanelImport): string[] {
  const errors: string[] = [];
  subset(exp.panel, imp.panel, 'panel', errors);
  items(exp.rcds, imp.rcds, 'rcds', errors);
  items(exp.outputs, imp.outputs, 'outputs', errors);
  return errors;
}

const RG = readExpected<Expected>('RG.panel.expected.json');
const RP = readExpected<Expected>('RP.panel.expected.json');
const rgPdf = readDum01File(RG.source.file);
const rpPdf = readDum01File(RP.source.file);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe.skipIf(!rgPdf || !rpPdf)('golden M7a: import rozvaděčů RG a RP z PDF', () => {
  it('výkresy se nezměnily (sha256)', () => {
    expect(sha(rgPdf!)).toBe(RG.source.sha256);
    expect(sha(rpPdf!)).toBe(RP.source.sha256);
  });

  it('RG odpovídá RG.panel.expected.json (exact), RP odpovídá RP.panel.expected.json (contains)', async () => {
    const rg = parsePanelPage(await extractPdfPage(rgPdf!));
    const rp = parsePanelPage(await extractPdfPage(rpPdf!));
    resolveFeeds([rg, rp]);
    expect(compare(RG, rg)).toEqual([]);
    expect(compare(RP, rp)).toEqual([]);
    // duplicitní FA10 jsou dva samostatné vývody (10 a 11)
    expect(rg.outputs.filter((o) => o.designation === 'FA10').map((o) => o.number)).toEqual([
      '10',
      '11',
    ]);
    // pro příkaz importPanel zůstanou oba FA10 jako dva přístroje (duplicitu ukáže kontrola)
    const rgDevices = panelImportToPayload(rg, 'RG' as Id).devices;
    expect(rgDevices.filter((d) => d.label === 'FA10')).toHaveLength(2);
    expect(rgDevices.filter((d) => d.kind === 'rcd').length).toBe(rg.rcds.length);
  }, 30000);
});
