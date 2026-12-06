import { describe, expect, expectTypeOf, it } from 'vitest';
import type { FormKind } from '../schemas/civic.ts';
import {
  GENERIC_ANCHOR_FALLBACK,
  GENERIC_RUN_PLAN_STEPS,
  GENERIC_RUN_PLAN_VALID_FROM,
  RUN_STEP_IDS,
  RUN_STEP_ID_PATTERN,
  RunPlanTemplateSchema,
  RunPlanTemplateStepSchema,
  genericRunPlanTemplate,
  partisanStepHolds,
} from './steps.ts';
import type { RunPlanTemplate, RunPlanTemplateStep, RunStepAnchor } from './steps.ts';

const row = (
  id: string,
  when: RunPlanTemplateStep['when'],
  anchor: RunStepAnchor | null,
  formKinds: FormKind[],
): RunPlanTemplateStep => ({
  id,
  when,
  anchor,
  offsetDays: 0,
  ruleCitation: null,
  formKinds,
  note: null,
});

/** A state template of the fixture state, with register_committee after prepare_declaration. */
function stateTemplate(): RunPlanTemplate {
  const steps = genericRunPlanTemplate('NC').steps;
  return {
    ...genericRunPlanTemplate('NC'),
    validFrom: '2027-01-01',
    steps: [
      ...steps.slice(0, 4),
      {
        id: 'register_committee',
        when: 'always',
        anchor: 'closes_on',
        offsetDays: -10,
        ruleCitation: 'Fixture Stat. 1-2',
        formKinds: ['finance_registration'],
        note: null,
      },
      ...steps.slice(4),
    ],
  };
}

describe('L-run-steps', () => {
  it('eight step ids', () => {
    expect(RUN_STEP_IDS).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
      'register_committee',
    ]);
    for (const id of RUN_STEP_IDS) {
      expect(RUN_STEP_ID_PATTERN.test(id), id).toBe(true);
    }
  });

  it('the generic plan is the table of L-run-steps', () => {
    expect(GENERIC_RUN_PLAN_STEPS).toEqual([
      row('check_eligibility', 'always', null, []),
      row('choose_ballot_line', 'partisan', null, []),
      row('collect_signatures', 'signatures', 'petition_due', ['petition']),
      row('prepare_declaration', 'always', 'closes_on', ['declaration']),
      row('pay_filing_fee', 'fee', 'closes_on', []),
      row('file_paperwork', 'always', 'closes_on', []),
      row('confirm_on_ballot', 'always', null, []),
    ]);
    expect(GENERIC_RUN_PLAN_STEPS.map((step) => step.id)).not.toContain('register_committee');
  });

  it('the generic template parses', () => {
    const template = RunPlanTemplateSchema.parse(genericRunPlanTemplate('NC'));
    expect(template.state).toBe('NC');
    expect(template.validFrom).toBe(GENERIC_RUN_PLAN_VALID_FROM);
    expect(template.notarizationCents).toBeNull();
    expect(template.requiredAdsCents).toBeNull();
    expect(template.campaignFundsChildcare).toBeNull();
    expect(template.steps).toEqual(GENERIC_RUN_PLAN_STEPS);
  });

  it('the generic template is a copy', () => {
    const template = genericRunPlanTemplate('NC');
    template.steps[2]?.formKinds.push('other');
    expect(GENERIC_RUN_PLAN_STEPS[2]?.formKinds).toEqual(['petition']);
    expect(genericRunPlanTemplate('NC').steps[2]?.formKinds).toEqual(['petition']);
  });

  it('a state template may add register_committee with a cited offset', () => {
    expect(RunPlanTemplateSchema.safeParse(stateTemplate()).success).toBe(true);
    const withNote = stateTemplate();
    withNote.steps[0] = {
      ...row('check_eligibility', 'always', null, []),
      note: {
        quote: 'Fixture quote.',
        sourceUrl: 'https://example.test/fixture-rule',
        ruleCitation: null,
      },
    };
    expect(RunPlanTemplateSchema.safeParse(withNote).success).toBe(true);
  });

  it('template refusals', () => {
    const refusals: { name: string; change: (t: RunPlanTemplate) => unknown }[] = [
      {
        name: 'unknown id',
        change: (t) => {
          t.steps[0] = row('file_forms', 'always', null, []);
          return t;
        },
      },
      {
        name: 'duplicated id',
        change: (t) => {
          t.steps.push(row('file_paperwork', 'always', 'closes_on', []));
          return t;
        },
      },
      {
        name: 'uncited offset',
        change: (t) => {
          t.steps[3] = { ...row('prepare_declaration', 'always', 'closes_on', []), offsetDays: 3 };
          return t;
        },
      },
      {
        name: 'anchorless offset',
        change: (t) => {
          t.steps[0] = {
            ...row('check_eligibility', 'always', null, []),
            offsetDays: 2,
            ruleCitation: 'Fixture Stat. 1-2',
          };
          return t;
        },
      },
      { name: 'lower-case state', change: (t) => ({ ...t, state: 'nc' }) },
      { name: 'impossible date', change: (t) => ({ ...t, validFrom: '2027-02-30' }) },
      {
        name: 'note over http',
        change: (t) => {
          t.steps[0] = {
            ...row('check_eligibility', 'always', null, []),
            note: {
              quote: 'Fixture quote.',
              sourceUrl: 'http://example.test/x',
              ruleCitation: null,
            },
          };
          return t;
        },
      },
      { name: 'negative notarization', change: (t) => ({ ...t, notarizationCents: -1 }) },
      {
        name: 'extra step key',
        change: (t) => ({
          ...t,
          steps: t.steps.map((step, index) => (index === 0 ? { ...step, kind: 'x' } : step)),
        }),
      },
      {
        name: 'duplicated form kind',
        change: (t) => {
          t.steps[2] = row('collect_signatures', 'signatures', 'petition_due', [
            'petition',
            'petition',
          ]);
          return t;
        },
      },
      { name: 'no steps', change: (t) => ({ ...t, steps: [] }) },
      {
        name: 'unknown anchor',
        change: (t) => ({ ...t, steps: [{ ...t.steps[0], anchor: 'x' }] }),
      },
    ];
    for (const { name, change } of refusals) {
      expect(RunPlanTemplateSchema.safeParse(change(stateTemplate())).success, name).toBe(false);
    }
  });

  it('a step id must be in the vocabulary even when it has the form of one', () => {
    expect(RUN_STEP_ID_PATTERN.test('file_forms')).toBe(true);
    expect(RunPlanTemplateStepSchema.safeParse(row('file_forms', 'always', null, [])).success).toBe(
      false,
    );
  });

  it('a partisan step holds on a partisan office unless its election is nonpartisan-only', () => {
    expect(partisanStepHolds(true, ['party_primary', 'incumbent'])).toBe(true);
    expect(partisanStepHolds(true, ['independent'])).toBe(true);
    expect(partisanStepHolds(true, [])).toBe(true);
    expect(partisanStepHolds(true, null)).toBe(true);
    // D-959: a top-two election's one track serves every line, so there is no line to choose.
    expect(partisanStepHolds(true, ['nonpartisan'])).toBe(false);
    expect(partisanStepHolds(true, ['incumbent', 'nonpartisan'])).toBe(false);
    expect(partisanStepHolds(true, ['nonpartisan', 'write_in'])).toBe(false);
    expect(partisanStepHolds(false, ['party_primary'])).toBe(false);
    expect(partisanStepHolds(null, null)).toBe(false);
  });

  it('the generic fallback', () => {
    expect(GENERIC_ANCHOR_FALLBACK).toEqual({ collect_signatures: 'closes_on' });
  });

  it('the template types are exactly the contract shapes', () => {
    expectTypeOf<RunPlanTemplateStep>().toEqualTypeOf<{
      id: string;
      when: 'always' | 'partisan' | 'signatures' | 'fee';
      anchor: 'opens_on' | 'closes_on' | 'petition_opens' | 'petition_due' | 'election_date' | null;
      offsetDays: number;
      ruleCitation: string | null;
      formKinds: Array<'declaration' | 'petition' | 'finance_registration' | 'other'>;
      note: { quote: string; sourceUrl: string; ruleCitation: string | null } | null;
    }>();
    expectTypeOf<RunPlanTemplate>().toEqualTypeOf<{
      state: string;
      validFrom: string;
      steps: RunPlanTemplateStep[];
      notarizationCents: number | null;
      requiredAdsCents: number | null;
      campaignFundsChildcare: { allowed: boolean; citation: string; quote: string } | null;
    }>();
  });
});
