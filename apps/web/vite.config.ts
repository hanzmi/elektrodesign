import react from '@vitejs/plugin-react';
import { type Plugin, defineConfig } from 'vite';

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

export default defineConfig({
  plugins: [react(), fullReloadOnDomainChange()],
});
