import { readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { DOC, docUrl, documentation, problems, readSources } from './mcp/coverage';
import { scenarios } from './mcp/scenarios';

/** Dokumentace nástrojů ve tvaru, v jakém je uložená v repozitáři. */
export async function render() {
  return format(await documentation(), {
    ...(await resolveConfig('package.json')),
    parser: 'markdown',
  });
}
async function main() {
  const found = problems(scenarios, readSources());
  if (found.length) throw Error('Neúplné pokrytí MCP:\n' + found.join('\n'));
  const text = await render();
  if (!process.argv.includes('--check')) writeFileSync(docUrl, text);
  else if (readFileSync(docUrl, 'utf8').replaceAll('\r\n', '\n') !== text)
    throw Error(DOC + ' není aktuální. Spusťte pnpm mcp:docs.');
}
if (process.argv[1]?.replaceAll('\\', '/').endsWith('tools/mcp-docs.ts'))
  main().catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
