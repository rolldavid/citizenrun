import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONCURRENCY,
  SOLO_HEAP,
  WORKER_HEAP,
  bucketOwnsPath,
  cacheFileFor,
  eslintWorkerEnv,
  filterStepsForScope,
  invalidatedBuckets,
  lintSteps,
  parseLintScope,
  parseLintScript,
  readCacheSha,
  resolveChangedFiles,
  runLintSteps,
  stepCommandArgs,
  tokenizeCommand,
  writeCacheSha,
} from './lint.ts';
import type { EslintStep } from './lint.ts';
import { repoRoot } from '../lib/repo-root.ts';

const ROOT = repoRoot();

function repoEslintSteps(): EslintStep[] {
  const steps = lintSteps(ROOT);
  if (steps === null) {
    throw new Error('expected repo package.json lint script to parse');
  }
  return steps.filter((step): step is EslintStep => step.kind === 'eslint');
}

describe('cached parallel lint runner', () => {
  describe('script parsing', () => {
    it('parses the repository package.json into all 11 eslint buckets plus prettier', () => {
      const steps = lintSteps(ROOT);
      expect(steps).not.toBeNull();
      const list = steps ?? [];
      const eslint = list.filter((step) => step.kind === 'eslint');
      const prettier = list.filter((step) => step.kind === 'prettier');
      expect(eslint).toHaveLength(11);
      expect(prettier).toHaveLength(1);
      expect(eslint.map((step) => step.slug)).toEqual([
        'apps-mobile',
        'apps-api-apps-worker',
        'packages',
        'pipeline-sources-state-local-rosters',
        'pipeline-sources-state-results',
        'pipeline-stages',
        'pipeline-money-pipeline-records',
        'pipeline-filings-pipeline-crawl-pipeline-crawlers',
        'pipeline-ops-pipeline-lib-pipeline-templates',
        'pipeline',
        'root',
      ]);
      const rootStep = eslint.find((step) => step.slug === 'root');
      expect(rootStep?.targets).toEqual(['.']);
      // Single quotes around ignore-pattern globs must be stripped for shell-free exec.
      expect(rootStep?.ignores).toContain('apps/mobile/**');
      expect(rootStep?.args).toContain('apps/mobile/**');
      expect(rootStep?.args).not.toContain("'apps/mobile/**'");
      expect(prettier[0]).toEqual({ kind: 'prettier', slug: 'prettier', args: ['--check', '.'] });
    });

    it('rejects unexpected script shapes so the runner falls back cleanly to pnpm lint', () => {
      expect(parseLintScript('')).toBeNull();
      expect(parseLintScript('prettier --check .')).toBeNull();
      expect(parseLintScript('eslint . --cache --max-warnings 0')).toBeNull();
      expect(parseLintScript('eslint . --unknown-flag')).toBeNull();
      expect(parseLintScript("eslint . --ignore-pattern 'unclosed")).toBeNull();
      expect(parseLintScript('export NODE_OPTIONS="--inspect" && eslint .')).toBeNull();
      expect(parseLintScript('eslint apps/mobile && biome check .')).toBeNull();
      expect(parseLintScript('eslint apps/mobile && eslint apps/mobile')).toBeNull();
      expect(parseLintScript('eslint apps/mobile && prettier --write .')).toBeNull();
      expect(tokenizeCommand('eslint $(whoami)')).toBeNull();
      expect(tokenizeCommand('eslint apps/mobile | cat')).toBeNull();
    });

    it('builds content-hashed cache flags and caps ESLint worker heap', () => {
      const steps = lintSteps(ROOT) ?? [];
      const mobile = steps.find((step) => step.slug === 'apps-mobile');
      const prettier = steps.find((step) => step.slug === 'prettier');
      expect(mobile).toBeDefined();
      expect(prettier).toBeDefined();
      if (mobile === undefined || prettier === undefined) {
        return;
      }
      expect(cacheFileFor('/tmp/lint-cache', mobile)).toBe('/tmp/lint-cache/eslint-apps-mobile');
      expect(cacheFileFor('/tmp/lint-cache', prettier)).toBe('/tmp/lint-cache/prettier-cache');
      expect(stepCommandArgs(mobile, '/tmp/lint-cache')).toEqual([
        'exec',
        'eslint',
        'apps/mobile',
        '--max-warnings',
        '0',
        '--cache',
        '--cache-location',
        '/tmp/lint-cache/eslint-apps-mobile',
        '--cache-strategy',
        'content',
      ]);
      expect(stepCommandArgs(prettier, '/tmp/lint-cache')).toEqual([
        'exec',
        'prettier',
        '--check',
        '.',
        '--cache',
        '--cache-location',
        '/tmp/lint-cache/prettier-cache',
        '--cache-strategy',
        'content',
      ]);
      expect(CONCURRENCY).toBe(2);
      expect(WORKER_HEAP).toBe('--max-old-space-size=6144');
      expect(SOLO_HEAP).toBe('--max-old-space-size=10240');
      expect(eslintWorkerEnv({ NODE_OPTIONS: '--max-old-space-size=7168' })['NODE_OPTIONS']).toBe(
        '--max-old-space-size=7168 --max-old-space-size=6144',
      );
      expect(
        eslintWorkerEnv({ NODE_OPTIONS: '--max-old-space-size=7168' }, SOLO_HEAP)['NODE_OPTIONS'],
      ).toBe('--max-old-space-size=7168 --max-old-space-size=10240');
      expect(eslintWorkerEnv({})['NODE_OPTIONS']).toBe('--max-old-space-size=6144');
    });
  });

  describe('cross-file type-aware ESLint soundness guard', () => {
    const steps = repoEslintSteps();
    const allSlugs = steps.map((step) => step.slug).sort();
    const invalidated = (changed: readonly string[] | null): string[] =>
      [...invalidatedBuckets(steps, changed).slugs].sort();

    it('maps each repo path to its owning ESLint bucket', () => {
      const owners = (path: string): string[] =>
        steps.filter((step) => bucketOwnsPath(step, path)).map((step) => step.slug);
      expect(owners('apps/mobile/src/a.tsx')).toEqual(['apps-mobile']);
      expect(owners('apps/api/src/server.ts')).toEqual(['apps-api-apps-worker']);
      expect(owners('apps/worker/src/main.ts')).toEqual(['apps-api-apps-worker']);
      expect(owners('packages/shared/src/index.ts')).toEqual(['packages']);
      expect(owners('pipeline/sources/state-local-rosters/mo.ts')).toEqual([
        'pipeline-sources-state-local-rosters',
      ]);
      expect(owners('pipeline/lib/http.ts')).toEqual([
        'pipeline-ops-pipeline-lib-pipeline-templates',
      ]);
      expect(owners('pipeline/filings/index.ts')).toEqual([
        'pipeline-filings-pipeline-crawl-pipeline-crawlers',
      ]);
      expect(owners('pipeline/cli.ts')).toEqual(['pipeline']);
      expect(owners('scripts/ci-timing/lint.ts')).toEqual(['root']);
    });

    it('invalidates all ESLint caches when changed files are unavailable or global config changed', () => {
      expect(invalidated(null)).toEqual(allSlugs);
      expect(invalidated(['tsconfig.json'])).toEqual(allSlugs);
      expect(invalidated(['apps/mobile/tsconfig.web.json'])).toEqual(allSlugs);
      expect(invalidated(['eslint.config.ts'])).toEqual(allSlugs);
      expect(invalidated(['scripts/eslint/restricted-imports.ts'])).toEqual(allSlugs);
      expect(invalidated(['pnpm-lock.yaml'])).toEqual(allSlugs);
      expect(invalidated(['packages/shared/package.json'])).toEqual(allSlugs);
    });

    it('invalidates dependent buckets when workspace packages change while keeping untouched ones cached', () => {
      expect(invalidated(['packages/shared/src/brand.ts'])).toEqual(allSlugs);
      expect(invalidated(['packages/db/src/schema/users.ts'])).toEqual([
        'apps-api-apps-worker',
        'packages',
        'root',
      ]);
      expect(invalidated(['packages/cards/src/index.ts'])).toEqual([
        'apps-api-apps-worker',
        'apps-mobile',
        'packages',
        'root',
      ]);
      expect(invalidated(['packages/rules/src/index.ts'])).toEqual([
        'apps-api-apps-worker',
        'packages',
        'pipeline',
        'pipeline-filings-pipeline-crawl-pipeline-crawlers',
        'pipeline-money-pipeline-records',
        'pipeline-ops-pipeline-lib-pipeline-templates',
        'pipeline-sources-state-local-rosters',
        'pipeline-sources-state-results',
        'pipeline-stages',
        'root',
      ]);
      expect(invalidated(['packages/ai/src/index.ts'])).toEqual([
        'apps-api-apps-worker',
        'packages',
        'pipeline',
        'pipeline-filings-pipeline-crawl-pipeline-crawlers',
        'pipeline-money-pipeline-records',
        'pipeline-ops-pipeline-lib-pipeline-templates',
        'pipeline-sources-state-local-rosters',
        'pipeline-sources-state-results',
        'pipeline-stages',
        'root',
      ]);
    });

    it('keeps unrelated workspace buckets cached on app, pipeline, script, test or doc changes', () => {
      expect(invalidated(['apps/mobile/src/features/home/index.ts'])).toEqual([
        'apps-mobile',
        'root',
      ]);
      expect(invalidated(['apps/api/src/routes/health.ts'])).toEqual([
        'apps-api-apps-worker',
        'root',
      ]);
      expect(invalidated(['pipeline/sources/state-local-rosters/mo.ts'])).toEqual([
        'pipeline',
        'pipeline-filings-pipeline-crawl-pipeline-crawlers',
        'pipeline-money-pipeline-records',
        'pipeline-ops-pipeline-lib-pipeline-templates',
        'pipeline-sources-state-local-rosters',
        'pipeline-sources-state-results',
        'pipeline-stages',
        'root',
      ]);
      expect(invalidated(['scripts/ci-timing/lint.ts'])).toEqual(['root']);
      expect(invalidated(['docs/readme.md', 'data/states/ca.yaml'])).toEqual([]);
      expect(invalidated(['pipeline/sources/state-local-rosters/mo.test.ts'])).toEqual([]);
      expect(invalidated([])).toEqual([]);
    });
  });

  describe('changed-file resolution and cache metadata', () => {
    it('prefers diffing against the commit SHA recorded in cache metadata', () => {
      const calls: string[] = [];
      const changed = resolveChangedFiles({
        cachedSha: 'a1b2c3d4',
        env: { PR_BASE_SHA: 'deadbeef' },
        git: (args) => {
          calls.push(args.join(' '));
          return 'packages/db/src/index.ts\n';
        },
      });
      expect(changed).toEqual(['packages/db/src/index.ts']);
      expect(calls).toEqual(['diff --name-only --no-renames a1b2c3d4 HEAD']);
    });

    it('returns null when cachedSha is missing from history so caches are invalidated soundly', () => {
      const changed = resolveChangedFiles({
        cachedSha: 'a1b2c3d4',
        env: { PR_BASE_SHA: 'deadbeef' },
        git: () => {
          throw new Error('unknown revision');
        },
      });
      expect(changed).toBeNull();
    });

    it('falls back to PR_BASE_SHA, GIT_BASE, then HEAD~1 when no cache metadata exists', () => {
      const prCalls: string[] = [];
      const prChanged = resolveChangedFiles({
        cachedSha: null,
        env: { PR_BASE_SHA: 'base123' },
        git: (args) => {
          prCalls.push(args.join(' '));
          return args[0] === 'merge-base' ? 'mb456\n' : 'apps/mobile/src/a.ts\n';
        },
      });
      expect(prChanged).toEqual(['apps/mobile/src/a.ts']);
      expect(prCalls).toEqual([
        'merge-base base123 HEAD',
        'diff --name-only --no-renames mb456 HEAD',
      ]);

      const pushCalls: string[] = [];
      const pushChanged = resolveChangedFiles({
        cachedSha: null,
        env: { EVENT_NAME: 'push' },
        git: (args) => {
          pushCalls.push(args.join(' '));
          return 'scripts/ci-timing/lint.ts\n';
        },
      });
      expect(pushChanged).toEqual(['scripts/ci-timing/lint.ts']);
      expect(pushCalls).toEqual(['diff --name-only --no-renames HEAD~1 HEAD']);
    });

    it('round-trips cache metadata SHA cleanly', () => {
      const dir = mkdtempSync(join(tmpdir(), 'lint-cache-meta-'));
      try {
        expect(readCacheSha(dir)).toBeNull();
        writeCacheSha(dir, '0123456789abcdef0123456789abcdef01234567');
        expect(readCacheSha(dir)).toBe('0123456789abcdef0123456789abcdef01234567');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('parallel execution and reporting', () => {
    it('caps concurrency at 2, prints per-step timings, and surfaces failing output cleanly', async () => {
      const steps = parseLintScript(
        'eslint apps/mobile --max-warnings 0 && eslint packages --max-warnings 0 && eslint . --max-warnings 0 && prettier --check .',
      );
      expect(steps).not.toBeNull();
      let active = 0;
      let peak = 0;
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runLintSteps({
        steps: steps ?? [],
        cacheDir: '/tmp/lint-cache',
        root: ROOT,
        env: {},
        concurrency: 2,
        execStep: async (step) => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((done) => setTimeout(done, 15));
          active -= 1;
          if (step.slug === 'packages') {
            return { code: 1, stdout: 'packages/shared/a.ts:1:1 error\n', stderr: 'lint failed\n' };
          }
          return { code: 0, stdout: 'ok noise\n', stderr: '' };
        },
        writeStdout: (text) => stdout.push(text),
        writeStderr: (text) => stderr.push(text),
      });
      expect(code).toBe(1);
      expect(peak).toBe(2);
      expect(stdout.some((line) => /^prettier: ok \d+\.\ds\n$/.test(line))).toBe(true);
      expect(stdout.some((line) => /^packages: failed \d+\.\ds\n$/.test(line))).toBe(true);
      expect(stdout).toContain('packages/shared/a.ts:1:1 error\n');
      expect(stdout).not.toContain('ok noise\n');
      expect(stderr).toEqual(['lint failed\n']);
    });

    it('runs the wide root bucket solo after parallel buckets finish', async () => {
      const steps = parseLintScript(
        "eslint apps/mobile --max-warnings 0 && eslint packages --max-warnings 0 && eslint . --ignore-pattern 'apps/mobile/**' --max-warnings 0 && prettier --check .",
      );
      expect(steps).not.toBeNull();
      let active = 0;
      let rootActiveAtStart = 0;
      const finished: string[] = [];
      const code = await runLintSteps({
        steps: steps ?? [],
        cacheDir: '/tmp/lint-cache',
        root: ROOT,
        env: {},
        concurrency: 2,
        execStep: async (step) => {
          active += 1;
          if (step.slug === 'root') {
            rootActiveAtStart = active;
          }
          await new Promise((done) => setTimeout(done, 10));
          finished.push(step.slug);
          active -= 1;
          return { code: 0, stdout: '', stderr: '' };
        },
        writeStdout: () => undefined,
        writeStderr: () => undefined,
      });
      expect(code).toBe(0);
      expect(rootActiveAtStart).toBe(1);
      expect(finished[finished.length - 1]).toBe('root');
    });

    it('returns 0 when every step passes', async () => {
      const steps = parseLintScript('eslint apps/mobile --max-warnings 0 && prettier --check .');
      const code = await runLintSteps({
        steps: steps ?? [],
        cacheDir: '/tmp/lint-cache',
        root: ROOT,
        env: {},
        execStep: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }),
        writeStdout: () => undefined,
        writeStderr: () => undefined,
      });
      expect(code).toBe(0);
    });

    it('filters ESLint buckets for data and app scopes while always keeping prettier', () => {
      const steps = lintSteps(ROOT) ?? [];
      expect(parseLintScope('data')).toBe('data');
      expect(parseLintScope('app')).toBe('app');
      expect(parseLintScope('other')).toBe('full');
      const dataSlugs = filterStepsForScope(steps, 'data').map((step) => step.slug);
      expect(dataSlugs).toContain('prettier');
      expect(dataSlugs).toContain('pipeline-stages');
      expect(dataSlugs).not.toContain('apps-mobile');
      expect(dataSlugs).not.toContain('apps-api-apps-worker');
      const appSlugs = filterStepsForScope(steps, 'app').map((step) => step.slug);
      expect(appSlugs).toContain('prettier');
      expect(appSlugs).toContain('apps-mobile');
      expect(appSlugs).toContain('apps-api-apps-worker');
      expect(appSlugs.some((slug) => slug === 'pipeline' || slug.startsWith('pipeline-'))).toBe(
        false,
      );
      expect(filterStepsForScope(steps, 'full')).toHaveLength(steps.length);
    });
  });
});
