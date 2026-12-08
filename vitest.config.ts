import { defineConfig } from 'vitest/config';

const threshold80 = { lines: 80, functions: 80, branches: 80, statements: 80 };

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'fixtures/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts'],
      reporter: ['text-summary', 'html'],
      thresholds: {
        'packages/core/src/**': threshold80,
        'packages/geometry/src/**': threshold80,
        'packages/electrical/src/**': threshold80,
        'packages/rules/src/**': threshold80,
      },
    },
  },
});
