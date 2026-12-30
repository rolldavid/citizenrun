import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import { evaluate, fill } from './expression.ts';
import { catchUpProblems, withTwins, withoutTwins } from './twins.ts';
import { readEngineWorkflows } from './workflows.ts';

const PLAIN = `name: a
on:
  schedule:
    - cron: '5 6 * * *'
    - cron: '9 7 * * 1'
  workflow_dispatch:
    inputs:
      command:
        type: choice
        options: [weekly, daily]
        default: weekly

concurrency:
  group: \${{ (github.event_name == 'workflow_dispatch' && inputs.command == 'x') && 'b' || 'a' }}

jobs:
  # Runs when github.event.schedule == '5 6 * * *'.
  daily:
    if: vars.READY == 'true' && (github.event.schedule == '5 6 * * *' || (github.event_name == 'workflow_dispatch' && inputs.command == 'daily'))
    runs-on: ubuntu-24.04
    env:
      EVENT: \${{ github.event_name }}
    steps:
      - if: github.event.schedule != '9 7 * * 1' && github.event_name != 'workflow_dispatch'
        run: echo hello
  weekly:
    if: github.event.schedule == '9 7 * * 1' || (github.event_name == 'workflow_dispatch' && inputs.command == 'weekly')
    runs-on: ubuntu-24.04
    steps:
      - run: echo hello
`;

const context = (known: Record<string, string | null>) => ({
  lookup: (name: string) => known[name],
});

describe('an expression of a workflow', () => {
  it('works out what is known and keeps the rest', () => {
    const known = context({ 'github.event_name': 'schedule', 'inputs.a': null, 'inputs.b': 'X' });
    const cases: [string, unknown][] = [
      ["github.event_name == 'SCHEDULE'", { value: true }],
      ["inputs.a == ''", { value: true }],
      ["inputs.a || 'all'", { value: 'all' }],
      ["inputs.b && 'one' || 'two'", { value: 'one' }],
      ["!(inputs.a == '') || vars.READY == 'true'", { text: "vars.READY == 'true'" }],
      ["startsWith(inputs.b, 'x')", { value: true }],
      ['fromJSON(needs.plan.outputs.x)', { text: 'fromJSON(needs.plan.outputs.x)' }],
      ["'it''s'", { value: "it's" }],
    ];
    for (const [text, result] of cases) {
      expect(evaluate(text, known), text).toEqual(result);
    }
    expect(evaluate("vars.READY == 'true' && inputs.b", known, true)).toEqual({
      text: "vars.READY == 'true'",
    });
    expect(evaluate("vars.READY == 'true' && inputs.a", known, true)).toEqual({ value: false });
    expect(fill('a-${{ inputs.b }}-${{ github.run_id }}', known)).toBe('a-X-${{ github.run_id }}');
  });

  it('refuses what it cannot read', () => {
    for (const text of ['a ==', '(a', 'a b', 'a ? b']) {
      expect(() => evaluate(text, context({})), text).toThrow();
    }
  });
});

describe('the twins', () => {
  it('are written once, and taken away without a trace', () => {
    const twinned = withTwins(PLAIN);
    expect(twinned).toContain(
      "(github.event.schedule == '5 6 * * *' || inputs.catch_up == '5 6 * * *') ||",
    );
    expect(twinned).toContain("${{ inputs.catch_up && 'schedule' || github.event_name }}");
    expect(twinned).toContain("# Runs when github.event.schedule == '5 6 * * *'.");
    expect(twinned).toContain("group: ${{ (github.event_name == 'workflow_dispatch' && inputs");
    expect(withTwins(twinned)).toBe(twinned);
    expect(withoutTwins(twinned)).toBe(PLAIN);
    expect(catchUpProblems('a.yml', twinned)).toEqual([]);
  });

  it('names the command when a new timer has none', () => {
    expect(catchUpProblems('a.yml', PLAIN).join()).toContain('pnpm run engine:twins');
    const added = withTwins(PLAIN).replace(
      '  weekly:\n',
      "  new:\n    if: github.event.schedule == '9 7 * * 1'\n    runs-on: ubuntu-24.04\n    steps: []\n  weekly:\n",
    );
    expect(catchUpProblems('a.yml', added).join()).toContain('pnpm run engine:twins');
    expect(catchUpProblems('a.yml', withTwins(added))).toEqual([]);
  });

  it('finds an input that makes the caught-up run another one, and a fixed look back', () => {
    const plain = PLAIN.replace(
      'run: echo hello\n  weekly',
      'run: echo "${{ inputs.command }}"\n  weekly',
    );
    expect(catchUpProblems('a.yml', withTwins(plain)).join()).toContain('is "echo """');
    const fixed = PLAIN.replace('echo hello', 'echo $(date -u -d yesterday +%F)');
    expect(catchUpProblems('a.yml', withTwins(fixed)).join()).toContain('look-back.ts');
    expect(
      catchUpProblems('a.yml', withTwins(fixed.replace('+%F)', '+%F) # engine: fixed'))),
    ).toEqual([]);
  });
});

describe('the workflows of this repository', () => {
  it('do for a missed timer what they do for the timer', async () => {
    const { workflows } = await readEngineWorkflows(repoRoot());
    const problems: string[] = [];
    for (const { file } of workflows) {
      const text = await readFile(join(repoRoot(), '.github', 'workflows', file), 'utf8');
      problems.push(...catchUpProblems(file, text));
    }
    // A new timer or condition: `pnpm run engine:twins` writes what is missing.
    expect(problems).toEqual([]);
  });
});
