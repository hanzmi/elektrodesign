import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { toolsFor } from '../../apps/web/src/mcpTools';
import { editorCommands } from '../../packages/core/src/index';
import '../../packages/geometry/src/index';
import '../../packages/electrical/src/index';
import '../../packages/lowvoltage/src/index';
import '../../packages/services/src/index';
import { type Scenario, type Way, reserved, scenarios, support } from './scenarios';
import { projectServer } from './server';

const root = new URL('../../', import.meta.url);
export const DOC = 'docs/mcp-nastroje.md';

/** Nabídka nástrojů a příkazů, kterou dostane klient. */
export const offered = () => ({
  tools: toolsFor('gui'),
  readOnly: new Set(
    toolsFor('gui')
      .filter((t) => t.annotations.readOnlyHint)
      .map((t) => t.name),
  ),
  proposing: new Set(toolsFor('propose').map((t) => t.name)),
  commands: editorCommands('', false),
});

export interface Sources {
  /** Soubory GUI podle cesty v apps/web/src, bez testů a bez vlastního kódu MCP. */
  gui: Record<string, string>;
  /** Typy příkazů definované v balíčcích. */
  commands: string[];
}
function tree(dir: string): Record<string, string> {
  const base = new URL(dir, root);
  return Object.fromEntries(
    readdirSync(base, { recursive: true, encoding: 'utf8' })
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$|(^|\/)node_modules\//.test(f))
      .map((f) => [f, readFileSync(new URL(f, base), 'utf8')]),
  );
}
export function readSources(): Sources {
  const gui = tree('apps/web/src/');
  for (const f of Object.keys(gui)) if (/^mcp\w*\.ts$/.test(f)) delete gui[f];
  const commands = readdirSync(new URL('packages/', root)).flatMap((pkg) =>
    Object.values(tree(`packages/${pkg}/src/`)).flatMap((code) =>
      [...code.matchAll(/=\s*defineCommand\b[^]*?\(\s*'([^']+)'/g)].map((m) => m[1]!),
    ),
  );
  return { gui, commands };
}

const count = (code: string, pattern: RegExp) => [...code.matchAll(pattern)].length;
const owns = (s: Scenario, command: string) =>
  !!s.commands?.some((c) => (c.endsWith('.') ? command.startsWith(c) : command === c));
const ways = (s: Scenario): Way[] => [
  ...Object.values(s.automation ?? {}),
  ...[s.outputs, s.inputs].flatMap((io) =>
    Object.values(io ?? {}).flatMap((l) => l.map((v) => v.way)),
  ),
];

/** Stažení přes downloadBytes, tisk, vlastní odkaz (`a.download = …`) a atribut download v JSX. */
const OUTPUTS =
  /(?<!function )\b(?:downloadBytes|window\.print)\(|\.download\s*=(?!=)|\sdownload(?=\s*(?:=["{]|\/?>|\s[\w-]+=))/g;
/** Samotná funkce downloadBytes, počítají se až její volání. */
const DOWNLOAD_HELPER = 'file.ts';

/** Rozdíly mezi mapou a skutečností. Prázdný seznam znamená úplné pokrytí. */
export function problems(map: Scenario[], src: Sources, offer = offered()): string[] {
  const out: string[] = [];
  const names = new Set(offer.tools.map((t) => t.name));
  const guiFiles = Object.keys(src.gui);

  // obrazovky
  const mapped = new Set(map.flatMap((s) => s.files));
  for (const f of guiFiles)
    if ((f.endsWith('.tsx') || /^(export|import)\//.test(f)) && !mapped.has(f) && !support[f])
      out.push(`Soubor ${f} nemá scénář.`);
  for (const f of [...mapped, ...Object.keys(support)])
    if (!(f in src.gui)) out.push(`Soubor ${f} v mapě neexistuje.`);

  // nástroje
  const used = new Set<string>(map.flatMap((s) => s.tools));
  for (const n of names) if (!used.has(n)) out.push(`Nástroj ${n} nemá scénář.`);
  for (const s of map) {
    for (const n of [...s.tools, ...ways(s).flatMap((w) => ('mcp' in w ? w.mcp : []))])
      if (!names.has(n)) out.push(`${s.name}: nástroj ${n} neexistuje.`);
    if (!s.tools.length && !s.commands?.length && !s.except?.trim())
      out.push(`${s.name}: chybí nástroj nebo důvod výjimky.`);
    if (s.tools.length && !s.tools.some((n) => offer.readOnly.has(n)))
      out.push(`${s.name}: chybí čtení.`);
    for (const w of ways(s))
      if ('mcp' in w ? !w.mcp.length : !('except' in w ? w.except : w.gap).trim())
        out.push(`${s.name}: výjimka bez důvodu.`);
  }

  // příkazy
  const offeredCommands = new Set(offer.commands.map((c) => c.type));
  for (const c of src.commands)
    if (!offeredCommands.has(c)) out.push(`Příkaz ${c} nemá schéma pro MCP.`);
  for (const c of offeredCommands) {
    const owners = map.filter((s) => owns(s, c));
    if (owners.length !== 1) out.push(`Příkaz ${c} patří ${owners.length} scénářům místo jednomu.`);
  }
  for (const s of map)
    for (const c of s.commands ?? [])
      if (![...offeredCommands].some((type) => owns({ ...s, commands: [c] }, type)))
        out.push(`${s.name}: příkaz ${c} neexistuje.`);

  // ribbon a automatické návrhy
  const compare = (what: string, found: Iterable<string>, listed: string[]) => {
    const real = new Set(found);
    for (const v of real) if (!listed.includes(v)) out.push(`${what} ${v} nemá scénář.`);
    for (const v of listed) if (!real.has(v)) out.push(`${what} ${v} v GUI není.`);
  };
  const buttons = [
    ...(src.gui['Ribbon.tsx'] ?? '').matchAll(
      /<Big\b[^]*?label=(?:"([^"]+)"|\{t\([`']([^`'$]+)[^`']*[`']\)\})/g,
    ),
  ];
  compare(
    'Tlačítko',
    buttons.map((m) => (m[1] ?? m[2])!),
    map.flatMap((s) => s.ribbon ?? []),
  );
  const calls = guiFiles.flatMap((f) =>
    [...src.gui[f]!.matchAll(/(?<!function )\b((?:propose|plan|diff)[A-Z]\w*)\(/g)].map(
      (m) => m[1]!,
    ),
  );
  compare(
    'Automatický návrh',
    calls,
    map.flatMap((s) => Object.keys(s.automation ?? {})),
  );

  // výstupy a vstupy: počet volání v souboru musí sedět s počtem položek mapy
  for (const [kind, pattern] of [
    ['outputs', OUTPUTS],
    ['inputs', /type="file"/g],
  ] as const) {
    const files = new Set([...guiFiles, ...map.flatMap((s) => Object.keys(s[kind] ?? {}))]);
    for (const f of files) {
      if (kind === 'outputs' && f === DOWNLOAD_HELPER) continue;
      const real = count(src.gui[f] ?? '', pattern);
      const listed = map.reduce((n, s) => n + (s[kind]?.[f]?.length ?? 0), 0);
      if (real !== listed)
        out.push(
          `${f}: ${kind === 'outputs' ? 'výstupů' : 'výběrů souboru'} v kódu ${real}, v mapě ${listed}.`,
        );
    }
  }
  return out;
}

type Json = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  items?: Json;
  anyOf?: Json[];
  properties?: Record<string, Json>;
  required?: string[];
  default?: unknown;
};
function typeText(s: Json): string {
  if (s.enum) return s.enum.join(' / ');
  if (s.const !== undefined) return String(s.const);
  if (s.anyOf) return s.anyOf.map(typeText).join(' / ');
  if (s.type === 'array') return `pole: ${typeText(s.items ?? {})}`;
  if (s.properties) return `{ ${Object.keys(s.properties).join(', ')} }`;
  return [s.type ?? 'hodnota'].flat().join(' / ');
}
const params = (schema: Json) =>
  Object.entries(schema.properties ?? {})
    .map(([name, s]) => {
      const required = schema.required?.includes(name) && s.default === undefined;
      return `- \`${name}\`${required ? ' (povinné)' : ''}: ${typeText(s)}`;
    })
    .join('\n');
const code = (list: readonly string[]) => list.map((v) => `\`${v}\``).join(', ');
const cell = (text: string) => text.replaceAll('|', '\\|');

async function localTools() {
  const server = await projectServer(
    fileURLToPath(new URL('fixtures/m4/reference.edc', root)),
    'kopie.edc',
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'docs', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    return (await client.listTools()).tools;
  } finally {
    await client.close();
  }
}

/** Obsah docs/mcp-nastroje.md. */
export async function documentation(map = scenarios): Promise<string> {
  const { tools, readOnly, proposing, commands } = offered();
  const link = (n: string) => (!proposing.has(n) ? 'editor' : readOnly.has(n) ? 'čtení' : 'návrhy');
  const rows = map.map((s) => {
    const own = commands.filter((c) => owns(s, c.type));
    const reads = s.tools.filter((n) => readOnly.has(n));
    const writes = s.tools.filter((n) => !readOnly.has(n));
    const outputs = Object.values(s.outputs ?? {}).flat();
    const show = (v: { what: string; way: Way }) =>
      `${v.what}: ${'mcp' in v.way ? code(v.way.mcp) : 'except' in v.way ? 'výjimka' : 'chybí'}`;
    return [
      s.name,
      code(reads) || '–',
      [code(writes), own.length ? `příkazy (${own.length})` : ''].filter(Boolean).join(', ') || '–',
      outputs.map(show).join('; ') || '–',
    ];
  });
  const listed = (pick: (w: Way) => string | undefined) =>
    map.flatMap((s) => [
      ...Object.entries(s.automation ?? {}).map(([n, w]) => [s.name, `\`${n}\``, pick(w)]),
      ...[s.outputs, s.inputs].flatMap((io) =>
        Object.values(io ?? {})
          .flat()
          .map((v) => [s.name, v.what, pick(v.way)]),
      ),
    ]);
  const reasons = (list: (string | undefined)[][]) =>
    list
      .filter(([, , why]) => why)
      .map(([name, what, why]) => `- ${name} · ${what}: ${why}`)
      .join('\n');
  const table = (head: string[], body: string[][]) =>
    [head, head.map(() => '---'), ...body].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
  const tool = (t: { name: string; description?: string | undefined; inputSchema: object }) =>
    [t.description, params(t.inputSchema as Json)].filter(Boolean).join('\n\n');

  const gaps = reasons(listed((w) => ('gap' in w ? w.gap : undefined))) || 'Nic.';

  return `# Nástroje MCP a pokrytí aplikace

Soubor generuje \`pnpm mcp:docs\` z definic nástrojů a z mapy \`tools/mcp/scenarios.ts\`. Neupravujte ho ručně. Postupy a příklady popisuje [mcp-edit.md](mcp-edit.md).

## Scénáře aplikace

${table(['Scénář', 'Čtení', 'Návrhy', 'Výstupy'], rows)}

Příkazy se navrhují přes \`preview_edit\` s entitou \`command\`. Jejich seznam je na konci.

## Co přes MCP chybí

Data jsou dostupná, chybí jen uvedený krok nebo soubor.

${gaps}

## Záměrné výjimky

Vždy zůstává uživateli:

${reserved.map((v) => `- ${v}`).join('\n')}

Podle scénáře:

${map
  .filter((s) => s.except)
  .map((s) => `- ${s.name}: ${s.except}`)
  .join('\n')}
${reasons(listed((w) => ('except' in w ? w.except : undefined)))}

## Online nástroje

Odkaz pro čtení nabízí jen čtení. Odkaz pro návrhy přidává návrhy. Odkaz pro editor přidává ovládání obrazovky a po zvláštním souhlasu deník a faktury.

${tools.map((t) => `### ${t.name}\n\nOdkaz: ${link(t.name)}.\n\n${tool(t)}`).join('\n\n')}

## Místní server

Server stažený z aplikace pracuje s kopií souboru .edc. Zapisuje jen do nového souboru.

${(await localTools()).map((t) => `### ${t.name} (místní)\n\n${tool(t)}`).join('\n\n')}

## Příkazy editoru

Schémata vrací \`list_editor_commands\`.

${map
  .map((s) => [s.name, commands.filter((c) => owns(s, c.type)).map((c) => c.type)] as const)
  .filter(([, list]) => list.length)
  .map(([name, list]) => `- ${name}: ${code([...list].sort())}`)
  .join('\n')}
`;
}
export const docUrl = new URL(DOC, root);
