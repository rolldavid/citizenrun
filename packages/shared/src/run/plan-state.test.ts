import { describe, expect, it } from 'vitest';
import { PlanStateSchema, countStepsDone, readPlanState } from './plan-state.ts';

const DEFAULTS = { steps: {}, petition: null, filed: false };

const FULL = {
  steps: {
    check_eligibility: { done: true, done_at: '2027-03-01T10:00:00.000Z' },
    collect_signatures: { done: false, done_at: null },
  },
  petition: { collected: 120, updated_at: '2027-03-02T10:00:00.000Z' },
  filed: true,
};

describe('plan_state', () => {
  it('the column default is valid', () => {
    expect(PlanStateSchema.parse({})).toEqual({});
  });

  it('a full state parses', () => {
    expect(PlanStateSchema.parse(FULL)).toEqual(FULL);
  });

  it('refusals', () => {
    const refused: { name: string; value: unknown }[] = [
      {
        name: 'not done with a time',
        value: {
          steps: { check_eligibility: { done: false, done_at: '2027-03-01T10:00:00.000Z' } },
        },
      },
      {
        name: 'too many',
        value: { petition: { collected: 1_000_001, updated_at: FULL.petition.updated_at } },
      },
      {
        name: 'a fraction',
        value: { petition: { collected: 1.5, updated_at: FULL.petition.updated_at } },
      },
      { name: 'a step key Bad', value: { steps: { Bad: { done: true, done_at: null } } } },
      { name: 'a form detail', value: { legal_name: 'x' } },
      {
        name: 'a step with a note',
        value: { steps: { check_eligibility: { done: true, done_at: null, note: 'x' } } },
      },
      {
        name: 'a negative count',
        value: { petition: { collected: -1, updated_at: FULL.petition.updated_at } },
      },
      {
        name: 'a local time',
        value: { steps: { check_eligibility: { done: true, done_at: '2027-03-01T10:00:00' } } },
      },
    ];
    for (const { name, value } of refused) {
      expect(PlanStateSchema.safeParse(value).success, name).toBe(false);
    }
  });

  it('a done step may lack its time', () => {
    expect(
      PlanStateSchema.safeParse({ steps: { check_eligibility: { done: true, done_at: null } } })
        .success,
    ).toBe(true);
  });

  it('readPlanState({}) gives the defaults', () => {
    expect(readPlanState({})).toEqual(DEFAULTS);
    expect(readPlanState({ petition: null })).toEqual(DEFAULTS);
  });

  it('an invalid value reads as the defaults', () => {
    for (const value of [
      null,
      undefined,
      'x',
      [],
      { filed: 'yes' },
      { steps: { Bad: { done: true, done_at: null } } },
      { legal_name: 'x' },
    ]) {
      expect(() => readPlanState(value)).not.toThrow();
      expect(readPlanState(value), JSON.stringify(value)).toEqual(DEFAULTS);
    }
  });

  it('snake_case keys map to camelCase', () => {
    const read = readPlanState(FULL);
    expect(read).toStrictEqual({
      steps: {
        check_eligibility: { done: true, doneAt: '2027-03-01T10:00:00.000Z' },
        collect_signatures: { done: false, doneAt: null },
      },
      petition: { collected: 120, updatedAt: '2027-03-02T10:00:00.000Z' },
      filed: true,
    });
    const text = JSON.stringify(read);
    expect(text).not.toContain('done_at');
    expect(text).not.toContain('updated_at');
    expect(Object.keys(read.steps)).toEqual(['check_eligibility', 'collect_signatures']);
  });

  it('the reader returns a copy', () => {
    const stored = structuredClone(FULL);
    const first = readPlanState(stored);
    const step = first.steps.check_eligibility;
    if (step === undefined) {
      throw new Error('the step is missing');
    }
    step.done = false;
    expect(stored.steps.check_eligibility.done).toBe(true);
    expect(readPlanState(stored).steps.check_eligibility?.done).toBe(true);
    expect(first.petition).not.toBe(stored.petition);
  });

  it('countStepsDone counts done steps', () => {
    expect(countStepsDone(readPlanState(FULL))).toBe(1);
    expect(
      countStepsDone(
        readPlanState({
          steps: {
            check_eligibility: { done: true, done_at: '2027-03-01T10:00:00.000Z' },
            choose_ballot_line: { done: true, done_at: null },
            file_paperwork: { done: false, done_at: null },
          },
        }),
      ),
    ).toBe(2);
    expect(countStepsDone(readPlanState({}))).toBe(0);
  });

  it('a stored step the plan no longer lists still counts', () => {
    expect(
      countStepsDone(readPlanState({ steps: { retired_step: { done: true, done_at: null } } })),
    ).toBe(1);
  });
});
