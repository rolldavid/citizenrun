import { readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import type { ESLint, Linter, Rule } from 'eslint';
import tseslint from 'typescript-eslint';
import { field } from './ast.ts';
import { LEFT_OUT_NAMES, WEB_MOTION } from './left-out-names.ts';
import { repoRoot } from '../lib/repo-root.ts';

export type RestrictedRow = {
  id: string;
  files: string[];
  ignores?: string[];
  paths?: { name: string; importNames?: string[]; allowImportNames?: string[]; message: string }[];
  patterns?: { group?: string[]; regex?: string; message: string }[];
  globals?: { name: string; message: string }[];
};

/** A path that stays at one module or one of its subpaths: `^name(/|$)`. */
const mod = (...names: string[]): string =>
  `^(?:${names.map((name) => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})(?:/|$)`;

const PACKAGE_ROOTS = [
  'apps/api',
  'apps/mobile',
  'apps/worker',
  'packages/shared',
  'packages/db',
  'packages/cards',
  'packages/rules',
  'packages/ai',
  'pipeline',
] as const;
const LEAVE_DEPTHS = 12;

/** The Node built-ins written without `node:` (`fs`, `path`); the `node:` form has rows of its own. */
const BARE_BUILTINS = builtinModules.filter(
  (name) => !name.startsWith('node:') && !name.includes('/'),
);

const OTHER_WORKSPACE = '^@citizenrun/(?!shared(?:/|$))';
/**
 * The same, for the card package: its files reach its own `./primitives` entry by the
 * package's name, so the entry's conditions choose the file (D-270). No other entry passes.
 */
const OTHER_WORKSPACE_FROM_CARDS = '^@citizenrun/(?!shared(?:/|$)|cards/primitives$)';
// `@citizenrun/messaging` is no workspace: it comes packed, from `vendor/`.
const OTHER_WORKSPACE_FROM_DB = '^@citizenrun/(?!shared(?:/|$)|messaging(?:/|$))';
const PLATFORM_BOUND = [
  'expo-secure-store',
  'expo-notifications',
  'expo-location',
  'expo-calendar',
  'expo-camera',
  'expo-image-picker',
  'expo-image-manipulator',
  'react-native-compressor',
  'expo-apple-authentication',
  'expo-age-range',
  'expo-sharing',
  'expo-print',
  'expo-file-system',
  'expo-haptics',
  'expo-network',
  'expo-web-browser',
  'expo-crypto',
  'expo-video',
  'expo-router/head',
  '@maplibre/maplibre-react-native',
  'maplibre-gl',
  '@cantoo/pdf-lib',
];
const NODE_FILES_OF = (pkg: string): string[] => [`${pkg}/scripts/**`, `${pkg}/*.config.ts`];
const TEST_CODE = [
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/*.int.test.ts',
  '**/*.media.test.ts',
  '**/testing/**',
  'apps/mobile/src/test/**',
  'apps/mobile/e2e/**',
  'scripts/**',
];

// CTL-109: the test globs the two records and funding rows admit (01's `TESTS`).
const FEATURE_TEST_GLOBS = [
  '**/*.test.{ts,tsx}',
  '**/*.int.test.ts',
  '**/*.fixtures.ts',
  '**/*.fixtures.tsx',
  '**/__fixtures__/**',
  '**/testing/**',
  'apps/mobile/src/test/**',
  'apps/mobile/e2e/**',
];

/** Modules that build fixtures without a fixture's name; only fixtures and tests import them (D-1053). */
const FIXTURE_SUPPORT = [
  'apps/mobile/src/features/*/view-models/*-fixture-builders.ts',
  'apps/mobile/src/features/*/view-models/*.fixture-data.ts',
  'apps/mobile/src/features/explore/view-models/live-map-sentinels.ts',
  'apps/mobile/src/features/record/view-models/public-page-states.ts',
  'apps/mobile/src/features/record/view-models/report-flow-states.ts',
];
const FIXTURE_SUPPORT_NAMES =
  '[a-z-]+-fixture-builders|[a-z-]+\\.fixture-data|live-map-sentinels|public-page-states|report-flow-states';

/** The server code of the records and funding feature, which reads its tables and logic (D-591). */
const RECORDS_SERVER_FILES = [
  'apps/api/src/services/records/**',
  'apps/api/src/services/funding/**',
  'apps/api/src/services/people/record-keys.ts',
  // The position summary readers (D-949 item 4).
  'apps/api/src/services/people/positions.ts',
  'apps/api/src/services/offices/record-pointers.ts',
  'apps/api/src/services/offices/position-summary.ts',
  'apps/api/src/services/offices/win-path-money.ts',
  'apps/api/src/services/offices/win-path-record.ts',
  'apps/worker/src/jobs/records/**',
  'packages/db/src/sql/records.ts',
  'packages/db/src/sql/funding.ts',
  'packages/db/src/sql/record-surface.ts',
  'packages/db/src/sql/win-path.ts',
  'packages/db/src/sql/positions.ts',
  'packages/db/src/records.ts',
  'packages/db/src/schema/money.ts',
  'packages/db/src/schema/disputes.ts',
  'packages/db/src/schema/records.ts',
  'packages/db/src/schema/records-executive.ts',
  'packages/db/src/schema/records-service.ts',
  'packages/db/src/bundle/load-money*.ts',
  'packages/db/src/bundle/money-gates*.ts',
  'packages/db/src/bundle/load-records*.ts',
  'packages/db/src/bundle/records-gates*.ts',
  'packages/db/src/bundle/records-asserts*.ts',
];
const RECORDS_SEED_STEP = 'packages/db/src/seed/steps/090-money-records.ts';
const RECORDS_CIVIC_SQL = 'packages/db/src/sql/civic.ts';

/** J-score.offices' one money read and the one score file that reaches it (CTL-109, D-949). */
const SCORE_MONEY_READERS = [
  'packages/db/src/sql/score-money.ts',
  'apps/worker/src/jobs/score/offices-inputs.ts',
];

/** Who may import the feature's tables and SQL (CTL-109 rule (a)). */
const RECORDS_DB_IMPORTERS = [
  ...RECORDS_SERVER_FILES,
  ...SCORE_MONEY_READERS,
  RECORDS_SEED_STEP,
  'apps/worker/src/jobs/account/export.ts',
  'apps/worker/src/jobs/cleanup/retention.ts',
  ...FEATURE_TEST_GLOBS,
];

/** Who may import the feature's shared logic (CTL-109 rule (b)). */
const RECORDS_SHARED_IMPORTERS = [
  ...RECORDS_SERVER_FILES,
  'apps/mobile/src/features/{funding,record,method,review}/**',
  'apps/mobile/src/ui/present/**',
  'apps/mobile/src/features/profile/view-models/**',
  'pipeline/**',
  'packages/db/src/bundle/**',
  'packages/shared/src/{bundle,schemas,i18n}/**',
  'scripts/**',
  RECORDS_SEED_STEP,
  'packages/shared/src/record/**',
  'packages/shared/src/funding/**',
  ...FEATURE_TEST_GLOBS,
];

const RECORDS_DB_MESSAGE =
  'Only the records and funding server code, its loaders, its seed step and tests read these tables (CTL-109).';
const RECORDS_SHARED_MESSAGE =
  'Only the records and funding code, the pipeline and tests import this logic; no ranking path does (CTL-109).';

/** A relative path into the feature's schema files from outside their folder. */
const RECORDS_SCHEMA_PATH =
  '^\\.{1,2}/(?:.*/)?schema/(?:money|disputes|records|records-executive)(?:\\.ts)?$';
/** A relative path into the feature's SQL files from outside their folder. */
const RECORDS_SQL_PATH =
  '^\\.{1,2}/(?:.*/)?sql/(?:records|funding|record-surface|win-path|positions|score-money)(?:\\.ts)?$';

/** The restricted-import table (D-451, INV-14), one entry per row and per "outside" clause. */
export const ROWS: readonly RestrictedRow[] = [
  {
    id: 'shared',
    files: ['packages/shared/**'],
    patterns: [
      {
        regex: '^@citizenrun/(?!messaging(?:/|$))',
        message: '@citizenrun/shared imports no other workspace package.',
      },
      {
        regex: mod('react-native', 'hono', 'drizzle-orm', 'pg', 'pg-boss'),
        message: '@citizenrun/shared runs everywhere: no React Native, Hono or database client.',
      },
      {
        regex: '^@hono/',
        message: '@citizenrun/shared runs everywhere: no React Native, Hono or database client.',
      },
      { regex: '^expo', message: '@citizenrun/shared runs everywhere: no Expo module.' },
    ],
  },
  {
    id: 'shared-aws',
    files: ['packages/shared/**'],
    ignores: ['packages/shared/src/storage/**', ...NODE_FILES_OF('packages/shared')],
    patterns: [
      {
        regex: '^@aws-sdk/',
        message: 'Only the ./storage entry of @citizenrun/shared uses the AWS SDK.',
      },
    ],
    globals: [
      {
        name: 'process',
        message: 'The root entry of @citizenrun/shared runs in browsers too: no process.',
      },
    ],
  },
  {
    id: 'shared-node',
    files: ['packages/shared/**'],
    ignores: [
      'packages/shared/src/storage/**',
      'packages/shared/src/crypto/**',
      ...NODE_FILES_OF('packages/shared'),
    ],
    patterns: [
      {
        regex: '^node:',
        message: 'The root entry of @citizenrun/shared runs in browsers too: no node: module.',
      },
      {
        regex: mod(...BARE_BUILTINS),
        message: 'The root entry of @citizenrun/shared runs in browsers too: no Node built-in.',
      },
    ],
  },
  {
    id: 'shared-crypto',
    files: ['packages/shared/src/crypto/**'],
    patterns: [
      {
        regex: '^node:(?!crypto$)',
        message: 'The ./crypto entry uses node:crypto and no other node: module.',
      },
      {
        regex: mod(...BARE_BUILTINS.filter((name) => name !== 'crypto')),
        message: 'The ./crypto entry uses node:crypto and no other Node built-in.',
      },
    ],
  },
  {
    id: 'shared-forms',
    files: ['packages/shared/**'],
    ignores: ['packages/shared/src/forms/**'],
    patterns: [
      {
        regex: mod('@cantoo/pdf-lib', '@pdf-lib/fontkit'),
        message: 'Only the ./forms entry loads the PDF library.',
      },
    ],
  },
  {
    id: 'shared-calendar',
    files: ['packages/shared/**'],
    ignores: ['packages/shared/src/calendar/**'],
    patterns: [
      { regex: mod('ical-generator'), message: 'Only the ./calendar entry writes calendar files.' },
    ],
  },
  {
    id: 'cards',
    files: ['packages/cards/**'],
    patterns: [
      {
        regex: OTHER_WORKSPACE_FROM_CARDS,
        message:
          '@citizenrun/cards imports only @citizenrun/shared from the workspace, and itself only as @citizenrun/cards/primitives.',
      },
      {
        regex: mod('react-native'),
        message: '@citizenrun/cards has no platform code: no React Native.',
      },
      {
        regex: '^react-native-(?!svg(?:/|$))',
        message: '@citizenrun/cards has no platform code: no React Native library.',
      },
      {
        regex: '^(?:expo|@expo/)',
        message: '@citizenrun/cards has no platform code: no Expo module.',
      },
      { regex: '^@shopify/', message: '@citizenrun/cards has no platform code.' },
      {
        regex: mod('i18next', 'react-i18next'),
        message: 'Card text functions take t as an argument.',
      },
    ],
  },
  {
    id: 'cards-svg',
    files: ['packages/cards/**'],
    ignores: ['packages/cards/src/primitives/native.ts'],
    patterns: [
      {
        regex: mod('react-native-svg'),
        message: 'Only the native primitives file draws with react-native-svg.',
      },
    ],
  },
  {
    id: 'cards-node',
    files: ['packages/cards/**'],
    ignores: ['packages/cards/src/server/**', ...NODE_FILES_OF('packages/cards')],
    patterns: [
      {
        regex: mod('react-dom', '@resvg/resvg-js'),
        message: 'Only the server folder of @citizenrun/cards renders to a document or a PNG.',
      },
      {
        regex: '^node:',
        message: 'Card code runs in the app too: no node: module outside the server folder.',
      },
      {
        regex: mod(...BARE_BUILTINS),
        message: 'Card code runs in the app too: no Node built-in outside the server folder.',
      },
    ],
  },
  {
    id: 'rules',
    files: ['packages/rules/**'],
    patterns: [
      {
        regex: OTHER_WORKSPACE,
        message: '@citizenrun/rules imports only @citizenrun/shared from the workspace.',
      },
      {
        regex: '^node:',
        message: '@citizenrun/rules is pure functions and data: no node: module.',
      },
      {
        regex: mod(...BARE_BUILTINS),
        message: '@citizenrun/rules is pure functions and data: no Node built-in.',
      },
    ],
  },
  {
    id: 'db',
    files: ['packages/db/**'],
    patterns: [
      {
        regex: OTHER_WORKSPACE_FROM_DB,
        message:
          '@citizenrun/db imports only @citizenrun/shared from the workspace, and the messaging package.',
      },
    ],
  },
  {
    id: 'ai',
    files: ['packages/ai/**'],
    patterns: [
      {
        regex: OTHER_WORKSPACE,
        message: '@citizenrun/ai imports only @citizenrun/shared from the workspace.',
      },
    ],
  },
  {
    id: 'mobile',
    files: ['apps/mobile/**'],
    patterns: [
      {
        regex: mod(
          '@citizenrun/db',
          '@citizenrun/rules',
          '@citizenrun/ai',
          '@citizenrun/pipeline',
          '@citizenrun/api',
          '@citizenrun/worker',
          '@citizenrun/shared/storage',
        ),
        message:
          'The app imports only @citizenrun/shared (without ./storage) and @citizenrun/cards.',
      },
      {
        regex: mod('@citizenrun/cards/server'),
        message:
          'The app never imports @citizenrun/cards/server: it holds what only the server draws (D-1052).',
      },
      {
        regex: '^@aws-sdk/',
        message: 'The app never holds storage credentials: no AWS SDK.',
      },
      {
        regex: mod('pg', 'drizzle-orm', 'hono'),
        message: 'The app has no database client and no server.',
      },
      {
        regex: mod('@expo/vector-icons', 'expo-av'),
        message: 'These modules are not used (D-160, D-161).',
      },
      {
        regex: '/legacy(?:/|$)',
        message: 'Use the current API of a module, not its legacy entry.',
      },
      { regex: '^react-native/Libraries/', message: 'Do not import React Native internals.' },
    ],
  },
  {
    id: 'mobile-node',
    files: ['apps/mobile/**'],
    ignores: ['apps/mobile/e2e/**', 'apps/mobile/store/**', 'apps/mobile/*.config.*'],
    patterns: [
      { regex: '^node:', message: 'App code runs on phones and in browsers: no node: module.' },
      {
        regex: mod(...BARE_BUILTINS),
        message: 'App code runs on phones and in browsers: no Node built-in.',
      },
    ],
  },
  {
    id: 'mobile-platform-bound',
    files: ['apps/mobile/app/**', 'apps/mobile/src/**'],
    ignores: ['apps/mobile/src/platform/**'],
    patterns: [
      {
        regex: mod(...PLATFORM_BOUND),
        message:
          'This module is platform-bound: use it through its module in apps/mobile/src/platform.',
      },
    ],
  },
  {
    id: 'mobile-controls',
    files: ['apps/mobile/app/**', 'apps/mobile/src/features/**'],
    paths: [
      {
        name: 'react-native',
        importNames: [
          'Pressable',
          'TouchableOpacity',
          'TouchableHighlight',
          'TouchableWithoutFeedback',
          'Dimensions',
          'useWindowDimensions',
          'Appearance',
          'useColorScheme',
          'PixelRatio',
        ],
        message: 'Use the design-system controls, useBreakpoint() and the theme instead.',
      },
    ],
  },
  {
    id: 'mobile-ui-components',
    files: ['apps/mobile/app/**', 'apps/mobile/src/**'],
    ignores: ['apps/mobile/src/ui/**'],
    paths: [
      {
        name: 'react-native',
        importNames: [
          'Text',
          'TextInput',
          'Switch',
          'ActivityIndicator',
          'RefreshControl',
          'Modal',
          'Image',
          'Alert',
        ],
        message: 'Use the component of the same purpose in src/ui.',
      },
    ],
    patterns: [
      {
        regex: mod('expo-image', '@shopify/flash-list'),
        message: 'Use the component of the same purpose in src/ui.',
      },
    ],
  },
  {
    // Everything the web build bundles. A namespace import or `export *` would hold these names too.
    id: 'web-left-out',
    files: ['apps/mobile/**', 'packages/cards/**', 'packages/shared/**', 'packages/rules/**'],
    paths: [
      ...Object.entries(LEFT_OUT_NAMES).map(([name, importNames]) => ({
        name,
        importNames: [...importNames],
        message:
          'The web build leaves this out (apps/mobile/web-build/left-out.cjs): import by name what it keeps.',
      })),
      ...Object.entries(WEB_MOTION).map(([name, { values, types }]) => ({
        name,
        allowImportNames: [...values, ...types],
        message:
          'The web build has a motion of its own (apps/mobile/web-build/motion.tsx): import by name what it holds.',
      })),
    ],
  },
  {
    id: 'mobile-visual',
    files: [
      'apps/mobile/src/features/*/components/**',
      'apps/mobile/src/features/*/screens/**',
      'apps/mobile/src/ui/**',
    ],
    patterns: [
      {
        regex: '(?:^|/)data(?:/|$)',
        message: 'Visual code gets its data from the view-model, not a data folder.',
      },
      {
        regex: mod('@citizenrun/shared/api', '@tanstack/react-query'),
        message: 'Visual code gets its data from the view-model, not the API client.',
      },
      {
        regex: '^@/platform/(?!(?:haptics|head|map|video)(?:/|$))',
        message: 'Visual code uses only the haptics, head, map and video platform modules.',
      },
    ],
    globals: [
      {
        name: 'fetch',
        message: 'Visual code gets its data from the view-model; it never fetches.',
      },
    ],
  },
  {
    // D-1053: no fixture reaches a route's bundle. Only the dev screens, fixtures and tests import one.
    id: 'mobile-fixtures',
    files: ['apps/mobile/src/**', 'apps/mobile/app/**'],
    ignores: [
      ...FEATURE_TEST_GLOBS,
      'apps/mobile/src/features/*/fixtures.ts',
      'apps/mobile/src/features/dev/**',
      'apps/mobile/app/dev/**',
      ...FIXTURE_SUPPORT,
    ],
    patterns: [
      {
        regex: `^@/features/[^/]+/fixtures$|(?:^|/)__fixtures__(?:/|$)|(?:^|[/.])fixtures$|(?:^|/)(?:${FIXTURE_SUPPORT_NAMES})$`,
        message:
          'Production code never imports a fixture (D-1053); the dev screens, fixtures and tests do.',
      },
      {
        regex: mod('@citizenrun/cards/hello'),
        message: 'Only the dev spike screen draws the hello card (D-1053).',
      },
    ],
  },
  {
    id: 'mobile-ui',
    files: ['apps/mobile/src/ui/**'],
    patterns: [{ regex: mod('@/features'), message: 'The design system imports no feature.' }],
  },
  {
    id: 'mobile-lib',
    files: ['apps/mobile/src/lib/**'],
    patterns: [
      {
        regex: mod('@/features', '@/ui'),
        message: 'src/lib imports no feature and nothing from src/ui.',
      },
    ],
  },
  {
    id: 'api',
    files: ['apps/api/**'],
    patterns: [
      {
        regex: mod(
          '@citizenrun/ai',
          '@citizenrun/pipeline',
          '@citizenrun/worker',
          '@citizenrun/mobile',
        ),
        message:
          'The API imports only shared, db, cards and rules from the workspace; it makes no AI call.',
      },
      {
        regex: mod('@citizenrun/shared/api'),
        message: 'Server code imports the schemas, never the generated client.',
      },
      { regex: mod('@anthropic-ai/sdk'), message: 'Only @citizenrun/ai calls the AI provider.' },
    ],
  },
  {
    id: 'worker',
    files: ['apps/worker/**'],
    patterns: [
      {
        regex: mod('@citizenrun/pipeline', '@citizenrun/api', '@citizenrun/mobile'),
        message: 'The worker imports only shared, db, cards, rules and ai from the workspace.',
      },
      {
        regex: mod('@citizenrun/shared/api'),
        message: 'Server code imports the schemas, never the generated client.',
      },
      { regex: mod('@anthropic-ai/sdk'), message: 'Only @citizenrun/ai calls the AI provider.' },
      {
        regex: mod('fluent-ffmpeg', 'ffmpeg-static', 'ffprobe-static'),
        message: 'ffmpeg runs from the image with spawn (D-065).',
      },
    ],
  },
  {
    id: 'pipeline',
    files: ['pipeline/**'],
    patterns: [
      {
        regex: mod(
          '@citizenrun/db',
          '@citizenrun/cards',
          '@citizenrun/api',
          '@citizenrun/worker',
          '@citizenrun/mobile',
        ),
        message: 'The pipeline never touches the app database or the apps (INV-14).',
      },
      {
        regex: mod('pg', 'drizzle-orm', 'pg-boss'),
        message: 'The pipeline never connects to the app database (INV-14).',
      },
      { regex: mod('@anthropic-ai/sdk'), message: 'Only @citizenrun/ai calls the AI provider.' },
    ],
  },
  {
    id: 'pipeline-fetch',
    files: ['pipeline/**'],
    ignores: ['pipeline/lib/fetch/**', 'pipeline/extract/second-pass-local.ts'],
    globals: [
      {
        name: 'fetch',
        message: 'The pipeline fetches only through its fetcher, which follows the crawl policy.',
      },
    ],
  },
  {
    id: 'server-fetch',
    files: ['apps/api/src/**', 'apps/worker/src/**'],
    ignores: ['apps/api/src/lib/outbound-fetch.ts', 'apps/worker/src/lib/outbound-fetch.ts'],
    globals: [
      {
        name: 'fetch',
        message: 'Outbound requests go through outboundFetch, which holds the host allow-list.',
      },
    ],
  },
  {
    id: 'crypto',
    files: ['**/*'],
    ignores: ['apps/api/**', 'apps/worker/**', 'scripts/**'],
    patterns: [
      {
        regex: mod('@citizenrun/shared/crypto'),
        message: 'Only the API and the worker use ./crypto.',
      },
    ],
  },
  {
    id: 'calendar',
    files: ['**/*'],
    ignores: ['apps/api/**', 'scripts/**'],
    patterns: [
      { regex: mod('@citizenrun/shared/calendar'), message: 'Only the API writes calendar files.' },
    ],
  },
  {
    id: 'forms',
    files: ['**/*'],
    ignores: ['apps/mobile/src/platform/**', 'pipeline/**/*.test.ts'],
    patterns: [
      {
        regex: mod('@citizenrun/shared/forms'),
        message: 'Only the pdf platform module fills forms.',
      },
    ],
  },
  {
    id: 'private-chats-stand-in',
    files: ['**/*.{ts,tsx,mts,cts}'],
    ignores: TEST_CODE,
    patterns: [
      {
        regex: '^@citizenrun/messaging/(?:.*/)?testing(?:/|$)',
        message:
          'This stands in for the encryption and protects nothing: only test code imports it.',
      },
    ],
  },
  {
    id: 'testing',
    files: ['**/*'],
    ignores: TEST_CODE,
    patterns: [
      {
        regex: mod('@citizenrun/shared/testing', '@citizenrun/db/testing'),
        message: 'Test helpers are imported only by tests and test harness code.',
      },
    ],
  },
  {
    id: 'deep-src',
    files: ['**/*'],
    patterns: [
      {
        regex: '^@citizenrun/[^/]+/src(?:/|$)',
        message:
          'Import another package by its name and a declared entry point, never a path into its src.',
      },
    ],
  },
  {
    id: 'records-db',
    files: ['**/*'],
    ignores: [...RECORDS_DB_IMPORTERS, RECORDS_CIVIC_SQL],
    patterns: [
      { regex: mod('@citizenrun/db/records'), message: RECORDS_DB_MESSAGE },
      { regex: RECORDS_SCHEMA_PATH, message: RECORDS_DB_MESSAGE },
      { regex: RECORDS_SQL_PATH, message: RECORDS_DB_MESSAGE },
    ],
  },
  {
    // The same files reached from their own folder (`./money.ts`).
    id: 'records-db-schema-folder',
    files: ['packages/db/src/schema/**'],
    ignores: RECORDS_DB_IMPORTERS,
    patterns: [
      {
        regex: '^\\./(?:money|disputes|records|records-executive)(?:\\.ts)?$',
        message: RECORDS_DB_MESSAGE,
      },
    ],
  },
  {
    // The entry file by relative path, so the package root never re-exports it.
    id: 'records-db-entry',
    files: ['packages/db/src/**'],
    ignores: RECORDS_DB_IMPORTERS,
    patterns: [{ regex: '^(?:\\./|(?:\\.\\./)+)records(?:\\.ts)?$', message: RECORDS_DB_MESSAGE }],
  },
  {
    id: 'records-db-sql-folder',
    files: ['packages/db/src/sql/**'],
    ignores: [...RECORDS_DB_IMPORTERS, RECORDS_CIVIC_SQL],
    patterns: [
      {
        regex: '^\\./(?:records|funding|record-surface|win-path|positions|score-money)(?:\\.ts)?$',
        message: RECORDS_DB_MESSAGE,
      },
    ],
  },
  {
    // The office summary reads `record-surface.ts` and nothing else of the feature (D-591).
    id: 'records-db-civic',
    files: [RECORDS_CIVIC_SQL],
    patterns: [
      { regex: mod('@citizenrun/db/records'), message: RECORDS_DB_MESSAGE },
      { regex: RECORDS_SCHEMA_PATH, message: RECORDS_DB_MESSAGE },
      {
        regex:
          '^\\.{1,2}/(?:.*/)?(?:sql/)?(?:records|funding|win-path|positions|score-money)(?:\\.ts)?$',
        message: RECORDS_DB_MESSAGE,
      },
    ],
  },
  {
    id: 'records-shared',
    files: ['**/*'],
    ignores: RECORDS_SHARED_IMPORTERS,
    patterns: [
      {
        regex: mod('@citizenrun/shared/record', '@citizenrun/shared/funding'),
        message: RECORDS_SHARED_MESSAGE,
      },
    ],
  },
  {
    id: 'records-shared-relative',
    files: ['packages/shared/src/**'],
    ignores: ['packages/shared/src/{bundle,schemas,i18n,record,funding}/**', ...FEATURE_TEST_GLOBS],
    patterns: [
      {
        group: ['**/record', '**/record/*', '**/funding', '**/funding/*'],
        message: RECORDS_SHARED_MESSAGE,
      },
    ],
  },
];

/**
 * One row per feature folder: a feature reaches another only through its index
 * (`@/features/<b>`), never a deep path. The feature list is read from disk.
 */
export function featureRows(features: readonly string[]): RestrictedRow[] {
  return features.map((feature) => ({
    id: `feature-${feature}`,
    files: [`apps/mobile/src/features/${feature}/**`],
    patterns: [
      {
        regex:
          feature === 'office' || feature === 'profile'
            ? `^@/features/(?!${feature}/|explore/map-entry$|post/repost-entry$|[^/]+/fixtures$)[^/]+/`
            : feature === 'dev'
              ? `^@/features/(?!${feature}/|office/preview$|[^/]+/fixtures$)[^/]+/`
              : feature === 'system'
                ? `^@/features/(?!${feature}/|(?:messages|nudges)/root$|[^/]+/fixtures$)[^/]+/`
                : `^@/features/(?!${feature}/|[^/]+/fixtures$)[^/]+/`,
        message:
          'Import another feature only through its index, @/features/<name>, or its fixtures, @/features/<name>/fixtures.',
      },
    ],
  }));
}

function featureFolders(): string[] {
  try {
    return readdirSync(join(repoRoot(), 'apps/mobile/src/features'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

const LEAVE_MESSAGE =
  'Do not reach outside the package with a relative path; import another package by its name.';

/** One `.` segment, as a path resolver reads it: any run of slashes ends a segment. */
const DOT_SEGMENT = '\\.(?:/+|$)';
/** One `..` segment followed by any `.` segments. */
const UP_SEGMENT = `\\.\\.(?:/+|$)(?:${DOT_SEGMENT})*`;

/** A path that climbs `levels` folders or more before it names one (`../..`, `./../`, `..//../`). */
const climbs = (levels: number): string =>
  `^(?:${DOT_SEGMENT})*(?:${UP_SEGMENT}){${String(levels)},}`;

/** A path with a `..` after a folder name (`../a/../../`): it can leave the package unseen by `climbs`. */
const CLIMB_AFTER_NAME = '^(?:\\.\\.?/+)*(?!\\.\\.?(?:/|$))[^/]+/(?:.*/)?\\.\\.(?:/|$)';

function isRule(value: unknown): value is Rule.RuleModule {
  return (
    typeof value === 'object' && value !== null && typeof field(value, 'create') === 'function'
  );
}

/** typescript-eslint's no-restricted-imports, which also restricts type-only imports. */
function restrictedImportsRule(): Rule.RuleModule {
  const rules = field(tseslint.plugin, 'rules');
  const rule =
    typeof rules === 'object' && rules !== null ? field(rules, 'no-restricted-imports') : null;
  if (!isRule(rule)) {
    throw new Error('typescript-eslint provides no no-restricted-imports rule');
  }
  return rule;
}

const RULE = restrictedImportsRule();
const plugins = new Map<string, ESLint.Plugin>();

/** One plugin per namespace, so a file several rows match is checked against each of them. */
function namespace(id: string): { name: string; plugin: ESLint.Plugin } {
  const name = `ri-${id}`;
  let plugin = plugins.get(name);
  if (plugin === undefined) {
    plugin = { meta: { name }, rules: { 'no-restricted-imports': RULE } };
    plugins.set(name, plugin);
  }
  return { name, plugin };
}

/** The plugin of one row's namespace, `ri-<id>`. */
export function restrictedNamespacePlugin(id: string): ESLint.Plugin {
  return namespace(id).plugin;
}

function rowConfig(row: RestrictedRow, namespaceId: string = row.id): Linter.Config {
  const config: Linter.Config = {
    name: `citizenrun/restricted-imports/${row.id}`,
    files: row.files,
    ...(row.ignores === undefined ? {} : { ignores: row.ignores }),
    rules: {},
  };
  const rules: Linter.RulesRecord = {};
  if (row.paths !== undefined || row.patterns !== undefined) {
    const { name, plugin } = namespace(namespaceId);
    config.plugins = { [name]: plugin };
    rules[`${name}/no-restricted-imports`] = [
      'error',
      {
        ...(row.paths === undefined ? {} : { paths: row.paths }),
        ...(row.patterns === undefined ? {} : { patterns: row.patterns }),
      },
    ];
  }
  if (row.globals !== undefined) {
    rules['no-restricted-globals'] = ['error', ...row.globals];
  }
  config.rules = rules;
  return config;
}

/** The leave-the-package entries: one per package root and folder depth, in one namespace. */
export function leaveRows(): RestrictedRow[] {
  const rows: RestrictedRow[] = [];
  for (const root of PACKAGE_ROOTS) {
    for (let depth = 0; depth <= LEAVE_DEPTHS; depth += 1) {
      rows.push({
        id: `leave/${root}/${String(depth)}`,
        files: [`${root}/${'*/'.repeat(depth)}*.{ts,tsx,mts,cts}`],
        ignores: [`${root}/*.config.ts`, `${root}/scripts/**`],
        patterns: [
          { regex: climbs(depth + 1), message: LEAVE_MESSAGE },
          {
            regex: CLIMB_AFTER_NAME,
            message: 'Write a relative path with no `..` after a folder name. ' + LEAVE_MESSAGE,
          },
        ],
      });
    }
  }
  return rows;
}

/** The flat-config entries of the restricted-import table. */
export function buildRestrictedImports(features: readonly string[]): Linter.Config[] {
  return [
    ...[...ROWS, ...featureRows(features)].map((row) => rowConfig(row)),
    ...leaveRows().map((row) => rowConfig(row, 'leave')),
  ];
}

export const restrictedImports: Linter.Config[] = buildRestrictedImports(featureFolders());
