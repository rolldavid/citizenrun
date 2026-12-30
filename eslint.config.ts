import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import expo from 'eslint-config-expo/flat.js';
import tseslint from 'typescript-eslint';

import { baseline } from './scripts/eslint/baseline.ts';
import { citizenrun } from './scripts/eslint/index.ts';
import { restrictedImports } from './scripts/eslint/restricted-imports.ts';

const APP = ['apps/mobile/app/**/*.{ts,tsx}', 'apps/mobile/src/**/*.{ts,tsx}'];
const CARDS = ['packages/cards/src/**/*.{ts,tsx}'];
const TESTS = [
  '**/*.test.{ts,tsx}',
  '**/*.int.test.ts',
  '**/*.fixtures.ts',
  '**/*.fixtures.tsx',
  '**/__fixtures__/**',
  '**/testing/**',
  'apps/mobile/src/test/**',
  'apps/mobile/e2e/**',
];

export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    '**/dist/**',
    '**/.expo/**',
    'vendor/**',
    'apps/mobile/ios/**',
    'apps/mobile/android/**',
    'apps/mobile/public/**',
    'apps/mobile/expo-env.d.ts',
    '**/playwright-report/**',
    '**/test-results/**',
    'packages/shared/src/api/**',
    'packages/shared/src/brand.ts',
    'packages/cards/src/generated/**',
    'packages/shared/src/legal/source-credits.ts',
    'packages/shared/src/freshness/source-cadences.ts',
    'packages/db/src/bundle/source-hosts.ts',
    'apps/api/openapi.json',
    'apps/api/assets/**',
    'plans/**',
    'admin/**',
    'ml/**',
    '.review-evidence/**',
    '.claude/**',
  ]),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    // Every tsconfig's Program stays in memory until the process exits, so the lint script
    // lints the workspaces in separate runs instead of holding all of them at once.
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
  },
  { files: [...APP, ...CARDS], extends: [expo] },
  {
    // The app's `@/` alias and its platform pairs resolve through the app's own tsconfig.
    files: APP,
    settings: {
      'import/resolver': {
        typescript: {
          project: `${import.meta.dirname}/apps/mobile/tsconfig.json`,
          extensions: ['.native.ts', '.native.tsx', '.ts', '.tsx', '.d.ts', '.js', '.jsx', '.json'],
        },
      },
    },
  },
  ...baseline,
  { plugins: { citizenrun }, rules: citizenrun.configs.all },
  ...restrictedImports,
  { files: TESTS, rules: citizenrun.configs.tests },
  {
    files: [
      'apps/mobile/*.config.ts',
      'apps/mobile/app.config.test.ts',
      'apps/mobile/e2e/**/*.ts',
      'apps/mobile/store/**/*.ts',
    ],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: ['./apps/mobile/tsconfig.node.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  { files: ['**/*.cjs', '**/*.mjs', '**/*.js'], extends: [tseslint.configs.disableTypeChecked] },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { __dirname: 'readonly', __filename: 'readonly', process: 'readonly' },
    },
  },
  {
    files: ['apps/mobile/web-build/*.js'],
    languageOptions: { globals: { console: 'readonly' } },
  },
]);
