import { defineConfig } from 'vitest/config';

const threshold80 = { lines: 80, functions: 80, branches: 80, statements: 80 };

/**
 * Výkonnostní testy (cíle ze SPEC) měří čas. Pod měřením pokrytí je kód instrumentovaný a běží
 * několikrát pomaleji, proto se tam limity násobí; `pnpm test` je ověřuje v plné přísnosti.
 */
const perfScale = process.argv.some((a) => a.startsWith('--coverage')) ? '5' : '1';

export default defineConfig({
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'fixtures/**/*.test.ts',
      'tools/**/*.test.ts',
      'worker/**/*.test.ts',
      'apps/web/src/mcpEdit.test.ts',
      'apps/web/src/roomLighting.test.ts',
      'apps/web/src/editor/toolbarPlacement.test.ts',
    ],
    environment: 'node',
    env: { ED_PERF_SCALE: perfScale },
    testTimeout: 5000 * Number(perfScale),
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts'],
      reporter: ['text-summary', 'html'],
      thresholds: {
        'packages/core/src/**': threshold80,
        'packages/geometry/src/**': threshold80,
        'packages/electrical/src/**': threshold80,
        'packages/lowvoltage/src/**': threshold80,
        'packages/rules/src/**': threshold80,
      },
    },
  },
});
