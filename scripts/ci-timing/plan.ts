// The first job of ci.yml: what this run has to do (D-1038, D-1039, D-1041).
//   node scripts/ci-timing/plan.ts
// Reads the event from the environment (EVENT_NAME, REF_NAME, SHA, REPOSITORY, RUN_ID, API_URL,
// GH_TOKEN, PR_BASE_SHA, INPUT_FULL, INPUT_SPLIT, INPUT_PARITY) and writes to GITHUB_OUTPUT:
//   scope   full, or scoped when a branch other than main, staging or production changes only
//           paths that cannot reach the app (D-1039): web and e2e are then skipped;
//   images  run, or skip when such a branch changes no server or image input (D-1041 item 2);
//   reuse   the id of an earlier green full run of this commit, for a push of main, staging or
//           production (D-1038, D-998); the test jobs are then skipped and that verdict stands;
//   mode    split, unsplit (dispatch input split=false), parity (dispatch input parity=true:
//           shards and the unsplit run side by side, compared test by test) or reuse.
// Anything it cannot work out (no merge base, an API error) leaves the full run in place.
import { execFileSync } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type Scope = 'full' | 'scoped';
export type TestScope = 'full' | 'data' | 'app';
export type Images = 'run' | 'skip';
export type PlanMode = 'split' | 'unsplit' | 'parity' | 'reuse';

/** All Playwright projects in apps/mobile/playwright.config.ts (full release matrix). */
export const ALL_E2E_PROJECTS: readonly string[] = [
  'phone-light',
  'phone-dark',
  'desktop-light',
  'desktop-dark',
  'chats-open',
  'chats-private',
];

/** Functional Playwright projects run on pull requests (omits dark-theme visual duplicates). */
export const PR_E2E_PROJECTS: readonly string[] = [
  'phone-light',
  'desktop-light',
  'chats-open',
  'chats-private',
];

export const DATA_UNIT_PROJECTS =
  '--project unit:pipeline --project unit:rules --project unit:ai --project unit:scripts --project unit:shared --project unit:api';
export const APP_UNIT_PROJECTS =
  '--project dom:mobile --project unit:mobile --project unit:api --project unit:worker --project unit:db --project unit:cards --project unit:scripts';
export const DATA_INTEGRATION_PROJECTS = '--project int:pipeline';
export const APP_INTEGRATION_PROJECTS = '--project int:api --project int:db --project int:worker';

/** Branches whose every push runs the full suite (D-1039). */
export const FULL_BRANCHES: readonly string[] = ['main', 'staging', 'production'];

/** A scheduled run tests the default branch in full, whatever its ref says (D-1039, D-1041). */
const FULL_EVENTS: readonly string[] = ['schedule'];

/** True when this run tests everything: a push of main, staging or production, or a schedule. */
function isFullRun(event: string, branch: string): boolean {
  return FULL_BRANCHES.includes(branch) || FULL_EVENTS.includes(event);
}

/** Prefixes a scoped change may touch: the data side and the documents (D-1039). */
export const SCOPED_PREFIXES: readonly string[] = [
  'pipeline/',
  'data/',
  'packages/rules/',
  'packages/ai/',
  'docs/',
];

/** Generated source-register files updated when data/sources.yaml changes. */
export const SCOPED_FILES: readonly string[] = [
  'packages/shared/src/freshness/source-cadences.ts',
  'packages/shared/src/legal/source-credits.ts',
  'packages/db/src/bundle/source-hosts.ts',
  'apps/api/assets/documents/en/credits.md',
];

const SCOPED_WORKFLOW = /^\.github\/workflows\/pipeline-[^/]+\.ya?ml$/;
const ROOT_DOCUMENT = /^[^/]+\.md$/;

/** Prefixes that only reach the app, server, db or docs, never the data pipeline. */
export const APP_ONLY_PREFIXES: readonly string[] = [
  'apps/mobile/',
  'apps/api/',
  'apps/worker/',
  'packages/db/',
  'packages/cards/',
  'docs/',
];

/** True when a changed path cannot affect the data pipeline or server packages. */
export function isAppOnlyPath(path: string): boolean {
  return APP_ONLY_PREFIXES.some((prefix) => path.startsWith(prefix)) || ROOT_DOCUMENT.test(path);
}

/** True when a changed path cannot reach the app's build, images or journeys. */
export function isScopedPath(path: string): boolean {
  return (
    SCOPED_FILES.includes(path) ||
    SCOPED_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    SCOPED_WORKFLOW.test(path) ||
    ROOT_DOCUMENT.test(path)
  );
}

/** Scoped when there is at least one change and every change is a scoped path. */
export function scopeOf(changed: readonly string[] | null): Scope {
  if (changed === null || changed.length === 0) {
    return 'full';
  }
  return changed.every(isScopedPath) ? 'scoped' : 'full';
}

/** Narrower test scope for branch runs: data-only, mobile-only, or full. */
export function testScopeOf(changed: readonly string[] | null): TestScope {
  if (changed === null || changed.length === 0) {
    return 'full';
  }
  if (changed.every(isScopedPath)) {
    return 'data';
  }
  if (changed.every(isAppOnlyPath)) {
    return 'app';
  }
  return 'full';
}

/**
 * What the images job builds and runs from (D-1041 item 2): the server packages, the packages
 * whose files the images copy (packages/cards' fonts), the image definitions, the install
 * inputs, and the job itself. apps/mobile is left out: the API image serves the web build, but
 * the web job builds that same bundle, and every push of main runs images.
 */
export const IMAGE_PREFIXES: readonly string[] = [
  'apps/api/',
  'apps/worker/',
  'packages/db/',
  'packages/shared/',
  'packages/ai/',
  'packages/cards/',
  'docker/',
  'patches/',
  'vendor/',
  '.github/actions/',
];

/** Single files the images job reads: the root package files, the build context and its scripts. */
export const IMAGE_FILES: readonly string[] = [
  '.github/workflows/ci.yml',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.dockerignore',
  'scripts/build-service.ts',
  'scripts/fetch-models.ts',
  'scripts/test-media.ts',
];

/** True when a changed path can change what the images job builds or runs. */
export function isImagePath(path: string): boolean {
  return IMAGE_FILES.includes(path) || IMAGE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/** Skip only when there is at least one change and none of them is an image input. */
export function imagesOf(changed: readonly string[] | null): Images {
  if (changed === null || changed.length === 0) {
    return 'run';
  }
  return changed.some(isImagePath) ? 'run' : 'skip';
}

export type PlanInput = {
  readonly event: string;
  readonly branch: string;
  /** The files the branch changes, or null when they could not be listed. */
  readonly changed: readonly string[] | null;
  readonly inputs: { readonly full: boolean; readonly split: boolean; readonly parity: boolean };
  /** An earlier green full run of this commit, or null. */
  readonly reuseRun: number | null;
};

export type PlanOutput = {
  readonly scope: Scope;
  readonly testScope: TestScope;
  readonly images: Images;
  readonly mode: PlanMode;
  readonly reuse: string;
  readonly unitShards: readonly number[];
  readonly unitProjects: string;
  readonly integrationShards: readonly number[];
  readonly integrationProjects: string;
  readonly e2eProjects: readonly string[];
  readonly reasons: string[];
};

function suitePlan(
  testScope: TestScope,
  fullMatrix: boolean,
): Pick<
  PlanOutput,
  'unitShards' | 'unitProjects' | 'integrationShards' | 'integrationProjects' | 'e2eProjects'
> {
  const e2eProjects = fullMatrix ? ALL_E2E_PROJECTS : PR_E2E_PROJECTS;
  if (testScope === 'data') {
    return {
      unitShards: [1, 2],
      unitProjects: DATA_UNIT_PROJECTS,
      integrationShards: [1],
      integrationProjects: DATA_INTEGRATION_PROJECTS,
      e2eProjects,
    };
  }
  if (testScope === 'app') {
    return {
      unitShards: [1, 2],
      unitProjects: APP_UNIT_PROJECTS,
      integrationShards: [1, 2],
      integrationProjects: APP_INTEGRATION_PROJECTS,
      e2eProjects,
    };
  }
  return {
    unitShards: [1, 2, 3, 4],
    unitProjects: '',
    integrationShards: [1, 2, 3],
    integrationProjects: '',
    e2eProjects,
  };
}

export function decide(input: PlanInput): PlanOutput {
  const reasons: string[] = [];
  let scope: Scope = 'full';
  let testScope: TestScope = 'full';
  let images: Images = 'run';
  let fullMatrix = true;
  if (FULL_EVENTS.includes(input.event)) {
    reasons.push(`a ${input.event} run always runs the full suite`);
  } else if (FULL_BRANCHES.includes(input.branch)) {
    reasons.push(`${input.branch} always runs the full suite`);
  } else if (input.inputs.full) {
    reasons.push('the dispatch asked for the full suite');
  } else if (input.changed === null) {
    reasons.push('the changed files could not be listed');
  } else {
    fullMatrix = false;
    scope = scopeOf(input.changed);
    testScope = testScopeOf(input.changed);
    const outside = input.changed.filter((path) => !isScopedPath(path));
    reasons.push(
      scope === 'scoped'
        ? `${String(input.changed.length)} changed files, all outside the app`
        : input.changed.length === 0
          ? 'no changed file against main'
          : `app-reaching change: ${outside.slice(0, 5).join(', ')}`,
    );
    if (testScope !== 'full') {
      reasons.push(`test scope narrowed to ${testScope}`);
    }
    images = imagesOf(input.changed);
    const touched = input.changed.filter(isImagePath);
    reasons.push(
      images === 'skip'
        ? 'images skipped: no server or image input changed'
        : input.changed.length === 0
          ? 'images run: no changed file against main'
          : `images run: ${touched.slice(0, 5).join(', ')}`,
    );
  }
  const reusable = input.event === 'push' && FULL_BRANCHES.includes(input.branch);
  if (reusable && input.reuseRun !== null) {
    reasons.push(`run ${String(input.reuseRun)} already passed in full on this commit`);
    return {
      scope: 'full',
      testScope: 'full',
      images: 'run',
      mode: 'reuse',
      reuse: String(input.reuseRun),
      ...suitePlan('full', true),
      reasons,
    };
  }
  const mode: PlanMode = input.inputs.parity ? 'parity' : input.inputs.split ? 'split' : 'unsplit';
  return {
    scope,
    testScope,
    images,
    mode,
    reuse: '',
    ...suitePlan(testScope, fullMatrix),
    reasons,
  };
}

// ---------------------------------------------------------------------------------------------
// Reuse of an earlier green run (D-1038 item 2)

/** The jobs an earlier run must have passed, none skipped, for its verdict to stand. */
export const FULL_RUN_JOBS: readonly string[] = [
  'static',
  'unit',
  'integration',
  'web',
  'images',
  'e2e',
  'audit',
  'secrets',
  'verdict',
];

export type RunSummary = {
  readonly id: number;
  readonly event: string;
  readonly headSha: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly repository: string;
  readonly path: string;
};

export type JobSummary = { readonly name: string; readonly conclusion: string | null };

/** Why a run cannot stand for this commit, or null when it can. */
export function runProblem(
  run: RunSummary,
  wanted: { sha: string; repository: string; currentRunId: string },
): string | null {
  if (String(run.id) === wanted.currentRunId) {
    return 'it is this run';
  }
  if (run.event !== 'push' && run.event !== 'workflow_dispatch') {
    return `its event is ${run.event}`;
  }
  if (run.headSha !== wanted.sha) {
    return 'it is for another commit';
  }
  if (run.repository !== wanted.repository) {
    return 'it ran in another repository';
  }
  if (run.path !== '.github/workflows/ci.yml') {
    return `it ran ${run.path}`;
  }
  if (run.status !== 'completed' || run.conclusion !== 'success') {
    return `it is ${run.status}:${String(run.conclusion)}`;
  }
  return null;
}

/** The jobs of FULL_RUN_JOBS without a success, or an empty list. */
export function missingJobs(jobs: readonly JobSummary[]): string[] {
  return FULL_RUN_JOBS.filter(
    (name) => !jobs.some((job) => job.name === name && job.conclusion === 'success'),
  );
}

type Loose = Record<string, unknown>;

function isLoose(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function readRuns(body: unknown): RunSummary[] {
  const runs = isLoose(body) && Array.isArray(body.workflow_runs) ? body.workflow_runs : [];
  return runs.filter(isLoose).map((run) => ({
    id: typeof run.id === 'number' ? run.id : -1,
    event: text(run.event),
    headSha: text(run.head_sha),
    status: text(run.status),
    conclusion: typeof run.conclusion === 'string' ? run.conclusion : null,
    repository: isLoose(run.head_repository) ? text(run.head_repository.full_name) : '',
    path: text(run.path),
  }));
}

export function readJobs(body: unknown): JobSummary[] {
  const jobs = isLoose(body) && Array.isArray(body.jobs) ? body.jobs : [];
  return jobs.filter(isLoose).map((job) => ({
    name: text(job.name),
    conclusion: typeof job.conclusion === 'string' ? job.conclusion : null,
  }));
}

export type FetchJson = (url: string) => Promise<unknown>;

/** The newest earlier run of ci.yml that passed every job on this commit, with notes on the rest. */
export async function findReusableRun(options: {
  fetchJson: FetchJson;
  api: string;
  repository: string;
  sha: string;
  currentRunId: string;
}): Promise<{ run: number | null; notes: string[] }> {
  const notes: string[] = [];
  const base = `${options.api}/repos/${options.repository}/actions`;
  try {
    const listed = readRuns(
      await options.fetchJson(
        `${base}/workflows/ci.yml/runs?head_sha=${options.sha}&status=success&per_page=50`,
      ),
    ).sort((a, b) => b.id - a.id);
    for (const run of listed) {
      const problem = runProblem(run, options);
      if (problem !== null) {
        notes.push(`run ${String(run.id)}: ${problem}`);
        continue;
      }
      const jobs = readJobs(
        await options.fetchJson(`${base}/runs/${String(run.id)}/jobs?filter=latest&per_page=100`),
      );
      const missing = missingJobs(jobs);
      if (missing.length > 0) {
        notes.push(`run ${String(run.id)}: no green ${missing.join(', ')}`);
        continue;
      }
      return { run: run.id, notes };
    }
    notes.push('no earlier green full run of this commit');
  } catch (error) {
    notes.push(`the run lookup failed (${error instanceof Error ? error.message : 'unknown'})`);
  }
  return { run: null, notes };
}

function githubFetch(token: string): FetchJson {
  return async (url) => {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'ci-plan',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!response.ok) {
      throw new Error(`GitHub answered ${String(response.status)}`);
    }
    const body: unknown = await response.json();
    return body;
  };
}

// ---------------------------------------------------------------------------------------------
// Main

function git(args: readonly string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function hasSecondParent(run: (args: readonly string[]) => string): boolean {
  try {
    return run(['rev-parse', '--verify', '--quiet', 'HEAD^2']).trim() !== '';
  } catch {
    return false;
  }
}

/**
 * The files HEAD changes against its base, renames listed as both sides.
 * On `pull_request` events, GitHub checks out a synthetic merge commit whose first parent
 * (`HEAD^1`) is the exact base commit merged and whose second parent (`HEAD^2`) is the PR tip.
 * Diffing `HEAD^1..HEAD` avoids pulling in unrelated `main` commits when `main` moves ahead of
 * `PR_BASE_SHA`; non-merge checkouts fall back to `merge-base(base, HEAD)..HEAD`.
 */
export function changedFiles(
  base: string,
  run: (args: readonly string[]) => string = git,
  event = '',
): string[] | null {
  try {
    let diffBase: string;
    if (event === 'pull_request' && hasSecondParent(run)) {
      diffBase = 'HEAD^1';
    } else {
      if (base === '') {
        return null;
      }
      diffBase = run(['merge-base', base, 'HEAD']).trim();
      if (diffBase === '') {
        return null;
      }
    }
    return run(['diff', '--name-only', '--no-renames', diffBase, 'HEAD'])
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
  } catch {
    return null;
  }
}

const truthy = (value: string | undefined): boolean => value === 'true';

async function main(env: NodeJS.ProcessEnv): Promise<number> {
  const event = env.EVENT_NAME ?? '';
  const branch = env.REF_NAME ?? '';
  const sha = env.SHA ?? '';
  const inputs = {
    full: truthy(env.INPUT_FULL),
    split: env.INPUT_SPLIT !== 'false',
    parity: truthy(env.INPUT_PARITY),
  };
  let changed: string[] | null = null;
  if (!isFullRun(event, branch) && !inputs.full) {
    const base = event === 'pull_request' ? (env.PR_BASE_SHA ?? '') : 'origin/main';
    changed = changedFiles(base, git, event);
  }
  let reuseRun: number | null = null;
  const notes: string[] = [];
  if (event === 'push' && FULL_BRANCHES.includes(branch) && sha !== '') {
    const found = await findReusableRun({
      fetchJson: githubFetch(env.GH_TOKEN ?? ''),
      api: env.API_URL ?? 'https://api.github.com',
      repository: env.REPOSITORY ?? '',
      sha,
      currentRunId: env.RUN_ID ?? '',
    });
    reuseRun = found.run;
    notes.push(...found.notes);
  }
  const plan = decide({ event, branch, changed, inputs, reuseRun });
  for (const line of [...plan.reasons, ...notes]) {
    console.log(`plan: ${line}`);
  }
  console.log(
    `plan: scope ${plan.scope}, testScope ${plan.testScope}, images ${plan.images}, mode ${plan.mode}${plan.reuse === '' ? '' : `, reuse run ${plan.reuse}`}`,
  );
  const output = env.GITHUB_OUTPUT;
  if (output !== undefined && output !== '') {
    appendFileSync(
      output,
      [
        `scope=${plan.scope}`,
        `test_scope=${plan.testScope}`,
        `images=${plan.images}`,
        `mode=${plan.mode}`,
        `reuse=${plan.reuse}`,
        `unit_shards=${JSON.stringify(plan.unitShards)}`,
        `unit_count=${String(plan.unitShards.length)}`,
        `unit_projects=${plan.unitProjects}`,
        `integration_shards=${JSON.stringify(plan.integrationShards)}`,
        `integration_count=${String(plan.integrationShards.length)}`,
        `integration_projects=${plan.integrationProjects}`,
        `e2e_projects=${JSON.stringify(plan.e2eProjects)}`,
        '',
      ].join('\n'),
    );
  }
  return 0;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.env);
}
