// `pnpm lint` with content-hashed ESLint and Prettier caches and parallel ESLint workers:
//   pnpm exec tsx scripts/ci-timing/lint.ts --cache <folder>
// Parses `package.json`'s `scripts.lint` into its ESLint buckets and Prettier check, runs Prettier
// with `--cache --cache-strategy content` (100% sound single-file formatting), and runs the ESLint
// buckets with concurrency = 2, a bounded per-worker heap (`--max-old-space-size=6144`), and
// `--cache --cache-strategy content`. Before running ESLint, deletes any bucket cache that could
// hold a stale cross-file type-aware result given the files changed since the cache was written
// (or since PR_BASE_SHA / GIT_BASE / HEAD~1). When `scripts.lint` has an unexpected form, runs
// `pnpm lint` unchanged instead.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../lib/exec.ts';
import type { RunResult } from '../lib/exec.ts';
import { repoRoot } from '../lib/repo-root.ts';

/** Parallel worker limit so two ESLint processes fit comfortably inside a 16 GiB runner. */
export const CONCURRENCY = 2;

/** Per-worker V8 heap cap applied to parallel ESLint workers, overriding any larger job-level setting. */
export const WORKER_HEAP = '--max-old-space-size=6144';

/** V8 heap cap for a wide ESLint bucket, which runs solo after parallel workers finish. */
export const SOLO_HEAP = '--max-old-space-size=10240';

/** The buckets whose types need more than `WORKER_HEAP` when nothing of them is cached. */
export const SOLO_SLUGS: ReadonlySet<string> = new Set([
  'root',
  'pipeline',
  'pipeline-stages',
  'apps-api-apps-worker',
  'pipeline-stages',
]);

/** Metadata file stored inside the cache folder recording the commit SHA that populated it. */
export const CACHE_META_FILE = 'cache-meta.json';

/** Optional first step of `scripts.lint` that exports a Node heap limit. */
const HEAP_STEP = /^export NODE_OPTIONS="\$NODE_OPTIONS (--max-old-space-size=\d+)"$/;

/** Shell metacharacters forbidden outside single quotes when tokenizing `scripts.lint`. */
const UNQUOTED_SHELL_META = /["`$;&|><()\\*?[\]{}~]/;

export type EslintStep = {
  readonly kind: 'eslint';
  readonly slug: string;
  readonly args: readonly string[];
  readonly targets: readonly string[];
  readonly ignores: readonly string[];
};

export type PrettierStep = {
  readonly kind: 'prettier';
  readonly slug: 'prettier';
  readonly args: readonly string[];
};

export type LintStep = EslintStep | PrettierStep;

export type LintScope = 'full' | 'data' | 'app';

/** ESLint bucket slugs skipped when a branch changes only data/pipeline files. */
const APP_ONLY_LINT_SLUGS: ReadonlySet<string> = new Set(['apps-mobile', 'apps-api-apps-worker']);

/** Parses `--scope <full|data|app>`, defaulting to `full`. */
export function parseLintScope(value: string | undefined): LintScope {
  if (value === 'data' || value === 'app') {
    return value;
  }
  return 'full';
}

/** Filters parsed lint steps for a scoped branch run while always keeping Prettier. */
export function filterStepsForScope(steps: readonly LintStep[], scope: LintScope): LintStep[] {
  if (scope === 'full') {
    return [...steps];
  }
  if (scope === 'data') {
    return steps.filter((step) => step.kind === 'prettier' || !APP_ONLY_LINT_SLUGS.has(step.slug));
  }
  return steps.filter(
    (step) =>
      step.kind === 'prettier' || (step.slug !== 'pipeline' && !step.slug.startsWith('pipeline-')),
  );
}

/** Tokenizes one shell command segment without running a shell; returns null on unsupported syntax. */
export function tokenizeCommand(segment: string): string[] | null {
  const trimmed = segment.trim();
  if (trimmed === '') {
    return null;
  }
  const tokens: string[] = [];
  let current = '';
  let hasToken = false;
  let inSingle = false;
  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index] ?? '';
    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    if (UNQUOTED_SHELL_META.test(ch)) {
      return null;
    }
    current += ch;
    hasToken = true;
  }
  if (inSingle) {
    return null;
  }
  if (hasToken) {
    tokens.push(current);
  }
  return tokens.length > 0 ? tokens : null;
}

/** Derives a filesystem-safe cache slug from an ESLint bucket's target paths. */
export function bucketSlug(targets: readonly string[]): string | null {
  if (targets.length === 0) {
    return null;
  }
  if (targets.length === 1 && targets[0] === '.') {
    return 'root';
  }
  const slug = targets
    .join('-')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? null : slug;
}

/** Parses one `eslint ...` command into a structured step, or returns null on unexpected flags. */
export function parseEslintStep(tokens: readonly string[]): EslintStep | null {
  if (tokens[0] !== 'eslint' || tokens.length < 2) {
    return null;
  }
  const args = tokens.slice(1);
  const targets: string[] = [];
  const ignores: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index] ?? '';
    if (token === '--max-warnings' || token === '--ignore-pattern') {
      const value = args[index + 1];
      if (value === undefined || value === '') {
        return null;
      }
      if (token === '--ignore-pattern') {
        ignores.push(value);
      }
      index += 1;
      continue;
    }
    if (token.startsWith('--max-warnings=')) {
      if (token.slice('--max-warnings='.length) === '') {
        return null;
      }
      continue;
    }
    if (token.startsWith('--ignore-pattern=')) {
      const value = token.slice('--ignore-pattern='.length);
      if (value === '') {
        return null;
      }
      ignores.push(value);
      continue;
    }
    if (token.startsWith('-')) {
      return null;
    }
    targets.push(token);
  }
  const slug = bucketSlug(targets);
  if (slug === null) {
    return null;
  }
  return { kind: 'eslint', slug, args, targets, ignores };
}

/** Parses `prettier --check <paths...>` into a structured step, or returns null otherwise. */
export function parsePrettierStep(tokens: readonly string[]): PrettierStep | null {
  if (tokens[0] !== 'prettier' || tokens[1] !== '--check' || tokens.length < 3) {
    return null;
  }
  const args = tokens.slice(1);
  if (args.slice(1).some((token) => token.startsWith('-'))) {
    return null;
  }
  return { kind: 'prettier', slug: 'prettier', args };
}

/** Parses `package.json`'s `scripts.lint` into structured steps, or null when its shape differs. */
export function parseLintScript(script: string): LintStep[] | null {
  const parts = script.split('&&').map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part === '')) {
    return null;
  }
  const first = parts[0] ?? '';
  let start = 0;
  if (HEAP_STEP.test(first)) {
    start = 1;
  } else if (first.startsWith('export ')) {
    return null;
  }
  const steps: LintStep[] = [];
  const seenSlugs = new Set<string>();
  let eslintCount = 0;
  let prettierCount = 0;
  for (const part of parts.slice(start)) {
    const tokens = tokenizeCommand(part);
    if (tokens === null) {
      return null;
    }
    let step: LintStep | null = null;
    if (tokens[0] === 'eslint') {
      step = parseEslintStep(tokens);
      eslintCount += 1;
    } else if (tokens[0] === 'prettier') {
      step = parsePrettierStep(tokens);
      prettierCount += 1;
    }
    if (step === null || prettierCount > 1 || seenSlugs.has(step.slug)) {
      return null;
    }
    seenSlugs.add(step.slug);
    steps.push(step);
  }
  return eslintCount > 0 ? steps : null;
}

/** Reads `package.json`'s `scripts.lint` from `root` and returns its structured steps, or null. */
export function lintSteps(root: string): LintStep[] | null {
  const manifest: unknown = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const scripts =
    typeof manifest === 'object' && manifest !== null && 'scripts' in manifest
      ? manifest.scripts
      : null;
  const script =
    typeof scripts === 'object' && scripts !== null && 'lint' in scripts ? scripts.lint : null;
  return typeof script === 'string' ? parseLintScript(script) : null;
}

/** Cache file location inside `cacheDir` for a lint step. */
export function cacheFileFor(cacheDir: string, step: LintStep): string {
  return step.kind === 'prettier'
    ? join(cacheDir, 'prettier-cache')
    : join(cacheDir, `eslint-${step.slug}`);
}

/** Command arguments passed to `pnpm` for one step with its content-hashed cache enabled. */
export function stepCommandArgs(step: LintStep, cacheDir: string): string[] {
  const cacheLocation = cacheFileFor(cacheDir, step);
  return [
    'exec',
    step.kind,
    ...step.args,
    '--cache',
    '--cache-location',
    cacheLocation,
    '--cache-strategy',
    'content',
  ];
}

/** Environment for an ESLint worker: appends `heap` after existing NODE_OPTIONS so it wins. */
export function eslintWorkerEnv(
  env: NodeJS.ProcessEnv,
  heap: string = WORKER_HEAP,
): NodeJS.ProcessEnv {
  return { ...env, NODE_OPTIONS: `${env['NODE_OPTIONS'] ?? ''} ${heap}`.trim() };
}

// ---------------------------------------------------------------------------------------------
// Cross-file type-aware ESLint soundness guard

const GLOBAL_CONFIG_PATTERNS: readonly RegExp[] = [
  /(^|\/)tsconfig[^/]*\.json$/,
  /(^|\/)eslint\.config\.[^/]+$/,
  /^scripts\/eslint\//,
  /(^|\/)package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
];

const CODE_OR_JSON_EXT = /\.(?:[cm]?[jt]sx?|json)$/i;
const LEAF_TEST_FILE = /(?:\.(?:int|media))?\.(?:test|spec)\.[cm]?[jt]sx?$/i;

/**
 * Workspace consumers of each `packages/*` package, matching workspace dependencies and
 * `scripts/eslint/restricted-imports.ts`. A prefix ending in `/` matches every target under it;
 * `.` matches the root bucket.
 */
const PACKAGE_CONSUMERS: Readonly<Record<string, readonly string[]>> = {
  'packages/shared': ['packages', 'apps/', 'pipeline/', '.'],
  'packages/rules': ['packages', 'apps/api', 'apps/worker', 'pipeline/', '.'],
  'packages/ai': ['packages', 'apps/worker', 'pipeline/', '.'],
  'packages/db': ['packages', 'apps/api', 'apps/worker', '.'],
  'packages/cards': ['packages', 'apps/mobile', 'apps/api', 'apps/worker', '.'],
};

/** True when changing `path` can alter TypeScript or ESLint behavior across every bucket. */
export function isGlobalConfigChange(path: string): boolean {
  return GLOBAL_CONFIG_PATTERNS.some((pattern) => pattern.test(path));
}

/** True when `path` is a JS/TS/JSON file that TypeScript's type-checker can import. */
export function isCodeOrJsonFile(path: string): boolean {
  return CODE_OR_JSON_EXT.test(path);
}

/** True when `path` is a leaf test file that no other module imports. */
export function isLeafTestFile(path: string): boolean {
  return LEAF_TEST_FILE.test(path);
}

function matchesIgnore(path: string, ignore: string): boolean {
  const clean = ignore.replace(/^\.\//, '');
  if (clean.endsWith('/**')) {
    const dir = clean.slice(0, -3);
    return path === dir || path.startsWith(`${dir}/`);
  }
  return path === clean;
}

/** True when `step` is the ESLint bucket responsible for linting `path`. */
export function bucketOwnsPath(step: EslintStep, path: string): boolean {
  const normalized = path.replace(/^\.\//, '');
  if (step.ignores.some((ignore) => matchesIgnore(normalized, ignore))) {
    return false;
  }
  return step.targets.some((target) => {
    const clean = target.replace(/^\.\//, '').replace(/\/+$/, '');
    return clean === '.' || normalized === clean || normalized.startsWith(`${clean}/`);
  });
}

function bucketMatchesConsumer(step: EslintStep, consumer: string): boolean {
  if (consumer === '.') {
    return step.targets.includes('.');
  }
  if (consumer.endsWith('/')) {
    const prefix = consumer.slice(0, -1);
    return step.targets.some((target) => target === prefix || target.startsWith(consumer));
  }
  return step.targets.some(
    (target) =>
      target === consumer || target.startsWith(`${consumer}/`) || consumer.startsWith(`${target}/`),
  );
}

export type InvalidationPlan = {
  readonly slugs: ReadonlySet<string>;
  readonly reason: string;
};

/**
 * Decides which ESLint bucket caches must be deleted before running so cross-file type-aware rules
 * can never read a stale cached result.
 */
export function invalidatedBuckets(
  steps: readonly EslintStep[],
  changed: readonly string[] | null,
): InvalidationPlan {
  const all = (): Set<string> => new Set(steps.map((step) => step.slug));
  if (changed === null) {
    return { slugs: all(), reason: 'changed files unavailable; invalidating all ESLint caches' };
  }
  if (changed.length === 0) {
    return { slugs: new Set(), reason: 'no changed files' };
  }
  const globalMatches = changed.filter(isGlobalConfigChange);
  if (globalMatches.length > 0) {
    return {
      slugs: all(),
      reason: `global config changed (${globalMatches.slice(0, 3).join(', ')}); invalidating all ESLint caches`,
    };
  }

  const slugs = new Set<string>();
  const addMatching = (consumers: readonly string[]): void => {
    for (const step of steps) {
      if (consumers.some((consumer) => bucketMatchesConsumer(step, consumer))) {
        slugs.add(step.slug);
      }
    }
  };

  for (const rawPath of changed) {
    const path = rawPath.replace(/^\.\//, '');
    if (!isCodeOrJsonFile(path) || isLeafTestFile(path)) {
      continue;
    }
    for (const step of steps) {
      if (bucketOwnsPath(step, path)) {
        slugs.add(step.slug);
      }
    }
    if (path.startsWith('packages/')) {
      const parts = path.split('/');
      const pkgKey = parts.length >= 2 ? `packages/${parts[1] ?? ''}` : '';
      const consumers = PACKAGE_CONSUMERS[pkgKey];
      if (consumers === undefined) {
        return {
          slugs: all(),
          reason: `unmapped workspace package changed (${path}); invalidating all ESLint caches`,
        };
      }
      addMatching(consumers);
    } else if (path.startsWith('pipeline/')) {
      // `pipeline` is one TypeScript project split across 5 buckets whose files cross-import, and
      // `scripts/` (in `.`) imports from it.
      addMatching(['pipeline/', '.']);
    } else if (path.startsWith('apps/mobile/')) {
      // `scripts/` (in `.`) imports a few e2e helpers from `apps/mobile`.
      addMatching(['apps/mobile', '.']);
    } else if (path.startsWith('apps/api/') || path.startsWith('apps/worker/')) {
      // `scripts/` (in `.`) imports helpers from `apps/api`.
      addMatching(['apps/api', 'apps/worker', '.']);
    }
  }

  if (slugs.size === 0) {
    return { slugs, reason: 'only leaf tests or non-code files changed' };
  }
  return {
    slugs,
    reason: `${String(changed.length)} changed files invalidated ${String(slugs.size)}/${String(steps.length)} ESLint buckets`,
  };
}

// ---------------------------------------------------------------------------------------------
// Git diff & cache metadata helpers

type GitRunner = (args: readonly string[]) => string;

function makeGit(root: string): GitRunner {
  return (args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function parseLines(output: string): string[] {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** Reads the commit SHA that last wrote the cache folder, or null if absent or unreadable. */
export function readCacheSha(cacheDir: string): string | null {
  const metaPath = join(cacheDir, CACHE_META_FILE);
  if (!existsSync(metaPath)) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(metaPath, 'utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'sha' in parsed &&
      typeof parsed.sha === 'string' &&
      /^[0-9a-f]{7,40}$/i.test(parsed.sha)
    ) {
      return parsed.sha;
    }
    return null;
  } catch {
    return null;
  }
}

/** Writes the current commit SHA to the cache metadata file. */
export function writeCacheSha(cacheDir: string, sha: string): void {
  writeFileSync(join(cacheDir, CACHE_META_FILE), `${JSON.stringify({ sha })}\n`, 'utf8');
}

/**
 * Lists files changed relative to the commit that populated the cache (when `cachedSha` is known),
 * or relative to `PR_BASE_SHA` / `GIT_BASE` (via merge-base), or `HEAD~1..HEAD` on push.
 * Returns null if the diff cannot be computed reliably.
 */
export function resolveChangedFiles(options: {
  readonly cachedSha: string | null;
  readonly env: NodeJS.ProcessEnv;
  readonly git: GitRunner;
}): string[] | null {
  const { cachedSha, env, git } = options;
  if (cachedSha !== null) {
    try {
      return parseLines(git(['diff', '--name-only', '--no-renames', cachedSha, 'HEAD']));
    } catch {
      return null;
    }
  }
  const base = (env['PR_BASE_SHA'] ?? '').trim() || (env['GIT_BASE'] ?? '').trim();
  if (base !== '') {
    try {
      const mergeBase = git(['merge-base', base, 'HEAD']).trim();
      if (mergeBase === '') {
        return null;
      }
      return parseLines(git(['diff', '--name-only', '--no-renames', mergeBase, 'HEAD']));
    } catch {
      return null;
    }
  }
  try {
    return parseLines(git(['diff', '--name-only', '--no-renames', 'HEAD~1', 'HEAD']));
  } catch {
    return null;
  }
}

/** Runs `steps` with bounded concurrency and returns the per-step results. */
export async function runLintSteps(options: {
  readonly steps: readonly LintStep[];
  readonly cacheDir: string;
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly concurrency?: number;
  readonly execStep?: (step: LintStep) => Promise<RunResult>;
  readonly writeStdout?: (text: string) => void;
  readonly writeStderr?: (text: string) => void;
}): Promise<number> {
  const {
    steps,
    cacheDir,
    root,
    env,
    concurrency = CONCURRENCY,
    writeStdout = (text: string) => process.stdout.write(text),
    writeStderr = (text: string) => process.stderr.write(text),
  } = options;
  const execStep =
    options.execStep ??
    ((step: LintStep) =>
      run('pnpm', stepCommandArgs(step, cacheDir), {
        cwd: root,
        env:
          step.kind === 'eslint'
            ? eslintWorkerEnv(env, SOLO_SLUGS.has(step.slug) ? SOLO_HEAP : WORKER_HEAP)
            : env,
      }));

  // Run Prettier first alongside the bounded ESLint buckets; run the wide buckets solo
  // afterward so each can use SOLO_HEAP without competing with a second ESLint worker.
  const parallelQueue: LintStep[] = [
    ...steps.filter((step) => step.kind === 'prettier'),
    ...steps.filter((step) => step.kind === 'eslint' && !SOLO_SLUGS.has(step.slug)),
  ];
  const soloQueue: LintStep[] = steps.filter(
    (step) => step.kind === 'eslint' && SOLO_SLUGS.has(step.slug),
  );
  let failed = 0;
  const runOne = async (step: LintStep): Promise<void> => {
    const started = performance.now();
    const result = await execStep(step);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    writeStdout(`${step.slug}: ${result.code === 0 ? 'ok' : 'failed'} ${seconds}s\n`);
    if (result.code !== 0) {
      failed += 1;
      if (result.stdout !== '') {
        writeStdout(result.stdout);
      }
      if (result.stderr !== '') {
        writeStderr(result.stderr);
      }
    }
  };
  const worker = async (): Promise<void> => {
    for (let step = parallelQueue.shift(); step !== undefined; step = parallelQueue.shift()) {
      await runOne(step);
    }
  };
  const workers = Math.max(1, Math.min(concurrency, parallelQueue.length));
  if (parallelQueue.length > 0) {
    await Promise.all(Array.from({ length: workers }, worker));
  }
  for (const step of soloQueue) {
    await runOne(step);
  }
  return failed === 0 ? 0 : 1;
}

async function main(argv: readonly string[]): Promise<number> {
  const at = argv.indexOf('--cache');
  const cacheArg = at < 0 ? undefined : argv[at + 1];
  if (cacheArg === undefined || cacheArg === '') {
    console.error(
      'usage: tsx scripts/ci-timing/lint.ts --cache <folder> [--scope <full|data|app>]',
    );
    return 2;
  }
  const scopeAt = argv.indexOf('--scope');
  const scope = parseLintScope(scopeAt < 0 ? undefined : argv[scopeAt + 1]);
  const root = repoRoot();
  const cacheDir = resolve(process.cwd(), cacheArg);
  const allSteps = lintSteps(root);
  if (allSteps === null) {
    console.log('lint: package.json lint script has another form; running pnpm lint');
    return (await run('pnpm', ['lint'], { cwd: root, inherit: true })).code;
  }
  const steps = filterStepsForScope(allSteps, scope);
  if (scope !== 'full') {
    console.log(
      `lint: scope ${scope} (${String(steps.length)}/${String(allSteps.length)} lint steps)`,
    );
  }
  mkdirSync(cacheDir, { recursive: true });

  const eslintSteps = steps.filter((step): step is EslintStep => step.kind === 'eslint');
  const hasExistingEslintCache = eslintSteps.some((step) =>
    existsSync(cacheFileFor(cacheDir, step)),
  );
  const git = makeGit(root);
  if (hasExistingEslintCache) {
    const cachedSha = readCacheSha(cacheDir);
    const changed = resolveChangedFiles({ cachedSha, env: process.env, git });
    const plan = invalidatedBuckets(eslintSteps, changed);
    let removed = 0;
    for (const step of eslintSteps) {
      if (plan.slugs.has(step.slug)) {
        const location = cacheFileFor(cacheDir, step);
        if (existsSync(location)) {
          rmSync(location, { force: true, recursive: true });
          removed += 1;
        }
      }
    }
    console.log(`lint: ${plan.reason} (removed ${String(removed)} cached bucket files)`);
  } else {
    console.log('lint: cold ESLint cache');
  }

  const code = await runLintSteps({ steps, cacheDir, root, env: process.env });
  if (code === 0 && scope === 'full') {
    try {
      const headSha = git(['rev-parse', 'HEAD']).trim();
      if (/^[0-9a-f]{7,40}$/i.test(headSha)) {
        writeCacheSha(cacheDir, headSha);
      }
    } catch {
      // Non-git environment: leave metadata absent so the next run conservatively invalidates.
    }
  }
  return code;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
