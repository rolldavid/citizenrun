import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from './lib/repo-root.ts';

const ACTION = '.github/actions/setup/action.yml';
const CACHE_ACTION = 'actions/cache';

type YamlMap = Record<string, unknown>;

function isMap(value: unknown): value is YamlMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asMap(value: unknown, what: string): YamlMap {
  if (!isMap(value)) {
    throw new Error(`${what} is not a map`);
  }
  return value;
}

function read(file: string): string {
  return readFileSync(join(repoRoot(), file), 'utf8');
}

function steps(): YamlMap[] {
  const action = asMap(parse(read(ACTION)) as unknown, ACTION);
  const list = asMap(action.runs, 'runs').steps;
  return Array.isArray(list) ? list.filter(isMap) : [];
}

function uses(step: YamlMap): string {
  return typeof step.uses === 'string' ? step.uses : '';
}

function run(step: YamlMap): string {
  return typeof step.run === 'string' ? step.run : '';
}

function inputs(step: YamlMap): YamlMap {
  return isMap(step.with) ? step.with : {};
}

function env(step: YamlMap): YamlMap {
  return isMap(step.env) ? step.env : {};
}

function indexOf(predicate: (step: YamlMap) => boolean, what: string): number {
  const at = steps().findIndex(predicate);
  if (at === -1) {
    throw new Error(`the setup action has no ${what} step`);
  }
  return at;
}

const keyStep = (): number => indexOf((step) => step.id === 'deps', 'cache key');
const restoreStep = (): number =>
  indexOf((step) => uses(step).startsWith(`${CACHE_ACTION}/restore@`), 'cache restore');
const saveStep = (): number =>
  indexOf((step) => uses(step).startsWith(`${CACHE_ACTION}/save@`), 'cache save');
const installStep = (): number => indexOf((step) => run(step).includes('pnpm install'), 'install');

/** The cache paths the key step writes to its `paths` output, one per line. */
function cachePaths(): string[] {
  const script = run(steps()[keyStep()] ?? {});
  const block = /echo 'paths<<PATHS'\n([\s\S]*?)\n\s*echo 'PATHS'/.exec(script);
  if (block === null) {
    throw new Error('the cache key step writes no paths block');
  }
  return (block[1] ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('echo '))
    .map((line) => line.replace(/^echo\s+/, '').replace(/^(['"])(.*)\1$/, '$2'));
}

describe('the setup action', () => {
  it('leaves the store to the dependency cache, so setup-node downloads no cache of its own', () => {
    const node = steps().find((step) => uses(step).startsWith('actions/setup-node@')) ?? {};
    expect(inputs(node).cache).toBeUndefined();
    expect(inputs(node)['package-manager-cache']).toBe(false);
    expect(inputs(node)['node-version-file']).toBe('.nvmrc');
  });

  it('caches the store, the supply-chain record and every node_modules of the workspace', () => {
    const workspace = asMap(parse(read('pnpm-workspace.yaml')) as unknown, 'pnpm-workspace.yaml');
    const globs = Array.isArray(workspace.packages) ? workspace.packages : [];
    expect(globs.length).toBeGreaterThan(0);
    const paths = cachePaths();
    expect(paths).toContain('node_modules');
    for (const glob of globs) {
      expect(paths, String(glob)).toContain(`${String(glob)}/node_modules`);
    }
    expect(paths).toContain('$store');
    expect(paths).toContain('$cache_dir/lockfile-verified.jsonl');
    // The registry metadata pnpm downloads to verify the lockfile stays out of the cache.
    expect(paths.filter((path) => path.startsWith('$cache_dir'))).toEqual([
      '$cache_dir/lockfile-verified.jsonl',
    ]);
  });

  it('keys the cache on the OS, Node, pnpm, the lockfile, the workspace settings and the manifests', () => {
    const step = steps()[keyStep()] ?? {};
    const lock = String(env(step).LOCK_HASH);
    for (const file of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'patches/**', ACTION]) {
      expect(lock, file).toContain(`'${file}'`);
    }
    expect(String(env(step).MANIFEST_HASH)).toBe(
      "${{ hashFiles('**/package.json', '!**/node_modules/**') }}",
    );
    const script = run(step);
    for (const part of ['$RUNNER_OS', '$RUNNER_ARCH', '$(node --version)', '$(pnpm --version)']) {
      expect(script, part).toContain(part);
    }
    expect(script).toContain('echo "key=$prefix$MANIFEST_HASH"');
    expect(script).toContain('echo "restore-key=$prefix"');
    expect(script).toMatch(/prefix="[^"]*\$LOCK_HASH-"/);
  });

  it('restores and saves the same paths under the same key', () => {
    const restore = steps()[restoreStep()] ?? {};
    const save = steps()[saveStep()] ?? {};
    expect(inputs(restore).path).toBe('${{ steps.deps.outputs.paths }}');
    expect(inputs(save).path).toBe('${{ steps.deps.outputs.paths }}');
    expect(inputs(restore).key).toBe('${{ steps.deps.outputs.key }}');
    expect(inputs(save).key).toBe('${{ steps.deps.outputs.key }}');
    expect(inputs(restore)['restore-keys']).toBe('${{ steps.deps.outputs.restore-key }}');
    expect(uses(restore).split('@')[1]).toBe(uses(save).split('@')[1]);
    expect(keyStep()).toBeLessThan(restoreStep());
    expect(restoreStep()).toBeLessThan(installStep());
  });

  it('installs from the frozen lockfile, offline when restored, with the registry as the fallback', () => {
    const step = steps()[installStep()] ?? {};
    const script = run(step);
    const installs = script.split('\n').filter((line) => line.includes('pnpm install'));
    expect(installs).toHaveLength(2);
    for (const line of installs) {
      expect(line).toContain('--frozen-lockfile');
      expect(line).toContain('--cache-dir "$PNPM_CACHE_DIR"');
    }
    expect(installs[0]).toContain('--offline');
    expect(installs[1]).not.toContain('--offline');
    expect(env(step).RESTORED).toBe('${{ steps.restore.outputs.cache-matched-key }}');
    expect(env(step).PNPM_CACHE_DIR).toBe('${{ steps.deps.outputs.cache-dir }}');
  });

  it('saves only after a full miss, straight after the install, and only from ci', () => {
    expect(saveStep()).toBe(installStep() + 1);
    expect(steps()[saveStep()]?.if).toBe(
      "steps.restore.outputs.cache-matched-key == '' && github.workflow == 'ci'",
    );
    const ci = asMap(parse(read('.github/workflows/ci.yml')) as unknown, 'ci.yml');
    expect(ci.name).toBe('ci');
  });

  it('reads no secret and no token', () => {
    const text = read(ACTION);
    expect(text).not.toMatch(/\bsecrets\b/);
    expect(text).not.toMatch(/github\.token|GITHUB_TOKEN/);
  });
});
