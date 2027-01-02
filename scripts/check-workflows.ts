// Checks every workflow under .github/workflows/ and every composite action under .github/actions/
// against the rules for a public repository's CI (CTL-25; D-114, D-115), and that eas.yml and
// apps/mobile/eas.json agree on the build profiles (rule eas-profiles) and that no build is asked for
// outside the release plan (rule eas-plan):
//   pnpm exec tsx scripts/check-workflows.ts
// Prints one line per violation and exits 1, or prints the number of files checked and exits 0.
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { repoRoot } from './lib/repo-root.ts';

export type Violation = { file: string; rule: string; message: string };

type YamlMap = Record<string, unknown>;

const RUNNER = 'ubuntu-24.04';
/** The jobs that run every few minutes and do next to nothing: they take GitHub's smallest machine. */
const SLIM_RUNNER = 'ubuntu-slim';
const SLIM_JOBS: ReadonlySet<string> = new Set(['engine-valve.yml#valve']);
/** The one job that needs Xcode. */
const MAC_RUNNER = 'macos-26';
const MAC_JOBS: ReadonlySet<string> = new Set(['phone-apps.yml#ios']);
const SHA_PIN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\/[^@\s]+)?@[0-9a-f]{40}$/;
const DOCKER_PIN = /^docker:\/\/[^@\s]+@sha256:[0-9a-f]{64}$/;
const VERSION_COMMENT = /#\s*v\d+(\.\d+)*\b/;
const RAW_USES = /^\s*(?:-\s+)?uses:\s*(['"]?)([^'"\s#]+)\1\s*(#.*)?$/;
const SECRET_REFERENCE = /\bsecrets\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_]*)|\[)/g;
const EXPRESSION = /\$\{\{([\s\S]*?)\}\}/g;
// The whole `secrets` context inside an expression, such as `toJSON(secrets)`.
const WHOLE_SECRETS = /\bsecrets\b(?!\s*[.[])/;

// The job's own GITHUB_TOKEN, read through the github context rather than secrets.
const GITHUB_TOKEN_EXPRESSION = /\$\{\{[^}]*\bgithub\.token\b[^}]*\}\}/;

/** The jobs every run of ci.yml reports, which the verdict job gathers (D-102, D-1038). */
export const CI_REQUIRED_JOBS: readonly string[] = [
  'static',
  'unit',
  'integration',
  'web',
  'images',
  'e2e',
  'audit',
  'secrets',
];

/** The aggregating jobs of ci.yml and the shard and unsplit jobs each must need (D-1038). */
const CI_AGGREGATES: Readonly<Record<string, readonly string[]>> = {
  unit: ['plan', 'unit-shard', 'unit-full'],
  integration: ['plan', 'integration-shard', 'integration-full'],
};

/** Job permission keys a job may raise, with the values each may take. */
const JOB_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  contents: ['read'],
  'pull-requests': ['read', 'write'],
  actions: ['read', 'write'],
};

function isMap(value: unknown): value is YamlMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses YAML 1.2, so the key `on` stays a string. */
function parseYaml(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: parse(text) as unknown };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? (error.message.split('\n')[0] ?? '') : '' };
  }
}

/** The minutes, 0 to 59, a cron minute field fires at, sorted. Throws on a field it cannot read. */
export function cronMinutes(field: string): number[] {
  const minutes = new Set<number>();
  const number = (text: string): number => {
    if (!/^\d{1,2}$/.test(text)) {
      throw new Error(`cron minute field "${field}" is not readable`);
    }
    const value = Number(text);
    if (value > 59) {
      throw new Error(`cron minute field "${field}" names minute ${text}`);
    }
    return value;
  };
  for (const part of field.split(',')) {
    const [range = '', stepText, extra] = part.split('/');
    if (extra !== undefined) {
      throw new Error(`cron minute field "${field}" is not readable`);
    }
    const step = stepText === undefined ? 1 : number(stepText);
    if (step === 0) {
      throw new Error(`cron minute field "${field}" has a step of 0`);
    }
    let start: number;
    let end: number;
    if (range === '*') {
      start = 0;
      end = 59;
    } else if (range.includes('-')) {
      const [from = '', to = ''] = range.split('-');
      start = number(from);
      end = number(to);
      if (start > end) {
        throw new Error(`cron minute field "${field}" has a reversed range`);
      }
    } else {
      start = number(range);
      end = stepText === undefined ? start : 59;
    }
    for (let minute = start; minute <= end; minute += step) {
      minutes.add(minute);
    }
  }
  return [...minutes].sort((a, b) => a - b);
}

/** The trigger names of a workflow's `on`, in any of its three forms. */
function triggerNames(on: unknown): string[] {
  if (typeof on === 'string') {
    return [on];
  }
  if (Array.isArray(on)) {
    return on.filter((entry): entry is string => typeof entry === 'string');
  }
  if (isMap(on)) {
    return Object.keys(on);
  }
  return [];
}

/** Every `uses:` value of a list of steps. */
function stepUses(steps: unknown): string[] {
  if (!Array.isArray(steps)) {
    return [];
  }
  return steps.flatMap((step) => (isMap(step) && typeof step.uses === 'string' ? [step.uses] : []));
}

/** Pin violations for the given `uses:` values, with the version comment read from the raw text. */
function pinViolations(file: string, text: string, uses: readonly string[]): Violation[] {
  const violations: Violation[] = [];
  const rawLines = text.split('\n').flatMap((line) => {
    const match = RAW_USES.exec(line);
    return match === null ? [] : [{ value: match[2] ?? '', comment: match[3] ?? '' }];
  });
  for (const value of new Set(uses)) {
    if (value.startsWith('./')) {
      continue;
    }
    if (value.startsWith('docker://')) {
      if (!DOCKER_PIN.test(value)) {
        violations.push({ file, rule: 'pin', message: `${value} is not pinned by sha256 digest` });
      }
      continue;
    }
    if (!SHA_PIN.test(value)) {
      violations.push({ file, rule: 'pin', message: `${value} is not pinned to a commit SHA` });
      continue;
    }
    const lines = rawLines.filter((line) => line.value === value);
    if (lines.length === 0 || lines.some((line) => !VERSION_COMMENT.test(line.comment))) {
      violations.push({ file, rule: 'pin', message: `${value} has no "# v<version>" comment` });
    }
  }
  return violations;
}

/**
 * The secret names a value's text references: `secrets.NAME` gives NAME, `secrets[...]` gives `[`,
 * and the whole `secrets` context inside an expression gives `*`.
 */
function secretNames(value: unknown): string[] {
  const text = value === undefined ? '' : JSON.stringify(value);
  const names = [...text.matchAll(SECRET_REFERENCE)].map((match) => match[1] ?? '[');
  for (const expression of text.matchAll(EXPRESSION)) {
    if (WHOLE_SECRETS.test(expression[1] ?? '')) {
      names.push('*');
    }
  }
  return names;
}

/** The secrets a job is given: its own text, a job-level `secrets:` key, and the workflow's `env`. */
function jobSecrets(job: YamlMap, workflowSecrets: readonly string[]): string[] {
  const names = [...secretNames(job), ...workflowSecrets];
  if (job.secrets !== undefined) {
    names.push('*'); // `secrets: inherit` or a map handed to a called workflow
  }
  return names;
}

const MIGRATION_BUILD = /\bbuild:(?:api|worker|services)\b|@citizenrun\/db\s+(?:run\s+)?build\b/g;

/**
 * How often a text's commands build the migration tool: every service script of the root
 * package.json builds it first, so that each service builds on its own.
 */
export function migrationBuilds(text: string): number {
  return [...text.matchAll(MIGRATION_BUILD)].length;
}

function checkJob(
  file: string,
  id: string,
  job: unknown,
  isCi: boolean,
  workflowSecrets: readonly string[],
): Violation[] {
  const violations: Violation[] = [];
  const add = (rule: string, message: string): void => {
    violations.push({ file, rule, message: `job ${id}: ${message}` });
  };
  if (!isMap(job)) {
    add('parse', 'is not a map');
    return violations;
  }
  const own = `${basename(file)}#${id}`;
  const runner = SLIM_JOBS.has(own) ? SLIM_RUNNER : MAC_JOBS.has(own) ? MAC_RUNNER : RUNNER;
  if (job['runs-on'] !== runner) {
    add('runner', `runs-on must be exactly ${runner}`);
  }
  const timeout = job['timeout-minutes'];
  if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout <= 0) {
    add('timeout', 'timeout-minutes must be a positive integer');
  }
  const permissions = job.permissions;
  if (permissions !== undefined) {
    if (!isMap(permissions)) {
      add('job-permissions', 'permissions must be a map of contents, pull-requests or actions');
    } else {
      for (const [key, value] of Object.entries(permissions)) {
        const allowed = JOB_PERMISSIONS[key];
        if (allowed === undefined || typeof value !== 'string' || !allowed.includes(value)) {
          add('job-permissions', `permission ${key}: ${String(value)} is not allowed`);
        }
      }
    }
  }
  const commands = (Array.isArray(job.steps) ? job.steps : []).flatMap((step) =>
    isMap(step) && typeof step.run === 'string' ? [step.run] : [],
  );
  if (migrationBuilds(commands.join('\n')) > 1) {
    add('service-builds', 'builds the migration tool more than once; use pnpm build:services');
  }
  const secrets = jobSecrets(job, workflowSecrets);
  const environment = job.environment;
  if (
    secrets.some((name) => name !== 'GITHUB_TOKEN') &&
    (environment === undefined || environment === null || environment === '')
  ) {
    add('secrets', 'references a secret but declares no environment');
  }
  if (isCi && secrets.length > 0) {
    add('ci-secrets', 'ci.yml may use no secret');
  }
  return violations;
}

const DISPATCH_GUARD = "${{ (github.event_name == 'workflow_dispatch' && ";

/** True when `text` holds `||` outside every pair of parentheses. */
function hasTopLevelOr(text: string): boolean {
  let depth = 0;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth < 0) {
        return true;
      }
    } else if (char === '|' && text[at + 1] === '|' && depth === 0) {
      return true;
    }
  }
  return depth !== 0;
}

/**
 * A scheduled workflow's group: its name, or one expression that sends a dispatch for named states
 * to a group of its own state list and everything else to the name,
 * `${{ (github.event_name == 'workflow_dispatch' && <condition>) && format('<name>-{0}', inputs.states) || '<name>' }}`.
 * Either way a scheduled run is in the workflow's own group.
 */
export function isOwnGroup(group: unknown, name: string): boolean {
  if (group === name) {
    return true;
  }
  if (typeof group !== 'string') {
    return false;
  }
  const tail = `) && format('${name}-{0}', inputs.states) || '${name}' }}`;
  if (!group.startsWith(DISPATCH_GUARD) || !group.endsWith(tail)) {
    return false;
  }
  const condition = group.slice(DISPATCH_GUARD.length, group.length - tail.length);
  return condition.trim() !== '' && !/[{}]/.test(condition) && !hasTopLevelOr(condition);
}

function checkSchedule(file: string, workflow: YamlMap, on: YamlMap): Violation[] {
  const violations: Violation[] = [];
  const add = (message: string): void => {
    violations.push({ file, rule: 'schedule', message });
  };
  if (!('workflow_dispatch' in on)) {
    add('a scheduled workflow also needs workflow_dispatch');
  }
  if ('push' in on) {
    add('a scheduled workflow has no push trigger');
  }
  const schedule = on.schedule;
  const entries = Array.isArray(schedule) ? schedule : [];
  if (entries.length === 0) {
    add('schedule must be a list of cron entries');
  }
  for (const entry of entries) {
    const cron = isMap(entry) ? entry.cron : undefined;
    if (typeof cron !== 'string') {
      add('every schedule entry needs a cron string');
      continue;
    }
    const minuteField = cron.trim().split(/\s+/)[0] ?? '';
    try {
      if (cronMinutes(minuteField).includes(0)) {
        add(`cron "${cron}" can fire at minute 0`);
      }
    } catch (error) {
      add(error instanceof Error ? error.message : `cron "${cron}" is not readable`);
    }
  }
  const concurrency = workflow.concurrency;
  if (
    !isMap(concurrency) ||
    typeof workflow.name !== 'string' ||
    !isOwnGroup(concurrency.group, workflow.name)
  ) {
    add(`concurrency.group must be the workflow's name (${String(workflow.name)})`);
  }
  if (!isMap(concurrency) || concurrency['cancel-in-progress'] !== false) {
    add('concurrency.cancel-in-progress must be false');
  }
  return violations;
}

function needsOf(job: unknown): string[] {
  const needs = isMap(job) ? job.needs : undefined;
  if (typeof needs === 'string') {
    return [needs];
  }
  return Array.isArray(needs)
    ? needs.filter((name): name is string => typeof name === 'string')
    : [];
}

/**
 * ci.yml's token rule (D-1038): a job that reads the job token through `github.token` holds read
 * permissions only, and the workflow env never holds it.
 */
function checkCiToken(file: string, workflow: YamlMap, jobs: YamlMap): Violation[] {
  const violations: Violation[] = [];
  const add = (message: string): void => {
    violations.push({ file, rule: 'ci-token', message });
  };
  if (GITHUB_TOKEN_EXPRESSION.test(JSON.stringify(workflow.env ?? null))) {
    add('the workflow env may not hold github.token');
  }
  for (const [id, job] of Object.entries(jobs)) {
    if (!GITHUB_TOKEN_EXPRESSION.test(JSON.stringify(job))) {
      continue;
    }
    const permissions = isMap(job) ? job.permissions : undefined;
    const readOnly =
      isMap(permissions) &&
      Object.keys(permissions).length > 0 &&
      Object.values(permissions).every((value) => value === 'read');
    if (!readOnly) {
      add(`job ${id}: reads github.token without read-only permissions`);
    }
  }
  return violations;
}

/**
 * ci.yml's job set (D-102, D-1038): every required job, the aggregating `unit` and `integration`
 * jobs over their shard and unsplit jobs, and a `verdict` job over the plan and every required
 * job, the aggregates and the verdict running whatever the jobs they need ended with.
 */
export function checkCiJobs(file: string, text: string): Violation[] {
  const parsed = parseYaml(text);
  const workflow = parsed.ok ? parsed.value : null;
  const jobs = isMap(workflow) && isMap(workflow.jobs) ? workflow.jobs : null;
  if (jobs === null) {
    return [{ file, rule: 'ci-required', message: 'ci.yml has no jobs map' }];
  }
  const violations: Violation[] = [];
  const add = (rule: string, message: string): void => {
    violations.push({ file, rule, message });
  };
  for (const name of [...CI_REQUIRED_JOBS, 'plan', 'verdict']) {
    if (!(name in jobs)) {
      add('ci-required', `job ${name} is missing`);
    }
  }
  for (const [name, wanted] of Object.entries(CI_AGGREGATES)) {
    const job = jobs[name];
    if (!(name in jobs)) {
      continue;
    }
    const missing = wanted.filter((need) => !needsOf(job).includes(need));
    if (missing.length > 0) {
      add('ci-required', `job ${name} does not need ${missing.join(', ')}`);
    }
    if (!isMap(job) || job.if !== 'always()') {
      add('ci-required', `job ${name} must run with if: always()`);
    }
  }
  const verdict = jobs.verdict;
  if (verdict !== undefined) {
    const missing = [...CI_REQUIRED_JOBS, 'plan'].filter(
      (need) => !needsOf(verdict).includes(need),
    );
    if (missing.length > 0) {
      add('ci-required', `job verdict does not need ${missing.join(', ')}`);
    }
    if (!isMap(verdict) || verdict.if !== 'always()') {
      add('ci-required', 'job verdict must run with if: always()');
    }
  }
  return violations;
}

/** Every rule a workflow file breaks. */
export function checkWorkflowText(file: string, text: string): Violation[] {
  const parsed = parseYaml(text);
  if (!parsed.ok) {
    return [{ file, rule: 'parse', message: `does not parse: ${parsed.error}` }];
  }
  const workflow = parsed.value;
  if (!isMap(workflow)) {
    return [{ file, rule: 'parse', message: 'is not a map' }];
  }
  const missing = ['name', 'on', 'jobs'].filter((key) => workflow[key] === undefined);
  if (missing.length > 0 || !isMap(workflow.jobs)) {
    return [
      {
        file,
        rule: 'parse',
        message: missing.length > 0 ? `lacks ${missing.join(', ')}` : 'jobs is not a map',
      },
    ];
  }
  const violations: Violation[] = [];
  const permissions = workflow.permissions;
  if (
    !isMap(permissions) ||
    Object.keys(permissions).length !== 1 ||
    permissions.contents !== 'read'
  ) {
    violations.push({
      file,
      rule: 'permissions',
      message: 'top-level permissions must be exactly { contents: read }',
    });
  }
  const triggers = triggerNames(workflow.on);
  if (triggers.includes('pull_request_target')) {
    violations.push({ file, rule: 'trigger', message: 'pull_request_target is not allowed' });
  }
  if (triggers.includes('schedule')) {
    const on = isMap(workflow.on) ? workflow.on : {};
    violations.push(...checkSchedule(file, workflow, on));
  }
  const isCi = basename(file) === 'ci.yml';
  // The workflow's own `env` reaches every job.
  const workflowSecrets = secretNames(workflow.env);
  const uses: string[] = [];
  for (const [id, job] of Object.entries(workflow.jobs)) {
    violations.push(...checkJob(file, id, job, isCi, workflowSecrets));
    if (isMap(job)) {
      uses.push(...stepUses(job.steps));
      if (typeof job.uses === 'string') {
        uses.push(job.uses);
      }
    }
  }
  violations.push(...pinViolations(file, text, uses));
  violations.push(...checkEasToken(file, workflow));
  if (isCi) {
    violations.push(...checkCiToken(file, workflow, workflow.jobs));
  }
  return violations;
}

/** Every rule a composite action file breaks. */
export function checkActionText(file: string, text: string): Violation[] {
  const parsed = parseYaml(text);
  if (!parsed.ok) {
    return [{ file, rule: 'parse', message: `does not parse: ${parsed.error}` }];
  }
  const action = parsed.value;
  if (!isMap(action) || !isMap(action.runs)) {
    return [{ file, rule: 'parse', message: 'lacks runs' }];
  }
  return [
    ...pinViolations(file, text, stepUses(action.runs.steps)),
    ...checkEasToken(file, action),
  ];
}

export const EAS_WORKFLOW_FILE = '.github/workflows/eas.yml';
export const EAS_JSON_FILE = 'apps/mobile/eas.json';

/** The `profile` options of eas.yml's `workflow_dispatch`, in order (01 section 12.3). */
export const EAS_DISPATCH_PROFILES = [
  'development',
  'preview',
  'production',
  'closed-test',
] as const;

/** The `closed-test` build profile of eas.json, exactly (01 section 10.2). */
export const CLOSED_TEST_PROFILE = {
  extends: 'base',
  channel: 'closed-test',
  environment: 'production',
  autoIncrement: true,
  env: { APP_VARIANT: 'production', API_VARIANT: 'staging' },
  android: { buildType: 'app-bundle' },
} as const;

const PLAN_COMMAND = 'node scripts/release/plan-build.ts';
const PLAN_ENVIRONMENT = '${{ needs.plan.outputs.environment }}';
// A condition with one of these runs a job although a job it needs was refused.
const RUNS_ANYWAY = /\b(?:always|cancelled|failure)\s*\(/;
// The two commands that may talk to the build service, both in eas.yml.
const ORDER_COMMAND = 'node ../../scripts/release/build-status.ts order';
const OUTCOME_COMMAND = 'node ../../scripts/release/build-status.ts outcome';
// The condition of the job that waits for the builds: it also runs when only some were taken.
const AFTER_BUILDS = "${{ !cancelled() && needs.build.outputs.builds != '' }}";
const EAS_TOKEN = 'EXPO_TOKEN';
const EAS_TOKEN_VALUE = '${{ secrets.EXPO_TOKEN }}';
// A secret whose name is not written out.
const UNNAMED_SECRET = /\bsecrets\s*\[\s*[^'\s]/;
// The build tool as a command, by any path and with or without a version.
const EAS_COMMAND = /(?:^|[\s;&|("'`/=])eas(?:-cli)?(?:@[^\s"'`]+)?(?=[\s"'`;&|)\\]|$)/;

/**
 * The first key path at which `actual` differs from `expected`: a missing or different key in
 * `expected`'s order, then a key `expected` lacks. Null when they are deeply equal.
 */
function firstDifference(expected: unknown, actual: unknown, path: string): string | null {
  if (!isMap(expected)) {
    return Object.is(expected, actual) ? null : path;
  }
  if (!isMap(actual)) {
    return path;
  }
  const at = (key: string): string => (path === '' ? key : `${path}.${key}`);
  for (const [key, value] of Object.entries(expected)) {
    if (!(key in actual)) {
      return at(key);
    }
    const difference = firstDifference(value, actual[key], at(key));
    if (difference !== null) {
      return difference;
    }
  }
  const extra = Object.keys(actual).find((key) => !(key in expected));
  return extra === undefined ? null : at(extra);
}

function stepsOf(job: unknown): YamlMap[] {
  return isMap(job) && Array.isArray(job.steps) ? job.steps.filter((step) => isMap(step)) : [];
}

/**
 * The rule `eas-token`: the build service's token is in the environment of the two steps of eas.yml
 * that talk to it and nowhere else, and no workflow or action calls the build tool itself. The step
 * that orders builds is held by `checkEasPlan`.
 */
function checkEasToken(file: string, root: YamlMap): Violation[] {
  const violations: Violation[] = [];
  const add = (message: string): void => {
    violations.push({ file, rule: 'eas-token', message });
  };
  const isEasWorkflow = file === EAS_WORKFLOW_FILE;
  const walk = (value: unknown, key: string): void => {
    if (typeof value === 'string') {
      if (value.includes(EAS_TOKEN)) {
        add(`${EAS_TOKEN} is for the two steps of eas.yml that talk to the build service`);
      }
      if (key !== 'name' && key !== 'description' && EAS_COMMAND.test(value)) {
        add(`the build tool is called outside ${ORDER_COMMAND}`);
      }
    } else if (Array.isArray(value)) {
      for (const entry of value) {
        walk(entry, key);
      }
    } else if (isMap(value)) {
      const isOwnStep = value.run === ORDER_COMMAND || value.run === OUTCOME_COMMAND;
      for (const [name, entry] of Object.entries(value)) {
        if (name === EAS_TOKEN) {
          add(`${EAS_TOKEN} is for the two steps of eas.yml that talk to the build service`);
        }
        if (isEasWorkflow && isOwnStep && name === 'env' && isMap(entry)) {
          const { [EAS_TOKEN]: token, ...others } = entry;
          if (token !== EAS_TOKEN_VALUE) {
            add(`a step that talks to the build service takes ${EAS_TOKEN} from the secret`);
          }
          walk(others, name);
        } else {
          walk(entry, name);
        }
      }
    }
  };
  walk(root, '');
  if (secretNames(root).includes('*') || UNNAMED_SECRET.test(JSON.stringify(root))) {
    add('all secrets at once would include the token of the build service');
  }
  return violations;
}

/**
 * The rule `eas-plan`: eas.yml's job `plan` runs the release plan with no environment and no secret;
 * every other job needs it, takes its environment from it and cannot run after a refusal; and one
 * step orders the builds, with the profile, the platform and the commit of the plan, after planning
 * once more and with no condition of its own.
 */
export function checkEasPlan(workflowText: string): Violation[] {
  const violations: Violation[] = [];
  const add = (message: string): void => {
    violations.push({ file: EAS_WORKFLOW_FILE, rule: 'eas-plan', message });
  };
  const parsed = parseYaml(workflowText);
  const workflow = parsed.ok && isMap(parsed.value) ? parsed.value : {};
  const jobs = isMap(workflow.jobs) ? workflow.jobs : {};
  const isPlanStep = (step: YamlMap): boolean =>
    step.run === PLAN_COMMAND && step['continue-on-error'] === undefined && step.if === undefined;

  const plan = jobs.plan;
  if (!isMap(plan) || !stepsOf(plan).some(isPlanStep)) {
    add(`no job plan runs "${PLAN_COMMAND}"`);
  } else {
    if (plan.environment !== undefined || secretNames(plan).length > 0) {
      add('job plan may have no environment and no secret');
    }
    if (plan['continue-on-error'] !== undefined) {
      add('job plan may not go on after an error');
    }
  }
  if (secretNames(workflow.env).length > 0) {
    add('the workflow env may hold no secret');
  }
  let ordering = 0;
  for (const [id, job] of Object.entries(jobs)) {
    if (id === 'plan' || !isMap(job)) {
      continue;
    }
    if (!needsOf(job).includes('plan')) {
      add(`job ${id} does not need plan`);
    }
    const steps = stepsOf(job);
    const orders = steps.some((step) => step.run === ORDER_COMMAND);
    // The job that waits may go on after a failed order: a refused plan leaves it no builds.
    const waits = !orders && job.if === AFTER_BUILDS && needsOf(job).includes('build');
    if (typeof job.if === 'string' && RUNS_ANYWAY.test(job.if) && !waits) {
      add(`job ${id} can run after a refusal`);
    }
    if (job.environment !== undefined && job.environment !== PLAN_ENVIRONMENT) {
      add(`job ${id} does not take its environment from the plan`);
    }
    const planned = steps.findIndex(isPlanStep);
    for (const [at, step] of steps.entries()) {
      if (step.run !== ORDER_COMMAND) {
        continue;
      }
      ordering += 1;
      if (planned === -1 || planned > at) {
        add(`job ${id} asks for a build without planning it once more`);
      }
      if (step.if !== undefined || step['continue-on-error'] !== undefined) {
        add(`job ${id} asks for a build under a condition of its own`);
      }
      const env = isMap(step.env) ? step.env : {};
      if (
        env.PROFILE !== '${{ needs.plan.outputs.profile }}' ||
        env.PLATFORM !== '${{ needs.plan.outputs.platform }}' ||
        env.COMMIT !== '${{ needs.plan.outputs.commit }}'
      ) {
        add(`job ${id} asks for a build other than the planned one`);
      }
    }
  }
  if (ordering !== 1) {
    add(`exactly one step runs "${ORDER_COMMAND}"`);
  }
  return violations;
}

/**
 * The rule `eas-profiles`: eas.yml dispatches exactly the build profiles it should, and eas.json has
 * a profile for every dispatch option with `closed-test` exactly as the contract writes it.
 */
export function checkEasProfiles(workflowText: string, easJsonText: string): Violation[] {
  const violations: Violation[] = [];
  const add = (file: string, message: string): void => {
    violations.push({ file, rule: 'eas-profiles', message });
  };

  let options: string[] = [];
  const parsedWorkflow = parseYaml(workflowText);
  if (!parsedWorkflow.ok || !isMap(parsedWorkflow.value)) {
    add(
      EAS_WORKFLOW_FILE,
      `does not parse: ${parsedWorkflow.ok ? 'is not a map' : parsedWorkflow.error}`,
    );
  } else {
    const workflow = parsedWorkflow.value;
    const on = isMap(workflow.on) ? workflow.on : {};
    const dispatch = isMap(on.workflow_dispatch) ? on.workflow_dispatch : {};
    const inputs = isMap(dispatch.inputs) ? dispatch.inputs : {};
    const profile = isMap(inputs.profile) ? inputs.profile : {};
    const raw = profile.options;
    options = Array.isArray(raw)
      ? raw.filter((entry): entry is string => typeof entry === 'string')
      : [];
    const exact =
      Array.isArray(raw) &&
      raw.length === EAS_DISPATCH_PROFILES.length &&
      EAS_DISPATCH_PROFILES.every((name, index) => raw[index] === name);
    if (!exact) {
      add(
        EAS_WORKFLOW_FILE,
        `workflow_dispatch profile options must be exactly ${EAS_DISPATCH_PROFILES.join(', ')}`,
      );
    }
  }

  let easJson: unknown;
  try {
    easJson = JSON.parse(easJsonText) as unknown;
  } catch (error) {
    add(
      EAS_JSON_FILE,
      `does not parse: ${error instanceof Error ? error.message : 'invalid JSON'}`,
    );
    return violations;
  }
  const build = isMap(easJson) && isMap(easJson.build) ? easJson.build : null;
  if (build === null) {
    add(EAS_JSON_FILE, 'has no build map');
    return violations;
  }
  for (const name of new Set<string>([...options, ...EAS_DISPATCH_PROFILES])) {
    if (!(name in build)) {
      add(EAS_JSON_FILE, `build has no profile ${name} for the dispatch option`);
    }
  }
  if ('closed-test' in build) {
    const difference = firstDifference(CLOSED_TEST_PROFILE, build['closed-test'], '');
    if (difference !== null) {
      add(
        EAS_JSON_FILE,
        `build closed-test differs from the contract at ${difference === '' ? 'the profile itself' : difference}`,
      );
    }
  }
  return violations;
}

export const PERF_WORKFLOW_FILE = '.github/workflows/perf.yml';

/**
 * The rule `perf-dispatch`: perf.yml's measurements are dispatched one at a time, each with its
 * own inputs alone. No input is required, the `run` choice defaults to `none`, and the `media`
 * job runs only while `run` is `none`, so a media dispatch never starts a second measurement.
 */
export function checkPerfDispatch(workflowText: string): Violation[] {
  const violations: Violation[] = [];
  const add = (message: string): void => {
    violations.push({ file: PERF_WORKFLOW_FILE, rule: 'perf-dispatch', message });
  };
  const parsed = parseYaml(workflowText);
  if (!parsed.ok || !isMap(parsed.value)) {
    add(`does not parse: ${parsed.ok ? 'is not a map' : parsed.error}`);
    return violations;
  }
  const workflow = parsed.value;
  const on = isMap(workflow.on) ? workflow.on : {};
  const dispatch = isMap(on.workflow_dispatch) ? on.workflow_dispatch : {};
  const inputs = isMap(dispatch.inputs) ? dispatch.inputs : {};
  for (const [name, input] of Object.entries(inputs)) {
    if (isMap(input) && input.required === true) {
      add(`workflow_dispatch input ${name} is required, so no job can be dispatched without it`);
    }
  }
  const run = isMap(inputs.run) ? inputs.run : {};
  if (!Array.isArray(run.options) || !run.options.includes('none') || run.default !== 'none') {
    add('workflow_dispatch input run must offer none and default to it');
  }
  const jobs = isMap(workflow.jobs) ? workflow.jobs : {};
  const media = isMap(jobs.media) ? jobs.media : null;
  if (
    media !== null &&
    !(typeof media.if === 'string' && media.if.includes("inputs.run == 'none'"))
  ) {
    add("job media must run only while inputs.run == 'none'");
  }
  return violations;
}

export const KEEPALIVE_WORKFLOW_FILE = '.github/workflows/keepalive.yml';
export const WORKFLOW_PAUSES_FILE = 'data/workflow-pauses.yaml';

/**
 * Ensures keepalive.yml respects the versioned pause registry and only re-enables workflows
 * disabled by inactivity (`disabled_inactivity`), never silently overriding deliberate safety
 * pauses or manually disabled workflows.
 */
export function checkKeepalivePauseGuard(
  workflowText: string,
  pauseRegistryText: string,
): Violation[] {
  const violations: Violation[] = [];
  const add = (file: string, message: string): void => {
    violations.push({ file, rule: 'keepalive-pause-guard', message });
  };
  const parsedWorkflow = parseYaml(workflowText);
  if (!parsedWorkflow.ok || !isMap(parsedWorkflow.value)) {
    add(KEEPALIVE_WORKFLOW_FILE, 'keepalive.yml does not parse');
    return violations;
  }
  const jobs = isMap(parsedWorkflow.value.jobs) ? parsedWorkflow.value.jobs : {};
  const enable = isMap(jobs.enable) ? jobs.enable : null;
  const runText = stepsOf(enable)
    .map((step) => (typeof step.run === 'string' ? step.run : ''))
    .join('\n');
  if (!workflowText.includes(WORKFLOW_PAUSES_FILE)) {
    add(KEEPALIVE_WORKFLOW_FILE, `must consult ${WORKFLOW_PAUSES_FILE} before enabling workflows`);
  }
  if (!runText.includes('disabled_inactivity')) {
    add(
      KEEPALIVE_WORKFLOW_FILE,
      'must restrict automatic re-enable to workflows with state disabled_inactivity',
    );
  }
  const parsedPauses = parseYaml(pauseRegistryText);
  if (!parsedPauses.ok || !isMap(parsedPauses.value)) {
    add(WORKFLOW_PAUSES_FILE, 'pause registry does not parse as a YAML map');
  } else if (parsedPauses.value.version !== 1 || !Array.isArray(parsedPauses.value.paused)) {
    add(WORKFLOW_PAUSES_FILE, 'pause registry must declare version: 1 and a paused list');
  }
  return violations;
}

/**
 * Guards against silent overlaps between scheduled year-end `snapshot-rosters` jobs and regular
 * `local-bodies` runs across workflows.
 */
export function checkRosterSnapshotWorkflowOverlaps(
  workflowTexts: readonly { readonly file: string; readonly text: string }[],
): Violation[] {
  const violations: Violation[] = [];
  const snapshotJobs: { file: string; job: string; group: string | null; crons: string[] }[] = [];
  const localJobs: { file: string; job: string; group: string | null; crons: string[] }[] = [];

  for (const { file, text } of workflowTexts) {
    const parsed = parseYaml(text);
    if (!parsed.ok || !isMap(parsed.value)) continue;
    const on = isMap(parsed.value.on) ? parsed.value.on : {};
    const schedule = Array.isArray(on.schedule) ? on.schedule : [];
    const allCrons = schedule
      .map((entry) => (isMap(entry) && typeof entry.cron === 'string' ? entry.cron : null))
      .filter((cron): cron is string => cron !== null);
    if (allCrons.length === 0) continue;
    const conc = isMap(parsed.value.concurrency) ? parsed.value.concurrency : {};
    const group = typeof conc.group === 'string' ? conc.group : null;
    const jobs = isMap(parsed.value.jobs) ? parsed.value.jobs : {};

    for (const [id, job] of Object.entries(jobs)) {
      if (!isMap(job)) continue;
      const cond = typeof job.if === 'string' ? job.if : '';
      const explicit = [...cond.matchAll(/github\.event\.schedule\s*==\s*'([^']*)'/g)].map(
        (m) => m[1] ?? '',
      );
      const jobCrons =
        explicit.length > 0 ? allCrons.filter((c) => explicit.includes(c)) : allCrons;
      if (jobCrons.length === 0) continue;
      const runText = stepsOf(job)
        .map((step) => (typeof step.run === 'string' ? step.run : ''))
        .join('\n');
      if (runText.includes('pnpm run pipeline snapshot-rosters')) {
        snapshotJobs.push({ file, job: id, group, crons: jobCrons });
      }
      if (runText.includes('pnpm run pipeline local-bodies')) {
        localJobs.push({ file, job: id, group, crons: jobCrons });
      }
    }
  }

  for (let i = 0; i < snapshotJobs.length; i += 1) {
    const a = snapshotJobs[i];
    if (a === undefined) continue;
    for (let j = i + 1; j < snapshotJobs.length; j += 1) {
      const b = snapshotJobs[j];
      if (b === undefined) continue;
      const shared = a.crons.find((cron) => b.crons.includes(cron));
      if (shared !== undefined) {
        violations.push({
          file: b.file,
          rule: 'roster-snapshot-overlap',
          message: `job ${b.job} overlaps snapshot-rosters cron "${shared}" with ${a.file}#${a.job}`,
        });
      }
    }
    for (const local of localJobs) {
      if (a.group === null || local.group === null || a.group !== local.group) {
        violations.push({
          file: a.file,
          rule: 'roster-snapshot-overlap',
          message: `job ${a.job} (group ${a.group ?? 'none'}) must share a concurrency group with ${local.file}#${local.job} (group ${local.group ?? 'none'})`,
        });
      }
    }
  }

  return violations;
}

/** Repository-relative paths of every workflow file and every action.yml under .github/actions. */
export function workflowFiles(root: string): { workflows: string[]; actions: string[] } {
  const list = (dir: string): string[] => {
    try {
      return readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
        .map((name) => join(dir, name))
        .sort();
    } catch {
      return [];
    }
  };
  const workflows = list('.github/workflows').filter(
    (path) => /\.ya?ml$/.test(path) && relative('.github/workflows', path) === basename(path),
  );
  const actions = list('.github/actions').filter((path) => /(^|\/)action\.ya?ml$/.test(path));
  return { workflows, actions };
}

function main(): number {
  const root = repoRoot();
  const { workflows, actions } = workflowFiles(root);
  const readOrEmpty = (file: string): string => {
    try {
      return readFileSync(join(root, file), 'utf8');
    } catch {
      return '';
    }
  };
  const workflowTexts = workflows.map((file) => ({
    file,
    text: readFileSync(join(root, file), 'utf8'),
  }));
  const violations = [
    ...workflowTexts.flatMap(({ file, text }) => checkWorkflowText(file, text)),
    ...actions.flatMap((file) => checkActionText(file, readFileSync(join(root, file), 'utf8'))),
    ...workflowTexts
      .filter(({ file }) => basename(file) === 'ci.yml')
      .flatMap(({ file, text }) => checkCiJobs(file, text)),
    ...checkEasProfiles(readOrEmpty(EAS_WORKFLOW_FILE), readOrEmpty(EAS_JSON_FILE)),
    ...checkEasPlan(readOrEmpty(EAS_WORKFLOW_FILE)),
    ...checkPerfDispatch(readOrEmpty(PERF_WORKFLOW_FILE)),
    ...checkKeepalivePauseGuard(
      readOrEmpty(KEEPALIVE_WORKFLOW_FILE),
      readOrEmpty(WORKFLOW_PAUSES_FILE),
    ),
    ...checkRosterSnapshotWorkflowOverlaps(workflowTexts),
  ];
  for (const { file, rule, message: detail } of violations) {
    console.log(`${file}: ${rule} ${detail}`);
  }
  if (violations.length > 0) {
    return 1;
  }
  // eas.json and workflow-pauses.yaml are the non-workflow files checked here.
  console.log(`check-workflows: ${String(workflows.length + actions.length + 2)} files ok`);
  return 0;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
