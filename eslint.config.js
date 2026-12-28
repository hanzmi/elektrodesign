// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const ALL = [
  'core',
  'geometry',
  'electrical',
  'lowvoltage',
  'services',
  'rules',
  'catalog',
  'import',
  'io',
];

/**
 * Hranice balíčků: každý balíček smí importovat jen uvedené sourozence.
 * Doménové balíčky nesmí importovat UI knihovny ani aplikaci.
 * @type {Record<string, string[]>}
 */
const allowed = {
  core: [],
  geometry: ['core'],
  rules: ['core'],
  catalog: ['core'],
  lowvoltage: ['core', 'geometry', 'catalog'],
  services: ['core', 'geometry'],
  electrical: ['core', 'geometry', 'rules', 'catalog', 'lowvoltage', 'services'],
  import: ['core', 'geometry', 'electrical'],
  io: ['core', 'geometry'],
};

const uiLibs = ['react', 'react-dom', 'react-*', 'zustand', 'konva', 'three', '@react-three/*'];

const boundaryConfigs = Object.entries(allowed).map(([pkg, deps]) => ({
  files: [`packages/${pkg}/**/*.ts`],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ALL.filter((p) => p !== pkg && !deps.includes(p)).map((p) => `@ed/${p}`),
            message: `Balíček @ed/${pkg} nesmí importovat tento balíček (hranice v eslint.config.js).`,
          },
          {
            group: ['@ed/web', '**/apps/**'],
            message: 'Doménové balíčky nesmí importovat aplikaci.',
          },
          { group: uiLibs, message: 'Doménové balíčky nesmí záviset na UI knihovnách.' },
        ],
      },
    ],
  },
}));

export default tseslint.config(
  {
    ignores: [
      '.wrangler/**',
      '**/node_modules/**',
      '**/dist/**',
      'coverage/**',
      'prototypes/**',
      'fixtures/dum-01/**',
      'apps/web/playwright-report/**',
      'apps/web/test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  ...boundaryConfigs,
);
