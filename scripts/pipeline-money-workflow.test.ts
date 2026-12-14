import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from './lib/repo-root.ts';

// PIPE-wf-money: the weekly build and the daily state lobbying run (D-945).
const MONEY = '.github/workflows/pipeline-money.yml';
const WEEKLY = '37 10 * * 1';
const LOBBYING_DAILY = '47 10 * * *';
const STAGING_READY = "vars.RAILWAY_STAGING_READY == 'true'";
const CHANGED = "steps.lobbying.outputs.changed == 'true'";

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
const flow = asMap(parse(readFileSync(join(repoRoot(), MONEY), 'utf8')) as unknown, MONEY);
const jobs = asMap(flow.jobs, 'jobs');

function job(id: string): YamlMap {
  return asMap(jobs[id], `job ${id}`);
}

function steps(value: YamlMap): YamlMap[] {
  return Array.isArray(value.steps) ? value.steps.filter(isMap) : [];
}

function runOf(step: YamlMap): string {
  return typeof step.run === 'string' ? step.run.trim() : '';
}

function condition(value: YamlMap): string {
  return typeof value.if === 'string' ? value.if : '';
}

/** The index of the first step whose command runs `pnpm run pipeline <command>` (any flags). */
function stepOf(list: readonly YamlMap[], command: string): number {
  return list.findIndex((step) =>
    new RegExp(`pnpm (-s )?run pipeline ${command}( |$)`).test(runOf(step)),
  );
}

describe('pipeline-money.yml and state lobbying', () => {
  it('the Monday job runs money-lobbying after money-state and before money-bundle', () => {
    const weekly = job('weekly');
    expect(condition(weekly)).toContain(`github.event.schedule == '${WEEKLY}'`);
    const list = steps(weekly);
    const lobbying = stepOf(list, 'money-lobbying');
    expect(lobbying).toBeGreaterThan(-1);
    expect(runOf(list[lobbying] ?? {})).toBe('pnpm run pipeline money-lobbying --state all');
    // Unconditional: the weekly run reads every reviewed state whether or not a source changed.
    expect(list[lobbying]?.if).toBeUndefined();
    expect(lobbying).toBeGreaterThan(stepOf(list, 'money-build'));
    const state = stepOf(list, 'money-state');
    if (state !== -1) {
      expect(lobbying).toBeGreaterThan(state);
    }
    expect(lobbying).toBeLessThan(stepOf(list, 'money-bundle'));
  });

  it('the daily job runs money-lobbying --if-changed and builds the bundle only on changed=true', () => {
    const on = asMap(flow.on, 'on');
    const crons = (Array.isArray(on.schedule) ? on.schedule : []).map((entry) =>
      String(asMap(entry, 'schedule entry').cron),
    );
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
    for (const [id, value] of Object.entries(jobs)) {
      if (id === 'lobbying' || id === 'reports-pull' || id === 'promote') continue;
      expect(condition(asMap(value, id)), id).not.toContain(LOBBYING_DAILY);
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
    // Every step that builds or downloads waits for changed=true.
    for (const step of list.slice(test + 1)) {
      const uses = typeof step.uses === 'string' ? step.uses : '';
      if (runOf(step).includes('money-bundle') || uses.startsWith('actions/download-artifact@')) {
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
    expect(promote.needs).toEqual(['weekly', 'lobbying', 'daily']);
    expect(condition(promote)).toContain("needs.lobbying.outputs.version != ''");
  });

  it('a dispatch offers money-lobbying with the state input, checked before it is used', () => {
    const dispatchInputs = asMap(
      asMap(asMap(flow.on, 'on').workflow_dispatch, 'workflow_dispatch').inputs,
      'inputs',
    );
    expect(asMap(dispatchInputs.command, 'command').options).toContain('money-lobbying');
    expect(asMap(dispatchInputs.state, 'state')).toMatchObject({ type: 'string', default: 'all' });
    const dispatch = job('dispatch');
    expect(asMap(dispatch.env, 'env').STATE).toBe('${{ inputs.state }}');
    const script = steps(dispatch).map(runOf).join('\n');
    const check = script.indexOf("grep -Eq '^[A-Z]{2}(,[A-Z]{2})*$'");
    expect(check).toBeGreaterThan(-1);
    expect(
      script.indexOf(`'money-lobbying') p money-lobbying --state "$states" ;;`),
    ).toBeGreaterThan(check);
  });
});
