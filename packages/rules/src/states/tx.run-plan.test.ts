import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { TX_FIXTURES } from '../__fixtures__/tx/index.ts';
import { rulesFor } from '../rules-for.ts';
import type { RunPlanTemplate } from '../run-plan.ts';
import type { FixtureTrackExpect, RulesFixture, TrackKind } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { TX_RUN_PLANS } from './tx.run-plan.ts';

type Case = RulesFixture['cases'][number];

function fixtureCase(id: string): Case {
  const found = TX_FIXTURES.flatMap((fixture) => fixture.cases).find((c) => c.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

function planFor(c: Case, track: TrackKind): RunPlanTemplate {
  const plan = rulesFor('TX')?.runPlan(c.office.officeTypeId, track, c.contest.date) ?? null;
  if (plan === null) {
    throw new Error(`no run plan for ${c.id}`);
  }
  return plan;
}

const ANCHOR_KEYS = {
  opens_on: 'opensOn',
  closes_on: 'closesOn',
  petition_opens: 'petitionOpens',
  petition_due: 'petitionDue',
} as const satisfies Record<string, keyof FixtureTrackExpect>;

/** Every anchor the case's expected track states has a date there. */
function expectAnchorsDated(plan: RunPlanTemplate, c: Case, track: TrackKind): void {
  const expected = c.expect.find((e) => e.track === track);
  expect(expected).toBeDefined();
  for (const step of plan.steps) {
    if (step.anchor === null || step.anchor === 'election_date') {
      continue;
    }
    const key = ANCHOR_KEYS[step.anchor];
    if (expected !== undefined && key in expected) {
      expect(expected[key], `${c.id} ${step.id}`).not.toBeNull();
    }
  }
}

const IDS_WITH_COMMITTEE = [
  'check_eligibility',
  'choose_ballot_line',
  'collect_signatures',
  'prepare_declaration',
  'register_committee',
  'pay_filing_fee',
  'file_paperwork',
  'confirm_on_ballot',
];

function noteCitation(plan: RunPlanTemplate, id: string): string | null | undefined {
  return plan.steps.find((s) => s.id === id)?.note?.ruleCitation;
}

describe('Texas run plans', () => {
  it('a party-primary filer', () => {
    // The newest party-primary case: the 2028 primary, on or after the template's validFrom.
    const c = fixtureCase('tx-2028-countyCommissioner-party-primary');
    expect(c.contest).toEqual({ date: '2028-03-07', kind: 'primary', party: 'republican' });
    const plan = planFor(c, 'party_primary');
    expect(RunPlanTemplateSchema.parse(plan)).toEqual(plan);
    expect(() => {
      assertRunPlanTemplate(plan, 'TX');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_COMMITTEE);
    // The petition in lieu of the fee goes with the application (§ 172.021(b)).
    expect(plan.steps.map((s) => s.anchor)).toEqual([
      null,
      null,
      'closes_on',
      'closes_on',
      null,
      'closes_on',
      'closes_on',
      null,
    ]);
    expect(noteCitation(plan, 'collect_signatures')).toBe('Tex. Elec. Code § 172.021(b)');
    expect(noteCitation(plan, 'prepare_declaration')).toBe(
      'Tex. Elec. Code § 141.031(a)(2); Tex. Elec. Code § 52.031',
    );
    expect(noteCitation(plan, 'register_committee')).toBe('Tex. Elec. Code § 253.031(a)');
    expectAnchorsDated(plan, c, 'party_primary');
  });

  it('an independent filer', () => {
    const c = fixtureCase('tx-2028-countyCommissioner-independent');
    expect(c.contest).toEqual({ date: '2028-11-07', kind: 'general', party: null });
    const plan = planFor(c, 'independent');
    expect(RunPlanTemplateSchema.parse(plan)).toEqual(plan);
    expect(() => {
      assertRunPlanTemplate(plan, 'TX');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_COMMITTEE);
    // The declaration of intent closes with the primary filing period; the application and its
    // petition are due 30 days after the runoff primary (§ 142.006(a)).
    expect(plan.steps.map((s) => s.anchor)).toEqual([
      null,
      null,
      'petition_due',
      'closes_on',
      null,
      'closes_on',
      'petition_due',
      null,
    ]);
    expect(noteCitation(plan, 'collect_signatures')).toBe('Tex. Elec. Code § 142.009');
    expect(noteCitation(plan, 'prepare_declaration')).toBe(
      'Tex. Elec. Code § 142.002(b); Tex. Elec. Code § 52.031',
    );
    expect(noteCitation(plan, 'file_paperwork')).toBe('Tex. Elec. Code § 142.006(a)');
    expectAnchorsDated(plan, c, 'independent');
  });

  it('a home-rule city filer gets the charter notes', () => {
    const c = fixtureCase('tx-2027-november-city');
    const plan = planFor(c, 'nonpartisan');
    expect(() => {
      assertRunPlanTemplate(plan, 'TX');
    }).not.toThrow();
    expect(noteCitation(plan, 'prepare_declaration')).toBe(
      'Tex. Elec. Code § 143.005(a); Tex. Elec. Code § 52.031',
    );
    expect(noteCitation(plan, 'pay_filing_fee')).toBe('Tex. Elec. Code § 143.005(c)');
    expectAnchorsDated(plan, c, 'nonpartisan');
  });

  it('a county or precinct chair gets no campaign treasurer step', () => {
    const c = fixtureCase('tx-2028-precinct-chair');
    const plan = planFor(c, 'party_primary');
    expect(() => {
      assertRunPlanTemplate(plan, 'TX');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).not.toContain('register_committee');
    expect(noteCitation(plan, 'prepare_declaration')).toBe(
      'Tex. Elec. Code § 141.031(a)(2); Tex. Elec. Code § 52.031',
    );
  });

  it('scoring, with no track, reads the template of the group for every track', () => {
    const plan = rulesFor('TX')?.runPlan('county-commission', null, '2026-12-01') ?? null;
    expect(plan?.steps.map((s) => s.id)).toEqual(IDS_WITH_COMMITTEE);
    expect(noteCitation(plan as RunPlanTemplate, 'prepare_declaration')).toBe(
      'Tex. Elec. Code § 141.031(a)(2); Tex. Elec. Code § 52.031',
    );
    expect(plan?.notarizationCents).toBeNull();
    expect(plan?.requiredAdsCents).toBeNull();
  });

  it('a date before the first validFrom gives null', () => {
    expect(rulesFor('TX')?.runPlan('county-commission', 'party_primary', '2025-08-31')).toBeNull();
    expect(
      rulesFor('TX')?.runPlan('county-commission', 'party_primary', '2025-09-01'),
    ).not.toBeNull();
    expect(rulesFor('TX')?.runPlan('county-commission', 'independent', '2005-06-17')).toBeNull();
    expect(rulesFor('TX')?.runPlan('city-council', 'nonpartisan', '2023-08-31')).toBeNull();
    expect(rulesFor('TX')?.runPlan('county-commission', null, '2021-08-31')).toBeNull();
    expect(rulesFor('TX')?.runPlan('county-commission', null, '2021-09-01')).not.toBeNull();
  });

  it('every cited value names its source', () => {
    for (const group of TX_RUN_PLANS) {
      for (const version of group.versions) {
        const t = version.rule;
        expect(version.validFrom).toBe(t.validFrom);
        expect(() => {
          assertRunPlanTemplate(t, 'TX');
        }).not.toThrow();
        for (const step of t.steps) {
          if (step.note !== null) {
            expect(step.note.quote.trim()).not.toBe('');
            expect(step.note.sourceUrl.startsWith('https://')).toBe(true);
          }
        }
        if (t.campaignFundsChildcare !== null) {
          expect(t.campaignFundsChildcare.quote.trim()).not.toBe('');
        }
      }
    }
  });
});
