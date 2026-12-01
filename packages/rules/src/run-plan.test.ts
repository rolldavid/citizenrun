import { genericRunPlanTemplate } from '@citizenrun/shared';
import type { RunPlanTemplate as SharedRunPlanTemplate } from '@citizenrun/shared';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { rulesFor } from './index.ts';
import { TRAINING_LINKS, runPlanTemplate } from './run-plan.ts';
import type { RunPlanTemplate } from './run-plan.ts';
import { ncRules } from './states/nc.ts';
import { STATE_MODULES } from './states/index.ts';
import { assertRunPlanTemplate } from './states/run-plan-table.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runPlanTemplate', () => {
  it("every state module answers null or a template of its own state's that passes the state-template check", () => {
    const codes = [...STATE_MODULES.keys()];
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      const answers = [
        rulesFor(code)?.runPlan('county-commission', 'nonpartisan', '2027-03-01') ?? null,
        runPlanTemplate(code, 'county-commission', 'party_primary', '2027-03-01'),
      ];
      for (const answer of answers) {
        if (answer !== null) {
          expect(answer.state).toBe(code);
          expect(() => {
            assertRunPlanTemplate(answer, code);
          }).not.toThrow();
        }
      }
    }
  });

  it('a state with no module answers null', () => {
    expect(runPlanTemplate('ZZ', 'county-commission', null, '2027-03-01')).toBeNull();
  });

  it("the call reaches the state's module", () => {
    const spy = vi.spyOn(ncRules, 'runPlan').mockReturnValue(genericRunPlanTemplate('NC'));
    expect(runPlanTemplate('NC', 'county-commission', 'nonpartisan', '2027-03-01')).toEqual(
      genericRunPlanTemplate('NC'),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('county-commission', 'nonpartisan', '2027-03-01');
    // Another state's module is not asked.
    expect(runPlanTemplate('WA', 'county-commission', 'nonpartisan', '2027-03-01')?.state).toBe(
      'WA',
    );
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('training referrals hide when empty', () => {
    expect(TRAINING_LINKS).toEqual([]);
    expect(Object.isFrozen(TRAINING_LINKS)).toBe(true);
  });

  it("the template types are shared's", () => {
    expectTypeOf<RunPlanTemplate>().toEqualTypeOf<SharedRunPlanTemplate>();
  });
});
