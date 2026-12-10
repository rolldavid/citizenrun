import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RecordsAuditsFileSchema, parseDataYaml } from '../lib/data-files.ts';
import type { RecordsAuditsFile } from '../lib/data-files.ts';
import {
  bodyAuditFacts,
  checkAuditFile,
  computeRunResult,
  labelSampleResult,
  linesResult,
  monthlyResult,
  recallResult,
} from './audit-check.ts';
import { auditState } from './bodies.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'audit');

function raw(name: string): unknown {
  const path = join(FIXTURES, name);
  return parseDataYaml(readFileSync(path, 'utf8'), path);
}

function load(name: string): RecordsAuditsFile {
  return RecordsAuditsFileSchema.parse(raw(name));
}

function verdicts(correct: number, errorsAt: readonly number[] = []): ('correct' | 'error')[] {
  return Array.from({ length: correct + errorsAt.length }, (_, i) =>
    errorsAt.includes(i) ? 'error' : 'correct',
  );
}

function trues(n: number): boolean[] {
  return Array.from({ length: n }, () => true);
}

function ownerRun(file: RecordsAuditsFile): RecordsAuditsFile['runs'][number] {
  const run = file.runs.find((entry) => entry.recall_by === 'owner');
  if (run === undefined) throw new Error('fixture has no owner run');
  return run;
}

describe('labelSampleResult', () => {
  it('65 correct verdicts pass', () => {
    expect(labelSampleResult(verdicts(65))).toBe('passed');
  });
  it('64 correct are in progress', () => {
    expect(labelSampleResult(verdicts(64))).toBe('in_progress');
  });
  it('one error at 65 then 45 correct passes', () => {
    expect(labelSampleResult(verdicts(64, [20]))).toBe('in_progress');
    expect(labelSampleResult(verdicts(109, [20]))).toBe('passed');
  });
  it('one error at 100 is in progress', () => {
    expect(labelSampleResult(verdicts(99, [3]))).toBe('in_progress');
  });
  it('a second error fails', () => {
    expect(labelSampleResult(verdicts(63, [3, 40]))).toBe('failed');
    expect(labelSampleResult(verdicts(0, [0, 1]))).toBe('failed');
    // Every verdict is read: an error after 65 correct still counts.
    expect(labelSampleResult(verdicts(108, [70, 100]))).toBe('failed');
  });
  it('an empty sheet is in progress', () => {
    expect(labelSampleResult([])).toBe('in_progress');
  });
});

describe('linesResult', () => {
  it('one false line fails the run', () => {
    expect(linesResult([...trues(29), false])).toBe('failed');
    expect(linesResult([false])).toBe('failed');
  });
  it('29 true lines are in progress', () => {
    expect(linesResult(trues(29))).toBe('in_progress');
  });
  it('30 true pass', () => {
    expect(linesResult(trues(30))).toBe('passed');
  });
});

describe('recallResult', () => {
  const none = { belongs_under: null };
  const miss = { belongs_under: 'climate' };
  it('two recall misses fail', () => {
    expect(recallResult([miss, miss, ...Array.from({ length: 28 }, () => none)])).toBe('failed');
  });
  it('one miss in 30 passes', () => {
    expect(recallResult([miss, ...Array.from({ length: 29 }, () => none)])).toBe('passed');
  });
  it('an empty recall list passes', () => {
    expect(recallResult([])).toBe('passed');
  });
});

describe('monthlyResult', () => {
  it('monthly: no error passes, one error passes only at 110, two fail', () => {
    expect(monthlyResult(verdicts(60))).toBe('passed');
    expect(monthlyResult(verdicts(1))).toBe('passed');
    expect(monthlyResult([])).toBe('in_progress');
    expect(monthlyResult(verdicts(59, [4]))).toBe('in_progress');
    expect(monthlyResult(verdicts(108, [4]))).toBe('in_progress');
    expect(monthlyResult(verdicts(109, [4]))).toBe('passed');
    expect(monthlyResult(verdicts(58, [4, 5]))).toBe('failed');
  });
});

describe('computeRunResult', () => {
  it('computes each fixture run as it states', () => {
    const expected: Record<string, string> = {
      'zz-passed.yaml': 'passed',
      'zz-one-error-65.yaml': 'in_progress',
      'zz-one-error-110.yaml': 'passed',
      'zz-two-errors.yaml': 'failed',
      'zz-false-line.yaml': 'failed',
      'zz-recall-two-misses.yaml': 'failed',
      'zz-unsigned-composition.yaml': 'in_progress',
      'zz-monthly.yaml': 'passed',
    };
    for (const [name, result] of Object.entries(expected)) {
      expect(computeRunResult(ownerRun(load(name))), name).toBe(result);
    }
  });

  it('an unsigned composition report keeps the status in progress', () => {
    const run = ownerRun(load('zz-unsigned-composition.yaml'));
    expect(run.composition_signed_on).toBeNull();
    expect(computeRunResult(run)).toBe('in_progress');
    expect(computeRunResult({ ...run, composition_signed_on: '2027-01-20' })).toBe('passed');
  });

  it('an agent run is always in progress', () => {
    const [agent] = load('zz-agent-run.yaml').runs;
    if (agent === undefined) throw new Error('fixture');
    expect(computeRunResult(agent)).toBe('in_progress');
    // Whatever it holds.
    const owner = ownerRun(load('zz-passed.yaml'));
    expect(computeRunResult({ ...owner, recall_by: 'agent' })).toBe('in_progress');
  });
});

describe('checkAuditFile', () => {
  it('refuses an agent run stating passed, in the schema and in the check', () => {
    expect(RecordsAuditsFileSchema.safeParse(raw('zz-agent-run-passed.yaml')).success).toBe(false);
    const file = load('zz-agent-run.yaml');
    const typed: RecordsAuditsFile = {
      body: file.body,
      runs: file.runs.map((run) => ({ ...run, result: 'passed' as const })),
    };
    const checked = checkAuditFile(typed);
    expect(checked.agentPassed).toBe(1);
    expect(checked.mismatches).toBe(1);
  });

  it('counts a mismatch for stated-mismatch.yaml', () => {
    const checked = checkAuditFile(load('zz-stated-mismatch.yaml'));
    expect(checked.mismatches).toBe(1);
    expect(checked.agentPassed).toBe(0);
    expect(checked.runs.find((run) => run.recallBy === 'owner')).toMatchObject({
      stated: 'passed',
      computed: 'in_progress',
    });
  });

  it('accepts every other fixture file', () => {
    for (const name of readdirSync(FIXTURES).filter((n) => n.endsWith('.yaml'))) {
      if (name === 'zz-agent-run-passed.yaml' || name === 'zz-stated-mismatch.yaml') continue;
      const checked = checkAuditFile(load(name));
      expect(checked.mismatches, name).toBe(0);
      expect(checked.agentPassed, name).toBe(0);
    }
  });
});

describe('bodyAuditFacts', () => {
  it('no owner run gives none', () => {
    expect(bodyAuditFacts(null)).toEqual({
      auditStatus: 'none',
      auditedOn: null,
      compositionSignedOn: null,
      ownerRunId: null,
      recall: { passed: false, runId: null, misses: null },
    });
    const facts = bodyAuditFacts(load('zz-agent-run.yaml'));
    expect(facts.auditStatus).toBe('none');
    expect(facts.recall).toEqual({
      passed: true,
      runId: '00000000-0000-4000-8000-000000000001',
      misses: 1,
    });
  });

  it('the newest owner run decides', () => {
    const passed = load('zz-passed.yaml');
    const failed = ownerRun(load('zz-two-errors.yaml'));
    const later: RecordsAuditsFile = {
      body: passed.body,
      runs: [...passed.runs, { ...failed, drawn_on: '2027-03-01' }],
    };
    expect(bodyAuditFacts(later).auditStatus).toBe('failed');
    expect(bodyAuditFacts(later).ownerRunId).toBe(failed.run_id);
    const earlier: RecordsAuditsFile = {
      body: passed.body,
      runs: [{ ...failed, drawn_on: '2026-12-01' }, ...passed.runs],
    };
    expect(bodyAuditFacts(earlier).auditStatus).toBe('passed');
    // On the same date, the later in the file.
    const sameDay: RecordsAuditsFile = {
      body: passed.body,
      runs: [...passed.runs, { ...failed, drawn_on: '2027-01-10' }],
    };
    expect(bodyAuditFacts(sameDay).auditStatus).toBe('failed');
  });

  it('auditedOn is the passed run composition_signed_on', () => {
    const passed = load('zz-passed.yaml');
    expect(ownerRun(passed).drawn_on).toBe('2027-01-10');
    expect(bodyAuditFacts(passed)).toMatchObject({
      auditStatus: 'passed',
      auditedOn: '2027-01-20',
      compositionSignedOn: '2027-01-20',
    });
    for (const name of [
      'zz-one-error-65.yaml',
      'zz-two-errors.yaml',
      'zz-unsigned-composition.yaml',
    ]) {
      expect(bodyAuditFacts(load(name)).auditedOn, name).toBeNull();
    }
    expect(bodyAuditFacts(load('zz-one-error-65.yaml')).compositionSignedOn).toBe('2027-01-20');
  });

  it('recall comes from the newest agent run', () => {
    const passed = load('zz-passed.yaml');
    const [agent] = passed.runs;
    if (agent === undefined) throw new Error('fixture');
    const recall = agent.recall.map((entry, k) => ({
      ...entry,
      belongs_under: k < 2 ? ('climate' as const) : null,
    }));
    const file: RecordsAuditsFile = {
      body: passed.body,
      runs: [
        ...passed.runs,
        {
          ...agent,
          run_id: '00000000-0000-4000-8000-000000000099',
          drawn_on: '2027-02-01',
          recall,
        },
      ],
    };
    expect(bodyAuditFacts(passed).recall).toEqual({
      passed: true,
      runId: agent.run_id,
      misses: 1,
    });
    expect(bodyAuditFacts(file).recall).toEqual({
      passed: false,
      runId: '00000000-0000-4000-8000-000000000099',
      misses: 2,
    });
    // The owner's recall draw does not set it.
    expect(bodyAuditFacts(file).auditStatus).toBe('passed');
  });

  it('bodyAuditFacts agrees with auditState', () => {
    let compared = 0;
    for (const name of readdirSync(FIXTURES).filter((n) => n.endsWith('.yaml'))) {
      const parsed = RecordsAuditsFileSchema.safeParse(raw(name));
      if (!parsed.success) continue;
      const checked = checkAuditFile(parsed.data);
      if (checked.mismatches !== 0 || checked.agentPassed !== 0) continue;
      const facts = bodyAuditFacts(parsed.data);
      const state = auditState(parsed.data);
      expect(facts.auditStatus, name).toBe(state.status);
      expect(facts.auditedOn, name).toBe(state.auditedOn);
      compared += 1;
    }
    expect(compared).toBe(9);
  });
});
