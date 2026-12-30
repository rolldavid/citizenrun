import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from '../lib/paths.ts';
import { UNCOVERED, readEngineWorkflows, readWorkflow } from './workflows.ts';

const text = (cron: string, more = ''): string =>
  `${more}name: a\non:\n  schedule:\n    ${cron}\n  workflow_dispatch:\njobs: {}\n`;

describe('the timers of a workflow file', () => {
  it('gives a timer that says nothing about itself the defaults', () => {
    expect(readWorkflow('a.yml', text("- cron: '5 6 * * *' # daily: the reports"))).toEqual({
      file: 'a.yml',
      timers: [
        { cron: '5 6 * * *', timezone: null, catchUp: 'once', step: 'data', looksBack: false },
      ],
      group: 'a.yml',
      keepsWaiting: false,
      takesCatchUp: false,
      finishes: null,
    });
  });

  it('reads what a timer says, before what the file says', () => {
    const problems: string[] = [];
    const found = readWorkflow(
      'a.yml',
      text(
        "- cron: '5 6 * * *' # daily (D-1); engine: catch-up=each step=money looks-back\n    - cron: '9 6 * * *'\n      timezone: America/New_York",
        '# engine: step=people catch-up=none finishes=ai-batches/open/\n',
      ),
      problems,
    );
    expect(problems).toEqual([]);
    expect(found?.finishes).toBe('ai-batches/open/');
    expect(found?.timers).toEqual([
      { cron: '5 6 * * *', timezone: null, catchUp: 'each', step: 'money', looksBack: true },
      {
        cron: '9 6 * * *',
        timezone: 'America/New_York',
        catchUp: 'none',
        step: 'people',
        looksBack: false,
      },
    ]);
  });

  it('names a word it does not know and goes on with the default', () => {
    const problems: string[] = [];
    const found = readWorkflow(
      'a.yml',
      text("- cron: '5 6 * * *' # engine: catch-up=twice step=monny"),
      problems,
    );
    expect(found?.timers[0]).toMatchObject({ catchUp: 'once', step: 'data' });
    expect(problems).toEqual([
      'a.yml: "catch-up=twice" is not understood after "engine:"',
      'a.yml: "step=monny" is not understood after "engine:"',
    ]);
  });

  it('names a workflow that follows another one and has no timer, so that somebody decides', () => {
    for (const on of [
      'on:\n  workflow_run:\n    workflows: [a]\n',
      'on: workflow_run\n',
      'on: [push, workflow_run]\n',
    ]) {
      const problems: string[] = [];
      expect(readWorkflow('a.yml', `${on}jobs: {}\n`, problems)).toBeNull();
      expect(problems).toEqual([
        'a.yml: it follows another workflow and has no timer, so the switch does not cover it; ' +
          'name it in UNCOVERED with the reason, or give it a timer',
      ]);
    }
    const problems: string[] = [];
    readWorkflow(
      'a.yml',
      text("- cron: '5 6 * * *'\n  workflow_run:\n    workflows: [a]"),
      problems,
    );
    readWorkflow('a.yml', 'on:\n  push:\njobs: {}\n', problems);
    expect(problems).toEqual([]);
  });

  it('knows a workflow without a timer, and the group of a scheduled run', () => {
    expect(readWorkflow('a.yml', 'on:\n  push:\njobs: {}\n')).toBeNull();
    const group =
      "concurrency:\n  group: ${{ (github.event_name == 'workflow_dispatch' && inputs.states != '') && format('a-{0}', inputs.states) || 'a-all' }}\n  queue: max\n";
    expect(readWorkflow('a.yml', text("- cron: '5 6 * * *'", group))).toMatchObject({
      group: 'a-all',
      keepsWaiting: true,
    });
  });
});

describe('the workflows of this repository', () => {
  it('covers every workflow with a timer that is not left out by name', async () => {
    const { workflows, problems } = await readEngineWorkflows(repoRoot());
    expect(problems).toEqual([]);
    const files = workflows.map(({ file }) => file);
    expect(files).toEqual(expect.arrayContaining(['pipeline-bundle.yml', 'pipeline-money.yml']));
    expect(files.filter((file) => file in UNCOVERED)).toEqual([]);
    expect(files).not.toContain('ci.yml');
  });

  it('tells the year-end job since when it was missed, whatever ran after that', async () => {
    // Its pages have windows: a regular run on a later day does not stand in for one that ended.
    const { workflows } = await readEngineWorkflows(repoRoot());
    const yearEnd = workflows.find(({ file }) => file === 'pipeline-year-end-snapshots.yml');
    expect(yearEnd?.timers.map(({ looksBack }) => looksBack)).toEqual([true]);
  });
});

describe('the workflow of the valve', () => {
  const file = readFileSync(join(repoRoot(), '.github/workflows/engine-valve.yml'), 'utf8');
  const { jobs } = parse(file) as {
    jobs: {
      valve: { env: Record<string, string>; steps: { id?: string; if?: string; run?: string }[] };
    };
  };

  it('hands a trial on to the command, and makes one of every "as if"', () => {
    const script = jobs.valve.steps.find(({ id }) => id === 'valve')?.run ?? '';
    const told = (DRY_RUN: string, AS_IF: string): string =>
      execFileSync('bash', ['-ec', `pnpm() { echo "$@"; }\n${script}`], {
        env: { DRY_RUN, AS_IF },
        encoding: 'utf8',
      }).trim();
    const command = '--dir pipeline exec tsx engine/valve.ts';
    expect(told('false', '')).toBe(command);
    expect(told('true', '')).toBe(`${command} --dry-run`);
    expect(told('true', 'off')).toBe(`${command} --dry-run --as-if=off`);
    expect(jobs.valve.env.DRY_RUN).toBe(
      "${{ (inputs.dry_run || inputs.as_if) && 'true' || 'false' }}",
    );
  });

  it('writes down that the valve was to run and could not even be started', () => {
    expect(jobs.valve.steps.at(-1)).toEqual({
      if: "failure() && steps.look.outcome == 'success' && steps.valve.outcome == 'skipped'",
      run: 'node scripts/engine-look.ts --failed',
    });
  });
});
