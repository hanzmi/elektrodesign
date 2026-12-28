import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { type Plugin, defineConfig } from 'vite';
import { offline } from './offline';
import { type Env, handleBugReport } from '../../worker/index';

/**
 * Změna v doménových balíčcích (packages/*) znovu načte celou stránku. Moduly s příkazy se
 * při HMR nedají vyměnit: registr příkazů odmítne druhou registraci stejného typu, aktualizace
 * selže a editor by tiše zůstal na staré verzi. Projekt se po načtení obnoví z autosave.
 */
function fullReloadOnDomainChange(): Plugin {
  return {
    name: 'ed-full-reload-on-domain-change',
    handleHotUpdate({ file, server }) {
      if (!/[\\/]packages[\\/][^\\/]+[\\/]src[\\/]/.test(file)) return;
      server.ws.send({ type: 'full-reload' });
      return [];
    },
  };
}

/** Proměnné Workeru pro lokální vývoj: `.dev.vars` v kořeni repa (KLÍČ=hodnota, mimo git). */
function devVars(): Record<string, string> {
  const file = fileURLToPath(new URL('../../.dev.vars', import.meta.url));
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

/**
 * Hlášení chyby i na dev serveru: /api/bug-report obslouží stejný kód jako Worker.
 * Token: GITHUB_TOKEN v `.dev.vars` nebo v prostředí; bez něj endpoint vrátí 503.
 */
function bugReportApi(): Plugin {
  return {
    name: 'ed-bug-report-api',
    configureServer(server) {
      server.middlewares.use('/api/bug-report', handle);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/bug-report', handle);
    },
  };
}

/** Node požadavek → Request pro kód Workeru a odpověď zpět. */
function handle(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', async () => {
    const vars = { ...devVars(), ...process.env };
    const env: Env = {
      ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
      GITHUB_REPO: vars.GITHUB_REPO ?? 'hanzmi/elektrodesign',
      ...(vars.GITHUB_TOKEN ? { GITHUB_TOKEN: vars.GITHUB_TOKEN } : {}),
    };
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
    }
    const request = new Request(`http://${req.headers.host}/api/bug-report`, {
      method: req.method ?? 'GET',
      headers,
      ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}),
    });
    const out = await handleBugReport(request, env);
    res.statusCode = out.status;
    res.setHeader('content-type', out.headers.get('content-type') ?? 'application/json');
    res.end(await out.text());
  });
}

export default defineConfig({
  // Tesseract skládá URL z adresáře a pevného názvu jazykového souboru.
  build: {
    rolldownOptions: {
      output: {
        assetFileNames: (asset) =>
          asset.names.includes('ces.traineddata.gz')
            ? 'assets/[hash]/[name][extname]'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [react(), fullReloadOnDomainChange(), bugReportApi(), offline()],
});
