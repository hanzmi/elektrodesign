import { readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { docUrl, documentation, problems, readControls, readTests } from './ux/inventory';

/** Inventura ovládání ve tvaru, v jakém je uložená v repozitáři. */
export async function render() {
  return format(documentation(), { ...(await resolveConfig('package.json')), parser: 'markdown' });
}
async function main() {
  const found = problems(readControls(), readTests());
  if (found.length) throw Error('Neúplná inventura ovládání:\n' + found.join('\n'));
  const text = await render();
  if (!process.argv.includes('--check')) writeFileSync(docUrl, text);
  else if (readFileSync(docUrl, 'utf8').replaceAll('\r\n', '\n') !== text)
    throw Error('docs/ux/inventura.md není aktuální. Spusťte pnpm ux:docs.');
}
if (process.argv[1]?.replaceAll('\\', '/').endsWith('tools/ux-docs.ts'))
  main().catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
