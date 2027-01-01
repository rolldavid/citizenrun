// `pnpm typecheck` with a type-check cache (D-1038 item 3):
//   pnpm exec tsx scripts/ci-timing/typecheck.ts --cache <folder>
// Runs the same tsc invocations as `pnpm typecheck` (every workspace package's typecheck script,
// then the root tsconfig), each with --incremental and its own tsBuildInfo file in <folder>, so a
// restored cache re-checks only what changed. tsc keys each file by a hash of its text, so a
// stale cache can only cost time, never hide an error. When a typecheck script is anything but
// `tsc -p <config>` steps joined by &&, after at most one step that exports a heap for them, it
// runs `pnpm typecheck` unchanged instead.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { run } from '../lib/exec.ts';
import { repoRoot } from '../lib/repo-root.ts';

/** The root typecheck script this runner reproduces. */
export const ROOT_SCRIPT = 'pnpm -r --if-present run typecheck && tsc -p tsconfig.json';

/** pnpm's default workspace concurrency, which `pnpm -r run` uses. */
const CONCURRENCY = 4;

export type TscStep = {
  readonly dir: string;
  readonly config: string;
  /** The heap flag the package's script exports for its tsc steps; absent when it states none. */
  readonly heap?: string;
};

/** A script's first step when it gives tsc a heap, keeping any options already set. */
const HEAP_STEP = /^export NODE_OPTIONS="\$NODE_OPTIONS (--max-old-space-size=\d+)"$/;

/** The heap flag a script exports in its first step, or null. */
export function tscHeap(script: string): string | null {
  return HEAP_STEP.exec((script.split('&&')[0] ?? '').trim())?.[1] ?? null;
}

/** The tsconfig files of a script made only of `tsc -p <config>` steps and its heap, or null. */
export function tscConfigs(script: string): string[] | null {
  const configs: string[] = [];
  for (const part of script.split('&&').slice(tscHeap(script) === null ? 0 : 1)) {
    const match = /^tsc -p (\S+)$/.exec(part.trim());
    if (match?.[1] === undefined) {
      return null;
    }
    configs.push(match[1]);
  }
  return configs;
}

/** The workspace package folders, relative to the root, from pnpm-workspace.yaml's globs. */
export function workspaceDirs(root: string): string[] | null {
  const parsed: unknown = parse(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));
  const globs =
    typeof parsed === 'object' && parsed !== null && 'packages' in parsed ? parsed.packages : null;
  if (!Array.isArray(globs)) {
    return null;
  }
  const dirs: string[] = [];
  for (const glob of globs) {
    if (typeof glob !== 'string' || glob.startsWith('!')) {
      return null;
    }
    if (glob.endsWith('/*') && !glob.slice(0, -2).includes('*')) {
      const parent = glob.slice(0, -2);
      for (const name of readdirSync(join(root, parent), { withFileTypes: true })) {
        if (name.isDirectory() && existsSync(join(root, parent, name.name, 'package.json'))) {
          dirs.push(`${parent}/${name.name}`);
        }
      }
    } else if (!glob.includes('*')) {
      dirs.push(glob);
    } else {
      return null;
    }
  }
  return dirs.sort();
}

function scriptOf(root: string, dir: string): string | null {
  const manifest: unknown = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
  const scripts =
    typeof manifest === 'object' && manifest !== null && 'scripts' in manifest
      ? manifest.scripts
      : null;
  const script =
    typeof scripts === 'object' && scripts !== null && 'typecheck' in scripts
      ? scripts.typecheck
      : null;
  return typeof script === 'string' ? script : null;
}

/** Every tsc step of `pnpm typecheck`, or null when a script has another form. */
export function typecheckSteps(root: string): TscStep[] | null {
  if (scriptOf(root, '.') !== ROOT_SCRIPT) {
    return null;
  }
  const dirs = workspaceDirs(root);
  if (dirs === null) {
    return null;
  }
  const steps: TscStep[] = [];
  for (const dir of dirs) {
    const script = scriptOf(root, dir);
    if (script === null) {
      continue;
    }
    const configs = tscConfigs(script);
    if (configs === null) {
      return null;
    }
    const heap = tscHeap(script);
    steps.push(...configs.map((config) => ({ dir, config, ...(heap === null ? {} : { heap }) })));
  }
  steps.push({ dir: '.', config: 'tsconfig.json' });
  return steps;
}

/** The environment of a step: its heap comes after any options already set, so it wins. */
export function stepEnv(step: TscStep, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return step.heap === undefined
    ? env
    : { ...env, NODE_OPTIONS: `${env['NODE_OPTIONS'] ?? ''} ${step.heap}`.trim() };
}

/** The tsBuildInfo file of a step: one per package folder and config. */
export function buildInfoName(step: TscStep): string {
  const slug = `${step.dir === '.' ? 'root' : step.dir}-${step.config}`.replace(
    /[^A-Za-z0-9.]+/g,
    '-',
  );
  return `${slug}.tsbuildinfo`;
}

export type TypecheckScope = 'full' | 'data' | 'app';

/** Parses `--scope <full|data|app>`, defaulting to `full`. */
export function parseTypecheckScope(value: string | undefined): TypecheckScope {
  if (value === 'data' || value === 'app') {
    return value;
  }
  return 'full';
}

const STEP_PRIORITY: Readonly<Record<string, number>> = {
  pipeline: 0,
  'apps/mobile': 1,
  'apps/api': 2,
  'apps/worker': 3,
};

/** Orders slowest typecheck targets first so parallel workers do not stall on a late tail. */
export function orderTypecheckSteps(steps: readonly TscStep[]): TscStep[] {
  return [...steps].sort((a, b) => (STEP_PRIORITY[a.dir] ?? 10) - (STEP_PRIORITY[b.dir] ?? 10));
}

/** Filters typecheck steps for a scoped branch run while keeping shared packages and root. */
export function filterTypecheckSteps(steps: readonly TscStep[], scope: TypecheckScope): TscStep[] {
  if (scope === 'full') {
    return [...steps];
  }
  if (scope === 'data') {
    return steps.filter((step) => !step.dir.startsWith('apps/'));
  }
  return steps.filter((step) => step.dir !== 'pipeline');
}

async function main(argv: readonly string[]): Promise<number> {
  const at = argv.indexOf('--cache');
  const cacheArg = at < 0 ? undefined : argv[at + 1];
  if (cacheArg === undefined || cacheArg === '') {
    console.error(
      'usage: tsx scripts/ci-timing/typecheck.ts --cache <folder> [--scope <full|data|app>]',
    );
    return 2;
  }
  const scopeAt = argv.indexOf('--scope');
  const scope = parseTypecheckScope(scopeAt < 0 ? undefined : argv[scopeAt + 1]);
  const root = repoRoot();
  const cache = resolve(process.cwd(), cacheArg);
  const allSteps = typecheckSteps(root);
  if (allSteps === null) {
    console.log('typecheck: a typecheck script has another form; running pnpm typecheck');
    return (await run('pnpm', ['typecheck'], { cwd: root, inherit: true })).code;
  }
  const steps = orderTypecheckSteps(filterTypecheckSteps(allSteps, scope));
  if (scope !== 'full') {
    console.log(
      `typecheck: scope ${scope} (${String(steps.length)}/${String(allSteps.length)} configs)`,
    );
  }
  mkdirSync(cache, { recursive: true });
  let failed = 0;
  const queue = [...steps];
  const worker = async (): Promise<void> => {
    for (let step = queue.shift(); step !== undefined; step = queue.shift()) {
      const started = performance.now();
      const result = await run(
        'pnpm',
        [
          'exec',
          'tsc',
          '-p',
          step.config,
          '--incremental',
          '--tsBuildInfoFile',
          join(cache, buildInfoName(step)),
        ],
        { cwd: join(root, step.dir), env: stepEnv(step, process.env) },
      );
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      const label = `${step.dir} tsc -p ${step.config}`;
      process.stdout.write(`${label}: ${result.code === 0 ? 'ok' : 'failed'} ${seconds}s\n`);
      if (result.code !== 0) {
        failed += 1;
        process.stdout.write(result.stdout);
        process.stderr.write(result.stderr);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return failed === 0 ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
