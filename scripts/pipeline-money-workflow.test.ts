import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { withoutTwins } from '../pipeline/engine/twins.ts';
import { repoRoot } from './lib/repo-root.ts';

// PIPE-wf-money: the weekly build, the state stage, the daily state lobbying run (D-945), the
// daily donor category run (D-946), and the daily and filing-deadline state money runs (D-945).
const MONEY = '.github/workflows/pipeline-money.yml';
const FILINGS = '.github/workflows/pipeline-filings.yml';
const WEEKLY = '37 10 * * 1';
const LOBBYING_DAILY = '47 10 * * *';
const CATEGORIES_DAILY = '07 13 * * *';
const STATE_DAILY = '17 12 * * *';
const STATE_DUE = '47 */6 * * *';
const OWN_SPENDING_DAILY = '27 13 * * *';
const BUILD_CHANGED = "steps.build.outputs.changed == 'true'";
const CHANGED = "steps.lobbying.outputs.changed == 'true'";
const BUILD_SUCCEEDED = "${{ !cancelled() && steps.build.outcome == 'success' }}";
const STAGING_READY = "vars.RAILWAY_STAGING_READY == 'true'";
const PRODUCTION_READY = "vars.RAILWAY_PRODUCTION_READY == 'true'";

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

/** Parsed as YAML 1.2, as scripts/check-workflows.ts reads it, so the key `on` stays a string. */
function workflow(): YamlMap {
  return asMap(
    parse(withoutTwins(readFileSync(join(repoRoot(), MONEY), 'utf8'))) as unknown,
    MONEY,
  );
}

function jobs(): Record<string, YamlMap> {
  const entries = Object.entries(asMap(workflow().jobs, 'jobs'));
  return Object.fromEntries(entries.map(([id, job]) => [id, asMap(job, `job ${id}`)]));
}

function job(id: string): YamlMap {
  const found = jobs()[id];
  if (found === undefined) {
    throw new Error(`no job ${id}`);
  }
  return found;
}

function steps(value: YamlMap): YamlMap[] {
  return Array.isArray(value.steps) ? value.steps.filter(isMap) : [];
}

function condition(value: YamlMap): string {
  return typeof value.if === 'string' ? value.if : '';
}

function runOf(step: YamlMap): string {
  return typeof step.run === 'string' ? step.run : '';
}

function usesAction(step: YamlMap, action: string): boolean {
  return typeof step.uses === 'string' && step.uses.startsWith(`${action}@`);
}

/** The index of the first step whose command runs `pnpm run pipeline <command>` (any flags). */
function stepOf(list: readonly YamlMap[], command: string): number {
  return list.findIndex((step) =>
    new RegExp(`pnpm (-s )?run pipeline ${command}( |$)`).test(runOf(step)),
  );
}

function on(): YamlMap {
  return asMap(workflow().on, 'on');
}

function dispatchInputs(): YamlMap {
  return asMap(asMap(on().workflow_dispatch, 'workflow_dispatch').inputs, 'inputs');
}

/**
 * Whether a step runs, as GitHub Actions decides it for these expressions: with no `if`, only
 * while every earlier step succeeded; `!cancelled()` holds in a run that was not cancelled; a
 * step's outcome is read from `outcomes`. Only the forms this workflow's steps use are read.
 */
function runs(
  expression: string,
  state: { failedBefore: boolean; outcomes: Record<string, string>; vars: Record<string, string> },
  outputs: Record<string, string> = {},
): boolean {
  if (expression === '') {
    return !state.failedBefore;
  }
  const inner = /^\$\{\{\s*(.*?)\s*\}\}$/.exec(expression)?.[1];
  if (inner === undefined) {
    throw new Error(`not an expression: ${expression}`);
  }
  return inner.split('&&').every((part) => {
    const term = part.trim();
    if (term === '!cancelled()') {
      return true;
    }
    const outcome = /^steps\.([a-z]+)\.outcome == '([a-z]+)'$/.exec(term);
    if (outcome?.[1] !== undefined) {
      return state.outcomes[outcome[1]] === outcome[2];
    }
    const variable = /^vars\.([A-Z_]+) == '([a-z]+)'$/.exec(term);
    if (variable?.[1] !== undefined) {
      return state.vars[variable[1]] === variable[2];
    }
    const output = /^steps\.([a-z]+)\.outputs\.([a-z]+) != ''$/.exec(term);
    if (output?.[1] !== undefined && output[2] !== undefined) {
      return (outputs[`${output[1]}.${output[2]}`] ?? '') !== '';
    }
    throw new Error(`a term this test does not read: ${term}`);
  });
}

function weeklyStep(id: string): YamlMap {
  const found = steps(job('weekly')).find((step) => step.id === id);
  if (found === undefined) {
    throw new Error(`weekly has no step ${id}`);
  }
  return found;
}

describe('pipeline-money workflow', () => {
  it('the dispatch command offers money-state and a state input, and its run script reads the state only through env and checks it against ^[A-Z]{2}(-[A-Z0-9]{2,8})?$', () => {
    const command = asMap(dispatchInputs().command, 'command input');
    expect(command.options).toContain('money-state');
    expect(asMap(dispatchInputs().state, 'state input')).toEqual({
      description:
        'A state code, for money-state; for money-lobbying, all or a comma list of state codes (WA,NY), empty for all',
      type: 'string',
      default: '',
    });
    const dispatch = job('dispatch');
    expect(asMap(dispatch.env, 'dispatch env').STATE).toBe('${{ inputs.state }}');
    const script = steps(dispatch).map(runOf).join('\n');
    const branch = /^\s*'money-state'\)\n([\s\S]*?);;/m.exec(script)?.[1] ?? '';
    expect(branch).toContain(`echo "$STATE" | grep -Eq '^[A-Z]{2}(-[A-Z0-9]{2,8})?$' || {`);
    expect(branch).toContain('exit 2');
    expect(branch).toContain('pnpm run pipeline money-state --state "$STATE"');
    // The check comes before the command, and the state reaches the shell only as "$STATE".
    expect(branch.indexOf("'^[A-Z]{2}(-[A-Z0-9]{2,8})?$'")).toBeLessThan(
      branch.indexOf('money-state --state'),
    );
    expect(branch).not.toContain('${{');
    const allowList = [...script.matchAll(/^\s*'([^']+)'\)/gm)].map((match) => match[1]);
    expect(allowList).toContain('money-state');
    expect(condition(dispatch)).toBe(
      `\${{ github.event_name == 'workflow_dispatch' && ${STAGING_READY} && inputs.command != 'money-notice-list' }}`,
    );
  });

  it('the weekly job starts the resumable chain at conduits, and the chain build phase runs money-state --state all after money-build, then money-categories --build, then money-lobbying, then money-bundle', () => {
    const weekly = job('weekly');
    expect(weekly.needs).toBeUndefined();
    expect(weekly['timeout-minutes']).toBe(15);
    expect(asMap(weekly.outputs, 'outputs')).toEqual({
      next: '${{ steps.chain.outputs.next }}',
      version: '${{ steps.chain.outputs.version }}',
    });
    const chainStep = weeklyStep('chain');
    expect(runOf(chainStep)).toContain('echo "next=conduits" >> "$GITHUB_OUTPUT"');
    expect(runOf(chainStep)).toContain('echo "version=" >> "$GITHUB_OUTPUT"');
    const dispatchRun = runOf(steps(job('dispatch')).find((step) => step.id === 'run') ?? {});
    expect(dispatchRun).toContain(
      'build) p money-build; p money-state --state all || true; p money-categories --build; p money-lobbying --state all; p money-bundle; echo "next=done" >> "$GITHUB_OUTPUT" ;;',
    );
    // No other job runs the state stage on a schedule.
    for (const id of [
      'daily',
      'lobbying',
      'categories',
      'reports-pull',
      'promote',
      'notice-list',
    ]) {
      expect(JSON.stringify(steps(job(id))), id).not.toContain('money-state');
    }
  });

  it('in the chain build phase, money-bundle runs when money-state fails and money-build succeeded, and does not run when money-build failed', () => {
    const dispatchRun = runOf(steps(job('dispatch')).find((step) => step.id === 'run') ?? {});
    const buildLine = dispatchRun.split('\n').find((line) => /^\s*build\)/.test(line)) ?? '';
    expect(buildLine).toContain('p money-build; p money-state --state all || true;');
    expect(buildLine).toContain(
      'p money-categories --build; p money-lobbying --state all; p money-bundle;',
    );
  });

  it('the daily job outputs its published version without uploading a workflow artifact, and promote packs from home', () => {
    const dailySteps = steps(job('daily'));
    const published = dailySteps.find((step) => step.id === 'published') ?? {};
    expect(condition(published)).toBe('${{ !cancelled() }}');
    expect(dailySteps.some((step) => usesAction(step, 'actions/upload-artifact'))).toBe(false);
    expect(dailySteps.some((step) => usesAction(step, 'actions/download-artifact'))).toBe(false);
    const ready = {
      failedBefore: false,
      outcomes: {},
      vars: { RAILWAY_PRODUCTION_READY: 'true' },
    };
    expect(runs(condition(published), ready)).toBe(true);
    expect(asMap(job('weekly').outputs, 'outputs').version).toBe(
      '${{ steps.chain.outputs.version }}',
    );
    const pullSteps = steps(job('reports-pull'));
    expect(pullSteps.some((step) => usesAction(step, 'actions/upload-artifact'))).toBe(false);
    const pushStep = pullSteps.find((step) => runOf(step).includes('money-exports push')) ?? {};
    expect(runOf(pushStep)).toBe(
      'pnpm run pipeline money-exports push --from "$RUNNER_TEMP/money-exports"',
    );
    expect(asMap(pushStep.env, 'push env')).toEqual({
      DATA_BUCKET: '${{ vars.HOME_DATA_BUCKET }}',
      DATA_ENDPOINT: '${{ vars.HOME_DATA_ENDPOINT }}',
      DATA_REGION: '${{ vars.HOME_DATA_REGION }}',
      DATA_ACCESS_KEY_ID: '${{ secrets.HOME_DATA_ACCESS_KEY_ID }}',
      DATA_SECRET_ACCESS_KEY: '${{ secrets.HOME_DATA_SECRET_ACCESS_KEY }}',
    });
    const promoteSteps = steps(job('promote'));
    expect(promoteSteps.some((step) => usesAction(step, 'actions/download-artifact'))).toBe(false);
    const packStep = promoteSteps.find((step) => runOf(step).includes('--pack')) ?? {};
    const fromStep = promoteSteps.find((step) => runOf(step).includes('--from')) ?? {};
    expect(runOf(packStep)).toBe(
      'pnpm run pipeline promote --version "$VERSION" --pack "$RUNNER_TEMP/promote"',
    );
    expect(asMap(packStep.env, 'pack env')).toEqual({
      DATA_BUCKET: '${{ vars.HOME_DATA_BUCKET }}',
      DATA_ENDPOINT: '${{ vars.HOME_DATA_ENDPOINT }}',
      DATA_REGION: '${{ vars.HOME_DATA_REGION }}',
      DATA_ACCESS_KEY_ID: '${{ secrets.HOME_DATA_ACCESS_KEY_ID }}',
      DATA_SECRET_ACCESS_KEY: '${{ secrets.HOME_DATA_SECRET_ACCESS_KEY }}',
    });
    expect(runOf(fromStep)).toBe(
      'pnpm run pipeline promote --version "$VERSION" --from "$RUNNER_TEMP/promote"',
    );
  });

  it('the eight crons, the job names and every Environment condition are those set before the state stage, with the lobbying, categories, two state money and own-spending jobs', () => {
    const schedule = Array.isArray(on().schedule) ? (on().schedule as unknown[]) : [];
    expect(schedule.map((entry) => asMap(entry, 'schedule entry').cron)).toEqual([
      '37 10 * * 1',
      '47 10 * * *',
      '37 11 * * *',
      '41 12 2 1,4,7,10 *',
      CATEGORIES_DAILY,
      STATE_DAILY,
      STATE_DUE,
      OWN_SPENDING_DAILY,
    ]);
    expect(Object.keys(jobs())).toEqual([
      'reports-pull',
      'weekly',
      'daily',
      'lobbying',
      'categories',
      'state-daily',
      'state-due',
      'own-spending',
      'dispatch',
      'hand-off',
      'notice-list',
      'promote',
    ]);
    expect(workflow().permissions).toEqual({ contents: 'read' });
    expect(workflow().concurrency).toEqual({
      group: 'pipeline-money',
      'cancel-in-progress': false,
      queue: 'max',
    });
    const environments = Object.fromEntries(
      Object.entries(jobs()).map(([id, value]) => [id, value.environment]),
    );
    expect(environments).toEqual({
      'reports-pull': 'production',
      weekly: 'staging',
      daily: 'staging',
      lobbying: 'staging',
      categories: 'staging',
      'state-daily': 'staging',
      'state-due': 'staging',
      'own-spending': 'staging',
      dispatch: 'staging',
      'hand-off': 'staging',
      'notice-list': '${{ inputs.environment }}',
      promote: 'production',
    });
    expect(condition(job('reports-pull'))).toBe(
      `\${{ ${PRODUCTION_READY} && github.event_name == 'schedule' }}`,
    );
    expect(condition(job('weekly'))).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && (github.event.schedule == '37 10 * * 1' || github.event.schedule == '41 12 2 1,4,7,10 *') }}`,
    );
    expect(condition(job('daily'))).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && github.event.schedule == '37 11 * * *' && needs.reports-pull.result != 'failure' }}`,
    );
    expect(condition(job('notice-list'))).toBe(
      `\${{ github.event_name == 'workflow_dispatch' && inputs.command == 'money-notice-list' && ((inputs.environment == 'staging' && ${STAGING_READY}) || (inputs.environment == 'production' && ${PRODUCTION_READY})) }}`,
    );
    expect(condition(job('promote'))).toBe(
      `\${{ !cancelled() && ${PRODUCTION_READY} && (needs.weekly.outputs.version != '' || needs.lobbying.outputs.version != '' || needs.daily.outputs.version != '' || needs.categories.outputs.version != '' || needs.state-daily.outputs.version != '' || needs.state-due.outputs.version != '' || needs.own-spending.outputs.version != '') }}`,
    );
  });

  it('the dispatch job runs in the Playwright image pipeline-filings.yml uses, and the weekly, daily, categories, reports-pull, hand-off, promote and notice-list jobs declare no container', () => {
    const filings = asMap(
      parse(withoutTwins(readFileSync(join(repoRoot(), FILINGS), 'utf8'))) as unknown,
      FILINGS,
    );
    const image = asMap(asMap(filings.jobs, 'jobs').filings, 'job filings').container;
    expect(image).toMatch(/^mcr\.microsoft\.com\/playwright:v\d+\.\d+\.\d+-noble$/);
    expect(job('dispatch').container).toBe(image);
    for (const id of [
      'weekly',
      'daily',
      'categories',
      'reports-pull',
      'hand-off',
      'promote',
      'notice-list',
    ]) {
      expect(job(id).container, id).toBeUndefined();
    }
  });

  it('no run script interpolates an input', () => {
    for (const [id, value] of Object.entries(jobs())) {
      for (const step of steps(value)) {
        const run = runOf(step);
        expect(run, id).not.toMatch(/\$\{\{[^}]*\binputs\./);
        expect(run, id).not.toMatch(/\$\{\{[^}]*github\.event\.inputs/);
      }
    }
  });

  it('no step uploads or downloads a workflow artifact, and only expected secrets are named', () => {
    for (const [id, value] of Object.entries(jobs())) {
      for (const step of steps(value)) {
        expect(usesAction(step, 'actions/upload-artifact'), id).toBe(false);
        expect(usesAction(step, 'actions/download-artifact'), id).toBe(false);
      }
    }
    const secrets = [
      ...readFileSync(join(repoRoot(), MONEY), 'utf8').matchAll(/secrets\.([A-Z_]+)/g),
    ].map((match) => match[1]);
    expect([...new Set(secrets)].sort()).toEqual([
      'DATA_ACCESS_KEY_ID',
      'DATA_SECRET_ACCESS_KEY',
      'FEC_API_KEY',
      'HOME_DATA_ACCESS_KEY_ID',
      'HOME_DATA_SECRET_ACCESS_KEY',
    ]);
  });
});

const HAND_OFF_RUN =
  'pnpm run engine:hand-on pipeline-money.yml command=chain from="$NEXT" dry_run="$DRY_RUN"';
/** A shell line that runs the GitHub CLI. */
const GH_CALL = /(?<![\w./$-])gh\s+[a-z]/;

/**
 * Whether a job condition admits a run, for conditions made only of `<context> == '<value>'` and
 * `<context> != '<value>'` joined by `&&`; a context missing from `values` reads as ''.
 */
function evalConjunction(conjunction: string, values: Record<string, string>): boolean {
  return conjunction.split('&&').every((part) => {
    const trimmed = part.trim();
    if (trimmed === '!cancelled()') {
      return values['cancelled'] !== 'true';
    }
    const term = /^([a-z_]+(?:\.[A-Za-z_]+)+) (==|!=) '([^']*)'$/.exec(trimmed);
    if (term?.[1] === undefined || term[3] === undefined) {
      throw new Error(`a term this test does not read: ${trimmed}`);
    }
    const equal = (values[term[1]] ?? '') === term[3];
    return term[2] === '==' ? equal : !equal;
  });
}

function admits(expression: string, values: Record<string, string>): boolean {
  const inner = /^\$\{\{\s*(.*?)\s*\}\}$/.exec(expression)?.[1];
  if (inner === undefined) {
    throw new Error(`not an expression: ${expression}`);
  }
  const branchMatch = /^(.*?)\s*&&\s*\(\((.*)\)\s*\|\|\s*\((.*)\)\)$/.exec(inner);
  if (
    branchMatch?.[1] !== undefined &&
    branchMatch[2] !== undefined &&
    branchMatch[3] !== undefined
  ) {
    return (
      evalConjunction(branchMatch[1], values) &&
      (evalConjunction(branchMatch[2], values) || evalConjunction(branchMatch[3], values))
    );
  }
  return evalConjunction(inner, values);
}

/** Writes an executable stub that records its arguments, one per line, to `$STUB_CALLS`. */
function stub(bin: string, name: string, body: readonly string[]): void {
  writeFileSync(
    join(bin, name),
    ['#!/usr/bin/env bash', 'printf "%s\\n" "$@" >> "$STUB_CALLS"', ...body, ''].join('\n'),
  );
  chmodSync(join(bin, name), 0o755);
}

/**
 * Runs a step's script in bash -eo pipefail as the job's bash shell does, with `pnpm` replaced by
 * a stub that prints `pnpmLines`, `timeout` by one that runs its command (and exits with
 * `$TIMEOUT_STATUS` when that is set, as timeout does when it stopped the command), and `gh` by a
 * recorder: the exit status, every stub's arguments and what reached $GITHUB_OUTPUT.
 */
function runStep(
  script: string,
  env: Record<string, string>,
  pnpmLines: readonly string[] = [],
): { status: number; calls: string[]; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'money-chain-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const calls = join(dir, 'calls.txt');
  const output = join(dir, 'github-output.txt');
  stub(
    bin,
    'pnpm',
    pnpmLines.map((line) => `printf '%s\\n' '${line}'`),
  );
  stub(bin, 'timeout', [
    'while [ "${1#-}" != "$1" ]; do shift; done',
    'shift',
    'if [ -n "${TIMEOUT_STATUS:-}" ]; then "$@"; exit "$TIMEOUT_STATUS"; fi',
    'exec "$@"',
  ]);
  stub(bin, 'gh', []);
  const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      GITHUB_OUTPUT: output,
      RUNNER_TEMP: dir,
      STUB_CALLS: calls,
      ...env,
    },
  });
  return {
    status: result.status ?? -1,
    calls: existsSync(calls)
      ? readFileSync(calls, 'utf8')
          .split('\n')
          .filter((arg) => arg !== '')
      : [],
    output: existsSync(output) ? readFileSync(output, 'utf8') : '',
  };
}

describe('pipeline-money chain hand-off (D-1006)', () => {
  it('the dispatch job runs no gh and holds no actions: write; it hands its next phase to the hand-off job', () => {
    const dispatch = job('dispatch');
    expect(dispatch.container).toBe('mcr.microsoft.com/playwright:v1.65.1-noble');
    expect(dispatch.permissions).toBeUndefined();
    expect(dispatch.outputs).toEqual({ next: '${{ steps.run.outputs.next }}' });
    for (const step of steps(dispatch)) {
      expect(runOf(step)).not.toMatch(GH_CALL);
      expect(JSON.stringify(step)).not.toContain('github.token');
    }
    // Only the hand-off job raises a permission.
    for (const [id, value] of Object.entries(jobs())) {
      if (id === 'hand-off') continue;
      expect(value.permissions, id).toBeUndefined();
    }
  });

  it('the hand-off job runs on the runner with actions: write, the token it dispatches with and the bucket of its note', () => {
    const handOff = job('hand-off');
    expect(handOff.needs).toEqual(['dispatch', 'weekly']);
    expect(handOff['runs-on']).toBe('ubuntu-24.04');
    expect(handOff.container).toBeUndefined();
    expect(handOff.environment).toBe('staging');
    expect(handOff['timeout-minutes']).toBe(5);
    expect(handOff.permissions).toEqual({ contents: 'read', actions: 'write' });
    expect(handOff.env).toEqual({
      PIPELINE_HOST_DAILY_CAP: '0',
      DATA_BUCKET: '${{ vars.DATA_BUCKET }}',
      DATA_ENDPOINT: '${{ vars.DATA_ENDPOINT }}',
      DATA_REGION: '${{ vars.DATA_REGION }}',
      DATA_ACCESS_KEY_ID: '${{ secrets.DATA_ACCESS_KEY_ID }}',
      DATA_SECRET_ACCESS_KEY: '${{ secrets.DATA_SECRET_ACCESS_KEY }}',
      GITHUB_TOKEN: '${{ github.token }}',
      NEXT: '${{ needs.dispatch.outputs.next || needs.weekly.outputs.next }}',
      DRY_RUN:
        "${{ github.event_name == 'workflow_dispatch' && inputs.dry_run && 'true' || 'false' }}",
    });
    expect(
      steps(handOff)
        .map(({ uses }) => uses)
        .slice(0, 2),
    ).toEqual([expect.stringMatching(/^actions\/checkout@/), './.github/actions/setup']);
    expect(steps(handOff).slice(2)).toEqual([{ run: HAND_OFF_RUN }]);
  });

  it('the hand-off runs after a successful chain phase or weekly trigger that names a next phase, and never after the build phase', () => {
    const expression = condition(job('hand-off'));
    expect(expression).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && ((github.event_name == 'workflow_dispatch' && inputs.command == 'chain' && needs.dispatch.result == 'success' && needs.dispatch.outputs.next != '' && needs.dispatch.outputs.next != 'done') || (github.event_name == 'schedule' && needs.weekly.result == 'success' && needs.weekly.outputs.next != '' && needs.weekly.outputs.next != 'done')) }}`,
    );
    expect(expression).not.toMatch(/always\(|failure\(|success\(/);
    const chain = {
      'github.event_name': 'workflow_dispatch',
      'vars.RAILWAY_STAGING_READY': 'true',
      'inputs.command': 'chain',
      'needs.dispatch.result': 'success',
    };
    for (const next of ['bulk', 'raw', 'backfill', 'build']) {
      expect(admits(expression, { ...chain, 'needs.dispatch.outputs.next': next }), next).toBe(
        true,
      );
    }
    expect(admits(expression, { ...chain, 'needs.dispatch.outputs.next': 'done' })).toBe(false);
    expect(admits(expression, chain)).toBe(false);
    expect(
      admits(expression, {
        ...chain,
        'needs.dispatch.result': 'failure',
        'needs.dispatch.outputs.next': 'bulk',
      }),
    ).toBe(false);
    expect(
      admits(expression, {
        ...chain,
        'inputs.command': 'money-raw',
        'needs.dispatch.outputs.next': 'raw',
      }),
    ).toBe(false);
    expect(
      admits(expression, {
        'github.event_name': 'schedule',
        'vars.RAILWAY_STAGING_READY': 'true',
        'needs.weekly.result': 'success',
        'needs.weekly.outputs.next': 'conduits',
      }),
    ).toBe(true);
    expect(
      admits(expression, {
        'github.event_name': 'schedule',
        'vars.RAILWAY_STAGING_READY': 'true',
        'needs.weekly.result': 'failure',
        'needs.weekly.outputs.next': 'conduits',
      }),
    ).toBe(false);
    expect(
      admits(expression, {
        ...chain,
        'github.event_name': 'schedule',
        'needs.dispatch.outputs.next': 'raw',
      }),
    ).toBe(false);
  });

  it("each chain phase's next= line reaches the hand-off, which dispatches that phase on the same ref", () => {
    const run = runOf(steps(job('dispatch')).find((step) => step.id === 'run') ?? {});
    const done = '{"event":"money.raw_done","stopped":null}';
    const phases: readonly (readonly [string, string, string[]])[] = [
      ['conduits', 'bulk', ['money-conduits']],
      ['bulk', 'raw', ['money-bulk', 'money-links']],
      ['raw', 'backfill', ['money-raw']],
      ['backfill', 'build', ['money-raw', '--backfill']],
      ['build', 'done', ['money-build', 'money-bundle']],
    ];
    for (const [from, next, commands] of phases) {
      const phase = runStep(
        run,
        { COMMAND: 'chain', FROM: from, COMMITTEE: '', DRY_RUN: 'false', STATE: '' },
        [done],
      );
      expect(phase.status, from).toBe(0);
      expect(phase.output, from).toBe(`next=${next}\n`);
      // The phase ran its own commands and no gh.
      for (const command of commands) {
        expect(phase.calls, from).toContain(command);
      }
      expect(phase.calls, from).not.toContain('workflow');
      if (next === 'done') continue;
      const handOff = runStep(HAND_OFF_RUN, {
        NEXT: next,
        DRY_RUN: 'true',
      });
      expect(handOff.status, from).toBe(0);
      // pipeline/engine/hand-on.ts takes the ref from the run.
      expect(handOff.calls, from).toEqual([
        'run',
        'engine:hand-on',
        'pipeline-money.yml',
        'command=chain',
        `from=${next}`,
        'dry_run=true',
      ]);
    }
  });
});

describe('pipeline-money chain: the backfill phase always hands off', () => {
  const run = () => runOf(steps(job('dispatch')).find((step) => step.id === 'run') ?? {});
  const backfill = (pnpmLines: readonly string[], timeoutStatus?: number) =>
    runStep(
      run(),
      {
        COMMAND: 'chain',
        FROM: 'backfill',
        COMMITTEE: '',
        DRY_RUN: 'false',
        STATE: '',
        ...(timeoutStatus === undefined ? {} : { TIMEOUT_STATUS: String(timeoutStatus) }),
      },
      pnpmLines,
    );

  it('runs money-raw --backfill under timeout: TERM at 345 minutes and a kill 5 minutes later, inside the job limit', () => {
    const dispatch = job('dispatch');
    expect(dispatch['timeout-minutes']).toBe(360);
    expect(run()).toContain(
      'timeout --signal=TERM --kill-after=5m 345m pnpm run pipeline money-raw --backfill $one $dry',
    );
    const phase = backfill(['{"event":"money.raw_done","stopped":null}']);
    expect(phase.calls.slice(0, 4)).toEqual(['--signal=TERM', '--kill-after=5m', '345m', 'pnpm']);
    expect(phase.calls).toEqual(expect.arrayContaining(['money-raw', '--backfill']));
  });

  it('a backfill that stopped itself, was stopped by timeout or was killed after hands off to the next backfill', () => {
    const stoppedItself = backfill(['{"event":"money.raw_done","stopped":"time_limit"}']);
    expect(stoppedItself.status).toBe(0);
    expect(stoppedItself.output).toBe('next=backfill\n');
    for (const status of [124, 137]) {
      const stopped = backfill(['{"event":"cli.start"}'], status);
      expect(stopped.status, String(status)).toBe(0);
      expect(stopped.output, String(status)).toBe('next=backfill\n');
    }
  });

  it('a backfill that finished hands off to the build; one that failed hands off to nothing', () => {
    const finished = backfill(['{"event":"money.raw_done","stopped":null}']);
    expect(finished.output).toBe('next=build\n');
    const failed = backfill(['{"event":"cli.start"}'], 1);
    expect(failed.status).toBe(1);
    expect(failed.output).toBe('');
    // A run that ends well with no money.raw_done line read nothing, and is not run again.
    const nothing = backfill(['{"event":"money.input_missing"}']);
    expect(nothing.status).toBe(1);
    expect(nothing.output).toBe('');
  });

  it('a raw phase stopped by timeout or killed after runs the raw phase again; a failed one hands off to nothing', () => {
    const raw = (timeoutStatus: number) =>
      runStep(
        run(),
        {
          COMMAND: 'chain',
          FROM: 'raw',
          COMMITTEE: '',
          DRY_RUN: 'false',
          STATE: '',
          TIMEOUT_STATUS: String(timeoutStatus),
        },
        ['{"event":"cli.start"}'],
      );
    expect(run()).toContain(
      'timeout --signal=TERM --kill-after=5m 330m pnpm run pipeline money-raw $one $dry',
    );
    for (const status of [124, 137]) {
      const stopped = raw(status);
      expect(stopped.status, String(status)).toBe(0);
      expect(stopped.output, String(status)).toBe('next=raw\n');
      expect(stopped.calls.slice(0, 4), String(status)).toEqual([
        '--signal=TERM',
        '--kill-after=5m',
        '330m',
        'pnpm',
      ]);
    }
    const failed = raw(1);
    expect(failed.status).toBe(1);
    expect(failed.output).toBe('');
  });
});

describe('pipeline-money.yml and state lobbying', () => {
  it('the Monday chain build runs money-lobbying after money-state and before money-bundle', () => {
    const weekly = job('weekly');
    expect(condition(weekly)).toContain(`github.event.schedule == '${WEEKLY}'`);
    expect(runOf(weeklyStep('chain'))).toContain('next=conduits');
    const dispatchRun = runOf(steps(job('dispatch')).find((step) => step.id === 'run') ?? {});
    const buildLine = dispatchRun.split('\n').find((line) => /^\s*build\)/.test(line)) ?? '';
    const buildIdx = buildLine.indexOf('p money-build');
    const stateIdx = buildLine.indexOf('p money-state --state all || true');
    const lobbyingIdx = buildLine.indexOf('p money-lobbying --state all');
    const bundleIdx = buildLine.indexOf('p money-bundle');
    expect(buildIdx).toBeGreaterThan(-1);
    expect(stateIdx).toBeGreaterThan(buildIdx);
    expect(lobbyingIdx).toBeGreaterThan(stateIdx);
    expect(bundleIdx).toBeGreaterThan(lobbyingIdx);
    expect(buildLine).not.toContain('--if-changed');
  });

  it('the daily job runs money-lobbying --if-changed and builds the bundle only on changed=true', () => {
    const schedule = Array.isArray(on().schedule) ? (on().schedule as unknown[]) : [];
    const crons = schedule.map((entry) => String(asMap(entry, 'schedule entry').cron));
    expect(crons).toContain(LOBBYING_DAILY);
    const lobbying = job('lobbying');
    expect(condition(lobbying)).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && github.event.schedule == '${LOBBYING_DAILY}' && needs.reports-pull.result != 'failure' }}`,
    );
    expect(lobbying.environment).toBe('staging');
    expect(lobbying.needs).toBe('reports-pull');
    // It declares no container.
    expect(lobbying.container).toBeUndefined();
    expect(lobbying['timeout-minutes']).toBeLessThanOrEqual(360);
    // No other job answers the daily lobbying cron but the ones that need this job.
    for (const [id, value] of Object.entries(jobs())) {
      if (id === 'lobbying' || id === 'reports-pull' || id === 'promote') continue;
      expect(condition(value), id).not.toContain(LOBBYING_DAILY);
    }
    const list = steps(lobbying);
    const test = list.findIndex((step) => step.id === 'lobbying');
    expect(runOf(list[test] ?? {})).toContain(
      'pnpm -s run pipeline money-lobbying --state all --if-changed',
    );
    expect(runOf(list[test] ?? {})).toContain(
      `grep -E '^changed=(true|false)$' >> "$GITHUB_OUTPUT"`,
    );
    const bundle = stepOf(list, 'money-bundle');
    expect(bundle).toBeGreaterThan(test);
    // Every step that builds or fetches exports waits for changed=true.
    for (const step of list.slice(test + 1)) {
      if (runOf(step).includes('money-bundle') || runOf(step).includes('money-exports fetch')) {
        expect(condition(step)).toBe(`\${{ !cancelled() && ${CHANGED} }}`);
      }
    }
    expect(runOf(list[bundle] ?? {})).toBe(
      'pnpm run pipeline money-bundle --exports-dir "$RUNNER_TEMP/money-exports" --artifact-dir "$RUNNER_TEMP/money-artifact"',
    );
    expect(asMap(lobbying.outputs, 'outputs').version).toBe(
      '${{ steps.published.outputs.version }}',
    );
    // Promote runs only for a published version, which only changed=true can give.
    const promote = job('promote');
    expect(promote.needs).toEqual([
      'weekly',
      'lobbying',
      'daily',
      'categories',
      'state-daily',
      'state-due',
      'own-spending',
    ]);
    expect(condition(promote)).toContain("needs.lobbying.outputs.version != ''");
  });

  it('a dispatch offers money-lobbying with the state input, checked before it is used', () => {
    expect(asMap(dispatchInputs().command, 'command input').options).toContain('money-lobbying');
    // One state input serves money-state and money-lobbying; empty means every state here.
    expect(asMap(dispatchInputs().state, 'state input')).toMatchObject({
      type: 'string',
      default: '',
    });
    const dispatch = job('dispatch');
    expect(asMap(dispatch.env, 'env').STATE).toBe('${{ inputs.state }}');
    const script = steps(dispatch).map(runOf).join('\n');
    const all = script.indexOf('states="${STATE:-all}"');
    const check = script.indexOf("grep -Eq '^[A-Z]{2}(,[A-Z]{2})*$'");
    expect(all).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(all);
    expect(
      script.indexOf(`'money-lobbying') p money-lobbying --state "$states" ;;`),
    ).toBeGreaterThan(check);
  });

  it('a dispatch runs money-state for a state code or a local scope, and money-lobbying for state codes only', () => {
    const run = runOf(steps(job('dispatch')).find((step) => step.id === 'run') ?? {});
    const dispatch = (command: string, state: string) =>
      runStep(run, { COMMAND: command, FROM: '', COMMITTEE: '', DRY_RUN: 'false', STATE: state });
    for (const scope of ['CA', 'ZZ-TOWN', 'CA-NF1234']) {
      const ran = dispatch('money-state', scope);
      expect(ran.status, scope).toBe(0);
      expect(ran.calls, scope).toEqual(['run', 'pipeline', 'money-state', '--state', scope]);
    }
    for (const scope of ['', 'zz-town', 'ZZ-', 'ZZ-TOOLONGNAME', 'CA,NY', 'ZZ-TOWN;x']) {
      const refused = dispatch('money-state', scope);
      expect(refused.status, scope).toBe(2);
      expect(refused.calls, scope).toEqual([]);
    }
    // The state input of money-lobbying still takes state codes only.
    expect(dispatch('money-lobbying', 'CA,NY').calls).toEqual([
      'run',
      'pipeline',
      'money-lobbying',
      '--state',
      'CA,NY',
    ]);
    const lobbying = dispatch('money-lobbying', 'ZZ-TOWN');
    expect(lobbying.status).toBe(2);
    expect(lobbying.calls).toEqual([]);
  });
});

/**
 * Runs the categories job's build step in bash as the runner would (`bash -e`), with `pnpm`
 * replaced by a stub printing `lines` and exiting `exit`: the status, the stub's arguments and what
 * reached $GITHUB_OUTPUT.
 */
function runBuildStep(
  lines: readonly string[],
  exit = 0,
): { status: number; args: string[]; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'money-categories-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const calls = join(dir, 'calls.txt');
  const output = join(dir, 'github-output.txt');
  writeFileSync(
    join(bin, 'pnpm'),
    [
      '#!/usr/bin/env bash',
      'printf "%s\\n" "$@" >> "$STUB_CALLS"',
      ...lines.map((line) => `printf '%s\\n' '${line}'`),
      `exit ${String(exit)}`,
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  const step = steps(job('categories')).find((entry) => entry.id === 'build');
  const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', runOf(step ?? {})], {
    env: { PATH: `${bin}:/usr/bin:/bin`, GITHUB_OUTPUT: output, STUB_CALLS: calls },
  });
  return {
    status: result.status ?? -1,
    args: existsSync(calls)
      ? readFileSync(calls, 'utf8')
          .split('\n')
          .filter((arg) => arg !== '')
      : [],
    output: existsSync(output) ? readFileSync(output, 'utf8') : '',
  };
}

describe('pipeline-money.yml and the donor categories', () => {
  it('the categories job runs at 07 13 daily and publishes only on changed=true', () => {
    const schedule = Array.isArray(on().schedule) ? (on().schedule as unknown[]) : [];
    expect(schedule.map((entry) => asMap(entry, 'schedule entry').cron)).toContain(
      CATEGORIES_DAILY,
    );
    const categories = job('categories');
    expect(condition(categories)).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && github.event.schedule == '${CATEGORIES_DAILY}' && needs.reports-pull.result != 'failure' }}`,
    );
    expect(categories.environment).toBe('staging');
    expect(categories.needs).toBe('reports-pull');
    expect(categories['timeout-minutes']).toBe(300);
    // No other job answers the daily categories cron but the ones that need this job.
    for (const [id, value] of Object.entries(jobs())) {
      if (id === 'categories' || id === 'reports-pull' || id === 'promote') continue;
      expect(condition(value), id).not.toContain(CATEGORIES_DAILY);
    }
    // The increments, then the indiv stream when it changed, then the build.
    const list = steps(categories);
    const increments = list.findIndex((step) => step.id === 'increments');
    const bulk = list.findIndex((step) => step.id === 'bulk');
    const build = list.findIndex((step) => step.id === 'build');
    expect(runOf(list[increments] ?? {})).toBe('pnpm run pipeline money-categories --increments');
    expect(runOf(list[bulk] ?? {})).toBe('pnpm run pipeline money-categories --bulk --if-changed');
    expect(runOf(list[build] ?? {})).toContain('pnpm -s run pipeline money-categories --build');
    expect(increments).toBeGreaterThan(-1);
    expect(bulk).toBe(increments + 1);
    expect(build).toBe(bulk + 1);
    // A failed pass keeps what it wrote; the build still runs over the partials there are.
    expect(condition(list[bulk] ?? {})).toBe('${{ !cancelled() }}');
    expect(condition(list[build] ?? {})).toBe('${{ !cancelled() }}');
    // Every step that bundles or fetches exports waits for changed=true, and only money-bundle publishes.
    const bundle = stepOf(list, 'money-bundle');
    expect(bundle).toBeGreaterThan(build);
    for (const step of list.slice(build + 1)) {
      if (runOf(step).includes('money-bundle') || runOf(step).includes('money-exports fetch')) {
        expect(condition(step)).toBe(`\${{ !cancelled() && ${BUILD_CHANGED} }}`);
      }
    }
    expect(runOf(list[bundle] ?? {})).toBe(
      'pnpm run pipeline money-bundle --exports-dir "$RUNNER_TEMP/money-exports" --artifact-dir "$RUNNER_TEMP/money-artifact"',
    );
    expect(JSON.stringify(list)).not.toMatch(/pipeline promote/);
    // The version reaches promote, which runs only for a published version.
    expect(asMap(categories.outputs, 'outputs').version).toBe(
      '${{ steps.published.outputs.version }}',
    );
    const promote = job('promote');
    expect(promote.needs).toContain('categories');
    expect(condition(promote)).toContain("needs.categories.outputs.version != ''");
    expect(asMap(promote.env, 'promote env').VERSION).toContain('needs.categories.outputs.version');
  });

  it("the build step's changed= line alone reaches the output, and a failed build fails the step with changed=false", () => {
    const changed = runBuildStep(['{"event":"cli.start"}', 'changed=true']);
    expect(changed.status).toBe(0);
    expect(changed.args).toEqual(['-s', 'run', 'pipeline', 'money-categories', '--build']);
    expect(changed.output).toBe('changed=true\n');
    expect(runBuildStep(['changed=false']).output).toBe('changed=false\n');
    const failed = runBuildStep(['{"event":"categories.step_failed"}', 'changed=false'], 1);
    expect(failed.status).toBe(1);
    expect(failed.output).toBe('changed=false\n');
  });

  it('the Monday chain build runs money-categories --build after money-state', () => {
    const weekly = job('weekly');
    expect(condition(weekly)).toContain(`github.event.schedule == '${WEEKLY}'`);
    const dispatchRun = runOf(steps(job('dispatch')).find((step) => step.id === 'run') ?? {});
    const buildLine = dispatchRun.split('\n').find((line) => /^\s*build\)/.test(line)) ?? '';
    const stateIdx = buildLine.indexOf('p money-state --state all || true');
    const categoriesIdx = buildLine.indexOf('p money-categories --build');
    const bundleIdx = buildLine.indexOf('p money-bundle');
    expect(stateIdx).toBeGreaterThan(-1);
    expect(categoriesIdx).toBeGreaterThan(stateIdx);
    expect(bundleIdx).toBeGreaterThan(categoriesIdx);
  });

  it('a dispatch offers money-categories --bulk, run through the allow-list', () => {
    expect(asMap(dispatchInputs().command, 'command input').options).toContain(
      'money-categories --bulk',
    );
    const script = steps(job('dispatch')).map(runOf).join('\n');
    expect(script).toContain(`'money-categories --bulk') p money-categories --bulk ;;`);
    const allowList = [...script.matchAll(/^\s*'([^']+)'\)/gm)].map((match) => match[1]);
    expect(allowList).toContain('money-categories --bulk');
  });

  it('a dispatch offers money-categories --build, run through the allow-list', () => {
    expect(asMap(dispatchInputs().command, 'command input').options).toContain(
      'money-categories --build',
    );
    const script = steps(job('dispatch')).map(runOf).join('\n');
    expect(script).toContain(`'money-categories --build') p money-categories --build ;;`);
    const allowList = [...script.matchAll(/^\s*'([^']+)'\)/gm)].map((match) => match[1]);
    expect(allowList).toContain('money-categories --build');
  });
});

describe('pipeline-money.yml and the state money refresh (D-945)', () => {
  /** The job's steps by id. */
  function stepById(id: string, stepId: string): YamlMap {
    const found = steps(job(id)).find((step) => step.id === stepId);
    if (found === undefined) {
      throw new Error(`${id} has no step ${stepId}`);
    }
    return found;
  }

  it('the daily state job runs money-state --state all at 17 12 * * *', () => {
    const schedule = Array.isArray(on().schedule) ? (on().schedule as unknown[]) : [];
    expect(schedule.map((entry) => asMap(entry, 'schedule entry').cron)).toContain(STATE_DAILY);
    const daily = job('state-daily');
    expect(condition(daily)).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && github.event.schedule == '${STATE_DAILY}' && needs.reports-pull.result != 'failure' }}`,
    );
    expect(daily.environment).toBe('staging');
    expect(daily.needs).toBe('reports-pull');
    expect(daily['timeout-minutes']).toBeLessThanOrEqual(360);
    // No other job answers the cron but the ones that need this job.
    for (const [id, value] of Object.entries(jobs())) {
      if (id === 'state-daily' || id === 'reports-pull' || id === 'promote') continue;
      expect(condition(value), id).not.toContain(STATE_DAILY);
    }
    const list = steps(daily);
    const state = stepOf(list, 'money-state');
    expect(runOf(list[state] ?? {})).toBe('pnpm run pipeline money-state --state all');
    // A failed state keeps its last output and still lets the bundle carry the others.
    const bundle = stepOf(list, 'money-bundle');
    expect(bundle).toBeGreaterThan(state);
    expect(condition(list[bundle] ?? {})).toBe('${{ !cancelled() }}');
    expect(runOf(list[bundle] ?? {})).toBe(
      'pnpm run pipeline money-bundle --exports-dir "$RUNNER_TEMP/money-exports" --artifact-dir "$RUNNER_TEMP/money-artifact"',
    );
    expect(asMap(daily.outputs, 'outputs').version).toBe('${{ steps.published.outputs.version }}');
    expect(list.some((step) => usesAction(step, 'actions/upload-artifact'))).toBe(false);
    expect(job('promote').needs).toContain('state-daily');
    expect(condition(job('promote'))).toContain("needs.state-daily.outputs.version != ''");
  });

  it('the deadline job runs money-state-due first every six hours', () => {
    const schedule = Array.isArray(on().schedule) ? (on().schedule as unknown[]) : [];
    expect(schedule.map((entry) => asMap(entry, 'schedule entry').cron)).toContain(STATE_DUE);
    const due = job('state-due');
    expect(condition(due)).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && github.event.schedule == '${STATE_DUE}' && needs.reports-pull.result != 'failure' }}`,
    );
    expect(due.environment).toBe('staging');
    expect(due.needs).toBe('reports-pull');
    for (const [id, value] of Object.entries(jobs())) {
      if (id === 'state-due' || id === 'reports-pull' || id === 'promote') continue;
      expect(condition(value), id).not.toContain(STATE_DUE);
    }
    const list = steps(due);
    const first = list.findIndex((step) => /pnpm (-s )?run pipeline /.test(runOf(step)));
    expect(first).toBe(stepOf(list, 'money-state-due'));
    expect(list[first]?.id).toBe('due');
    expect(runOf(list[first] ?? {})).toContain(
      'pnpm -s run pipeline money-state-due --days "$(pnpm -s run engine:look-back days 2)"',
    );
    // Every later step that runs, downloads or bundles waits for the due step to succeed and a
    // state to be due: a failed due step leaves its output empty, which is not '[]'.
    const ends = "steps.due.outcome == 'success' && steps.due.outputs.states != '[]'";
    const state = stepById('state-due', 'state');
    expect(condition(state)).toBe(`\${{ ${ends} }}`);
    expect(asMap(state.env, 'env').STATES).toBe('${{ steps.due.outputs.states }}');
    expect(condition(stepById('state-due', 'bundle'))).toBe(`\${{ !cancelled() && ${ends} }}`);
    const fetchStep = list.find((step) => runOf(step).includes('money-exports fetch'));
    expect(condition(fetchStep ?? {})).toBe(`\${{ !cancelled() && ${ends} }}`);

    // The due step: only the states= line reaches the output, and a failed command fails it.
    const dueRun = runOf(list[first] ?? {});
    const printed = runStep(dueRun, {}, [
      '{"level":"info","event":"money_state_due"}',
      'states=["CA","NY"]',
    ]);
    expect(printed.status).toBe(0);
    expect(printed.output).toBe('states=["CA","NY"]\n');
    expect(runStep(dueRun, {}, ['states=[]']).output).toBe('states=[]\n');
    expect(runStep(dueRun, {}, ['states=["CA";rm -rf x]']).status).not.toBe(0);
    // A local scope is printed and passed on as a state code is.
    const local = runStep(dueRun, {}, ['states=["CA","NY-NYC","ZZ-TOWN"]']);
    expect(local.status).toBe(0);
    expect(local.output).toBe('states=["CA","NY-NYC","ZZ-TOWN"]\n');
    expect(runStep(dueRun, {}, ['states=["ZZ-town"]']).status).not.toBe(0);
    expect(runStep(dueRun, {}, ['states=["ZZ-TOOLONGNAME"]']).status).not.toBe(0);

    // The state step runs money-state for each printed state, and one failure fails the step only
    // after every state has run.
    const run = runOf(state);
    const ran = runStep(run, { STATES: '["CA","NY"]' });
    expect(ran.status).toBe(0);
    expect(ran.calls).toEqual([
      'run',
      'pipeline',
      'money-state',
      '--state',
      'CA',
      'run',
      'pipeline',
      'money-state',
      '--state',
      'NY',
    ]);
    expect(runStep(run, { STATES: '["C1"]' }).status).toBe(2);
    expect(runStep(run, { STATES: '["CA","ZZ-TOWN"]' }).calls).toEqual([
      'run',
      'pipeline',
      'money-state',
      '--state',
      'CA',
      'run',
      'pipeline',
      'money-state',
      '--state',
      'ZZ-TOWN',
    ]);
    expect(runStep(run, { STATES: '["ZZ-"]' }).status).toBe(2);
    expect(runStep(run, { STATES: '["CA","NY"]' }, []).calls.length).toBe(10);
    expect(job('promote').needs).toContain('state-due');
    expect(condition(job('promote'))).toContain("needs.state-due.outputs.version != ''");
  });

  it('both run in the Playwright image and the money concurrency group', () => {
    const image = job('dispatch').container;
    expect(image).toMatch(/^mcr\.microsoft\.com\/playwright:v\d+\.\d+\.\d+-noble$/);
    expect(workflow().concurrency).toEqual({
      group: 'pipeline-money',
      'cancel-in-progress': false,
      queue: 'max',
    });
    for (const id of ['state-daily', 'state-due']) {
      const value = job(id);
      expect(value.container, id).toBe(image);
      expect(asMap(value.defaults, 'defaults').run).toEqual({ shell: 'bash' });
      // No job-level group of its own: the workflow's group keeps two money runs from overlapping.
      expect(value.concurrency, id).toBeUndefined();
      expect(value['timeout-minutes'], id).toBeLessThanOrEqual(360);
    }
  });
});

describe('pipeline-money.yml and a campaign own spending (D-945)', () => {
  function ownStep(stepId: string): YamlMap {
    const found = steps(job('own-spending')).find((step) => step.id === stepId);
    if (found === undefined) {
      throw new Error(`own-spending has no step ${stepId}`);
    }
    return found;
  }

  it('the daily own-spending job runs at 27 13 * * *', () => {
    const schedule = Array.isArray(on().schedule) ? (on().schedule as unknown[]) : [];
    expect(schedule.map((entry) => asMap(entry, 'schedule entry').cron)).toContain(
      OWN_SPENDING_DAILY,
    );
    const own = job('own-spending');
    expect(condition(own)).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && github.event.schedule == '${OWN_SPENDING_DAILY}' && needs.reports-pull.result != 'failure' }}`,
    );
    expect(own.environment).toBe('staging');
    expect(own.needs).toBe('reports-pull');
    expect(own.container).toBeUndefined();
    expect(own['timeout-minutes']).toBeLessThanOrEqual(360);
    // Only this job answers its cron, and no other scheduled job runs its two commands.
    for (const [id, value] of Object.entries(jobs())) {
      if (id === 'own-spending' || id === 'reports-pull' || id === 'promote') continue;
      expect(condition(value), id).not.toContain(OWN_SPENDING_DAILY);
      expect(JSON.stringify(steps(value)), id).not.toContain('--own-spending');
    }
    const list = steps(own);
    const raw = stepOf(list, 'money-raw');
    const build = stepOf(list, 'money-build');
    const bundle = stepOf(list, 'money-bundle');
    expect(runOf(list[raw] ?? {})).toBe('pnpm run pipeline money-raw --own-spending');
    expect(runOf(list[build] ?? {})).toBe('pnpm run pipeline money-build --own-spending-only');
    expect(raw).toBeGreaterThan(-1);
    expect(build).toBe(raw + 1);
    expect(bundle).toBeGreaterThan(build);
    expect(runOf(list[bundle] ?? {})).toBe(
      'pnpm run pipeline money-bundle --exports-dir "$RUNNER_TEMP/money-exports" --artifact-dir "$RUNNER_TEMP/money-artifact"',
    );
    // The build waits for the raw read and the bundle for the build.
    expect(condition(ownStep('build'))).toBe('');
    expect(condition(ownStep('bundle'))).toBe(BUILD_SUCCEEDED);
    expect(
      runs(condition(ownStep('bundle')), {
        failedBefore: true,
        outcomes: { raw: 'success', build: 'failure' },
        vars: {},
      }),
    ).toBe(false);
    expect(
      runs(condition(ownStep('bundle')), {
        failedBefore: false,
        outcomes: { raw: 'success', build: 'success' },
        vars: {},
      }),
    ).toBe(true);
    expect(asMap(own.outputs, 'outputs').version).toBe('${{ steps.published.outputs.version }}');
    expect(list.some((step) => usesAction(step, 'actions/upload-artifact'))).toBe(false);
    expect(job('promote').needs).toContain('own-spending');
    expect(condition(job('promote'))).toContain("needs.own-spending.outputs.version != ''");
    expect(asMap(job('promote').env, 'promote env').VERSION).toContain(
      'needs.own-spending.outputs.version',
    );
  });

  it("the own-spending job reads the day's Form 6 and Form 24 notices last, unless the run was cancelled", () => {
    const list = steps(job('own-spending'));
    const notices = list.findIndex((step) => step.id === 'notices');
    expect(notices).toBe(list.length - 1);
    expect(notices).toBeGreaterThan(stepOf(list, 'money-bundle'));
    expect(runOf(ownStep('notices'))).toBe('pnpm run pipeline money-raw --notices');
    expect(condition(ownStep('notices'))).toBe('${{ !cancelled() }}');
    expect(
      runs(condition(ownStep('notices')), {
        failedBefore: true,
        outcomes: { raw: 'failure' },
        vars: {},
      }),
    ).toBe(true);
    // No other job reads the notices.
    for (const [id, value] of Object.entries(jobs())) {
      if (id === 'own-spending') continue;
      expect(JSON.stringify(steps(value)), id).not.toContain('--notices');
    }
  });

  it('the weekly money-bulk reads fec-oppexp', async () => {
    const { MONEY_BULK_DATASETS } = await import('../pipeline/money/bulk.ts');
    expect(MONEY_BULK_DATASETS).toContain('fec-oppexp');
    // The Monday chain bulk phase names no --datasets, so it reads every dataset of the list.
    const dispatchRun = runOf(steps(job('dispatch')).find((step) => step.id === 'run') ?? {});
    expect(dispatchRun).toContain(
      'bulk) p money-bulk; p money-links; echo "next=raw" >> "$GITHUB_OUTPUT" ;;',
    );
    // The daily spending-by-others run names its two datasets only.
    const daily = steps(job('daily'));
    expect(runOf(daily[stepOf(daily, 'money-bulk')] ?? {})).not.toContain('fec-oppexp');
    // The source entry names the weekly job as its schedule.
    const sources = parse(readFileSync(join(repoRoot(), 'data', 'sources.yaml'), 'utf8')) as {
      id: string;
      cadence?: string;
      schedule?: unknown;
    }[];
    const entry = sources.find((source) => source.id === 'fec-oppexp');
    expect(entry?.cadence).toBe('weekly');
    expect(entry?.schedule).toEqual({
      workflow: 'pipeline-money.yml',
      job: 'weekly',
      cron: '37 10 * * 1',
    });
  });
});
