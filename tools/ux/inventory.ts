import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { scenarios } from '../mcp/scenarios';
import { type Action, type Duplicate, VERSION, actions, duplicates, removed } from './actions';

const root = new URL('../../', import.meta.url);
export const docUrl = new URL('docs/ux/inventura.md', root);

/** Obslužné vlastnosti, podle kterých se pozná ovládací prvek. */
const HANDLER =
  /^on(Click|Change|Commit|DoubleClick|ContextMenu|CheckedValueChange|TabSelect|Submit|Toggle|Input|Blur|Select)$/;
/** Kde smí dnešní cesta začínat: oblast hlavní navigace, horní lišta, nebo místo mimo navigaci. */
const START =
  /^(Domů|Stavba|Elektro|Voda a odpady|Vytápění|Větrání|Rozpočet|Řízení|Horní lišta|První Tab|Hlášení po startu|Pravé tlačítko|Upozornění vpravo dole|Každé pole)( |,|$)/;
const NATIVE = new Set(['button', 'a', 'summary', 'select']);

export interface Control {
  file: string;
  line: number;
  text: string;
}

/** Ovládací prvky v kódu JSX: prvek s obsluhou události nebo nativní tlačítko, odkaz a výběr. */
export function controlsIn(file: string, code: string): Control[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Control[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const handled = node.attributes.properties.some(
        (p) => ts.isJsxAttribute(p) && HANDLER.test(p.name.getText()),
      );
      if (handled || NATIVE.has(node.tagName.getText()))
        found.push({
          file,
          line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          text: (ts.isJsxOpeningElement(node) ? node.parent : node).getText(),
        });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

export function readControls(): Control[] {
  const base = new URL('apps/web/src/', root);
  return (
    readdirSync(base, { recursive: true, encoding: 'utf8' })
      .map((f) => f.replaceAll('\\', '/'))
      // ui/ jsou obecné prvky bez vlastní akce; akci má až jejich použití v modulu
      .filter((f) => f.endsWith('.tsx') && !f.startsWith('ui/'))
      .sort()
      .flatMap((f) => controlsIn(f, readFileSync(new URL(f, base), 'utf8')))
  );
}
export const readTests = () =>
  readdirSync(new URL('apps/web/e2e/', root))
    .filter((f) => f.endsWith('.spec.ts'))
    .map((f) => f.slice(0, -'.spec.ts'.length));

/** Rozdíly mezi inventurou a aplikací. Prázdný seznam znamená, že má každý prvek svou akci. */
export function problems(
  controls: Control[],
  tests: string[],
  map: Action[] = actions,
  twins: Duplicate[] = duplicates,
): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const x of map) {
    if (ids.has(x.id)) out.push(`${x.id}: identifikátor se opakuje.`);
    ids.add(x.id);
    if (!START.test(x.path)) out.push(`${x.id}: cesta „${x.path}“ nezačíná oblastí.`);
    for (const t of x.tests) if (!tests.includes(t)) out.push(`${x.id}: test ${t} neexistuje.`);
    if (!scenarios.some((s) => s.name === x.mcp)) out.push(`${x.id}: scénář ${x.mcp} neexistuje.`);
    for (const [file, marks] of Object.entries(x.controls)) {
      const own = controls.filter((c) => c.file === file);
      if (!own.length) out.push(`${x.id}: v ${file} není ovládací prvek.`);
      for (const mark of marks)
        if (mark !== '*' && !own.some((c) => c.text.includes(mark)))
          out.push(`${x.id}: v ${file} chybí „${mark}“.`);
    }
  }
  for (const c of controls)
    if (!map.some((x) => x.controls[c.file]?.some((mark) => mark === '*' || c.text.includes(mark))))
      out.push(`${c.file}:${c.line} nemá akci: ${c.text.replace(/\s+/g, ' ').slice(0, 90)}`);
  for (const d of twins)
    for (const id of d.ids) if (!ids.has(id)) out.push(`${d.name}: akce ${id} neexistuje.`);
  return out;
}

const cell = (text: string) => text.replaceAll('|', '\\|');
const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
const test = (name: string) => `[${name}](../../apps/web/e2e/${name}.spec.ts)`;

/** Obsah docs/ux/inventura.md. */
export function documentation(map = actions, twins = duplicates): string {
  const untested = map.filter((x) => !x.tests.length);
  const twinRows = (kind: Duplicate['kind']) =>
    table(
      ['Co', 'Dnešní vstupy', 'Hlavní místo', 'Zkratka', 'Akce'],
      twins
        .filter((d) => d.kind === kind)
        .map((d) => [
          d.name,
          d.entries.join('; '),
          d.main,
          d.keep,
          d.ids.map((i) => `\`${i}\``).join(', '),
        ]),
    );
  return `# Inventura ovládání, verze ${VERSION}

Soubor generuje \`pnpm ux:docs\` z \`tools/ux/actions.ts\`. Neupravujte ho ručně. Výchozí stav před redesignem popisuje [UX-01a.md](UX-01a.md), srovnání po něm [UX-08b.md](UX-08b.md).

Režim „oba“ znamená, že akce jde spustit v úplném i jednoduchém režimu. Původní cesta platila před redesignem #130, pomlčka patří funkci, která tehdy ještě nebyla. Odkaz na test vede na soubor, který obrazovku akce prochází. Neznamená, že ověřuje každé její pole.

## Akce

${table(
  [
    'Identifikátor',
    'Akce',
    'Dnešní cesta',
    'Původní cesta',
    'Režim',
    'Dostupnost',
    'Zkratka',
    'Test',
    'Scénář MCP',
  ],
  map.map((x) => [
    `\`${x.id}\``,
    x.name,
    x.path,
    x.before || '–',
    x.mode,
    x.when ?? 'vždy',
    x.key ?? '–',
    x.tests.map(test).join(', ') || 'chybí',
    x.mcp,
  ]),
)}

## Více vstupů do téže akce

${twinRows('akce')}

## Podobné názvy, různé operace

${twinRows('operace')}

## Zrušená tlačítka

${table(
  ['Identifikátor', 'Akce', 'Původní cesta', 'Kde je to teď'],
  removed.map((x) => [`\`${x.id}\``, x.name, x.before, x.now]),
)}

## Akce bez testu v GUI

${untested.map((x) => `- \`${x.id}\` ${x.name}`).join('\n') || 'Žádné.'}
`;
}
