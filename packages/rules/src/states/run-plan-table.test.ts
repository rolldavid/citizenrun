import { GENERIC_RUN_PLAN_STEPS, genericRunPlanTemplate } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../run-plan.ts';
import { assertRunPlanTemplate, selectRunPlan } from './run-plan-table.ts';
import type { RunPlanTable } from './run-plan-table.ts';

const NOTE = {
  quote: 'Fixture rule text.',
  sourceUrl: 'https://example.test/fixture-statute',
  ruleCitation: 'Fixture Code 1-1',
};

function fixtureTemplate(validFrom: string, note: string): RunPlanTemplate {
  const t = genericRunPlanTemplate('ZZ');
  return {
    ...t,
    validFrom,
    steps: t.steps.map((step) =>
      step.id === 'check_eligibility' ? { ...step, note: { ...NOTE, quote: note } } : step,
    ),
  };
}

const COUNTY = fixtureTemplate('2024-01-01', 'county');
const ALL = fixtureTemplate('2024-01-01', 'all');
const INDEPENDENT = fixtureTemplate('2024-01-01', 'independent');
const OLD = fixtureTemplate('2024-01-01', 'old');
const NEW = fixtureTemplate('2026-07-01', 'new');

const TABLE: RunPlanTable = [
  {
    officeTypes: ['county-commission'],
    tracks: 'all',
    versions: [{ validFrom: COUNTY.validFrom, validTo: null, rule: COUNTY }],
  },
  {
    officeTypes: 'all',
    tracks: ['independent'],
    versions: [{ validFrom: INDEPENDENT.validFrom, validTo: null, rule: INDEPENDENT }],
  },
  {
    officeTypes: 'all',
    tracks: 'all',
    versions: [{ validFrom: ALL.validFrom, validTo: null, rule: ALL }],
  },
];

const VERSIONED: RunPlanTable = [
  {
    officeTypes: 'all',
    tracks: 'all',
    versions: [
      { validFrom: OLD.validFrom, validTo: '2026-06-30', rule: OLD },
      { validFrom: NEW.validFrom, validTo: null, rule: NEW },
    ],
  },
];

function withSteps(steps: RunPlanTemplateStep[]): RunPlanTemplate {
  return { ...genericRunPlanTemplate('ZZ'), steps };
}

function genericSteps(): RunPlanTemplateStep[] {
  return GENERIC_RUN_PLAN_STEPS.map((step) => ({ ...step, formKinds: [...step.formKinds] }));
}

const COMMITTEE: RunPlanTemplateStep = {
  id: 'register_committee',
  when: 'always',
  anchor: null,
  offsetDays: 0,
  ruleCitation: null,
  formKinds: ['finance_registration'],
  note: NOTE,
};

function replaceStep(id: string, change: Partial<RunPlanTemplateStep>): RunPlanTemplate {
  return withSteps(genericSteps().map((step) => (step.id === id ? { ...step, ...change } : step)));
}

describe('selectRunPlan', () => {
  it('a named group wins over all', () => {
    expect(selectRunPlan(TABLE, 'county-commission', 'party_primary', '2026-03-03')).toBe(COUNTY);
    expect(selectRunPlan(TABLE, 'county-commission', 'independent', '2026-03-03')).toBe(COUNTY);
    expect(selectRunPlan(TABLE, 'sheriff', 'party_primary', '2026-03-03')).toBe(ALL);
  });

  it('tracks filter', () => {
    const table = TABLE.slice(1);
    expect(selectRunPlan(table, 'sheriff', 'independent', '2026-03-03')).toBe(INDEPENDENT);
    expect(selectRunPlan(table, 'sheriff', 'party_primary', '2026-03-03')).toBe(ALL);
    expect(selectRunPlan(table, 'sheriff', null, '2026-03-03')).toBe(ALL);
    expect(selectRunPlan(table.slice(0, 1), 'sheriff', 'party_primary', '2026-03-03')).toBeNull();
    expect(selectRunPlan(table.slice(0, 1), 'sheriff', null, '2026-03-03')).toBeNull();
  });

  it('a group listing null answers a call with no track', () => {
    const table: RunPlanTable = [
      { officeTypes: 'all', tracks: [null], versions: TABLE[1]?.versions ?? [] },
    ];
    expect(selectRunPlan(table, 'sheriff', null, '2026-03-03')).toBe(INDEPENDENT);
    expect(selectRunPlan(table, 'sheriff', 'independent', '2026-03-03')).toBeNull();
  });

  it('before the first validFrom is null', () => {
    expect(selectRunPlan(TABLE, 'sheriff', null, '2023-12-31')).toBeNull();
    expect(selectRunPlan(TABLE, 'sheriff', null, '2024-01-01')).toBe(ALL);
    expect(selectRunPlan([], 'sheriff', null, '2026-03-03')).toBeNull();
  });

  it('two versions select by date', () => {
    expect(selectRunPlan(VERSIONED, 'sheriff', null, '2026-06-30')).toBe(OLD);
    expect(selectRunPlan(VERSIONED, 'sheriff', null, '2026-07-01')).toBe(NEW);
  });
});

describe('assertRunPlanTemplate', () => {
  it('the generic template passes its own check', () => {
    expect(() => {
      assertRunPlanTemplate(genericRunPlanTemplate('ZZ'), 'ZZ');
    }).not.toThrow();
  });

  it('a template with the committee step after prepare_declaration passes', () => {
    const steps = genericSteps();
    steps.splice(4, 0, COMMITTEE);
    expect(() => {
      assertRunPlanTemplate(withSteps(steps), 'ZZ');
    }).not.toThrow();
  });

  it('assertRunPlanTemplate refuses', () => {
    const refusals: [string, RunPlanTemplate, RegExp][] = [
      [
        'an unknown step id',
        withSteps([...genericSteps(), { ...COMMITTEE, id: 'buy_lawn_signs' }]),
        /schema: steps\.7\.id: Not a step id/,
      ],
      [
        'a missing generic id',
        withSteps(genericSteps().filter((step) => step.id !== 'pay_filing_fee')),
        /generic_steps: pay_filing_fee is missing/,
      ],
      [
        'two generic ids swapped',
        (() => {
          const steps = genericSteps();
          const [a, b] = [steps[4], steps[5]];
          if (a === undefined || b === undefined) throw new Error('fixture');
          steps[4] = b;
          steps[5] = a;
          return withSteps(steps);
        })(),
        /generic_order/,
      ],
      [
        'register_committee before prepare_declaration',
        (() => {
          const steps = genericSteps();
          steps.splice(3, 0, COMMITTEE);
          return withSteps(steps);
        })(),
        /committee_position: register_committee must follow prepare_declaration/,
      ],
      [
        'offsetDays: 3 with ruleCitation: null',
        replaceStep('file_paperwork', { offsetDays: 3, ruleCitation: null }),
        /schema: steps\.5\.ruleCitation: An offset needs the rule/,
      ],
      [
        'a note with an http: URL',
        replaceStep('check_eligibility', {
          note: { ...NOTE, sourceUrl: 'http://example.test/fixture-statute' },
        }),
        /schema: steps\.0\.note\.sourceUrl/,
      ],
      [
        'notarizationCents: -1',
        { ...genericRunPlanTemplate('ZZ'), notarizationCents: -1 },
        /schema: notarizationCents/,
      ],
      [
        'campaignFundsChildcare with an empty quote',
        {
          ...genericRunPlanTemplate('ZZ'),
          campaignFundsChildcare: { allowed: true, citation: 'Fixture Code 1-2', quote: '' },
        },
        /schema: campaignFundsChildcare\.quote/,
      ],
      [
        'a changed anchor without a note',
        replaceStep('collect_signatures', { anchor: 'closes_on' }),
        /anchor_note: collect_signatures changes its anchor/,
      ],
      [
        'a generic step with another when',
        replaceStep('pay_filing_fee', { when: 'always' }),
        /generic_when: pay_filing_fee/,
      ],
      [
        'a generic step with other form kinds',
        replaceStep('prepare_declaration', { formKinds: ['declaration', 'other'] }),
        /generic_form_kinds: prepare_declaration/,
      ],
      [
        'a committee step with another when',
        (() => {
          const steps = genericSteps();
          steps.splice(4, 0, { ...COMMITTEE, when: 'fee' });
          return withSteps(steps);
        })(),
        /committee_step/,
      ],
      ['another state', genericRunPlanTemplate('NC'), /state: the template is for NC/],
    ];
    for (const [name, template, message] of refusals) {
      expect(() => {
        assertRunPlanTemplate(template, 'ZZ');
      }, name).toThrow(message);
    }
  });

  it('a changed anchor with a note quoting the rule passes', () => {
    expect(() => {
      assertRunPlanTemplate(
        replaceStep('collect_signatures', { anchor: 'closes_on', note: NOTE }),
        'ZZ',
      );
    }).not.toThrow();
  });
});
