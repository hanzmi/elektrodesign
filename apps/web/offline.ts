import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/** Části načítané až při použití, bez kterých by deník bez signálu nešel vést. */
const DIARY =
  /[\\/]src[\\/](report-pdf|import[\\/]photo|export[\\/]diary-pdf|editor[\\/]RoomBudget)\.tsx?$|[\\/]NotoSans_\w+\.ttf\?url$/;

/** Vydá `sw.js` se seznamem souborů potřebných ke spuštění a k deníku. */
export function offline(): Plugin {
  return {
    name: 'ed-offline',
    apply: 'build',
    // až po Vite, které z balíku ještě odstraní prázdné části po CSS
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = new Set<string>();
      const add = (name: string) => {
        const item = bundle[name];
        if (!item || files.has(name)) return;
        files.add(name);
        if (item.type !== 'chunk') return;
        item.imports.forEach(add);
        item.viteMetadata?.importedCss.forEach(add);
        item.viteMetadata?.importedAssets.forEach(add);
      };
      for (const item of Object.values(bundle))
        if (item.type === 'chunk' && (item.isEntry || DIARY.test(item.facadeModuleId ?? '')))
          add(item.fileName);
      const list = JSON.stringify([...files].sort().map((f) => '/' + f));
      const source = readFileSync(fileURLToPath(new URL('./sw.js', import.meta.url)), 'utf8');
      const version = createHash('sha256').update(list).update(source).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source.replace('[/* files */]', list).replace('__VERSION__', version),
      });
    },
  };
}
