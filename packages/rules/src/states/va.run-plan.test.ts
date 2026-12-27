import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { VA_FIXTURES } from '../__fixtures__/va/index.ts';
import { rulesFor } from '../rules-for.ts';
import type { RunPlanTemplate } from '../run-plan.ts';
import type { FixtureTrackExpect, RulesFixture, TrackKind } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { VA_RUN_PLANS } from './va.run-plan.ts';

type Case = RulesFixture['cases'][number];

function fixtureCase(id: string): Case {
  const found = VA_FIXTURES.flatMap((fixture) => fixture.cases).find((c) => c.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

function planFor(c: Case, track: TrackKind): RunPlanTemplate {
  const plan = rulesFor('VA')?.runPlan(c.office.officeTypeId, track, c.contest.date) ?? null;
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

function expectValid(plan: RunPlanTemplate): void {
  expect(RunPlanTemplateSchema.parse(plan)).toEqual(plan);
  expect(() => {
    assertRunPlanTemplate(plan, 'VA');
  }).not.toThrow();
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
// Petitions are filed with the declaration, so the signatures step is due when filing closes.
const ANCHORS_WITH_COMMITTEE = [
  null,
  null,
  'closes_on',
  'closes_on',
  null,
  'closes_on',
  'closes_on',
  null,
];

function noteCitation(plan: RunPlanTemplate | null, id: string): string | null | undefined {
  return plan?.steps.find((s) => s.id === id)?.note?.ruleCitation;
}

describe('Virginia run plans', () => {
  it('a party-primary filer', () => {
    // The newest party-primary case: the 2026 primary (moved to August 4), after both validFroms.
    const c = fixtureCase('va-2026-city-council-primary');
    expect(c.contest).toEqual({ date: '2026-08-04', kind: 'primary', party: 'democratic' });
    const plan = planFor(c, 'party_primary');
    expectValid(plan);
    expect(plan.validFrom).toBe('2026-07-01');
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_COMMITTEE);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS_WITH_COMMITTEE);
    expect(noteCitation(plan, 'choose_ballot_line')).toBe('Va. Code § 24.2-509(A)');
    expect(noteCitation(plan, 'collect_signatures')).toBe('Va. Code § 24.2-521(A)');
    expect(noteCitation(plan, 'file_paperwork')).toBe('Va. Code § 24.2-522(B)');
    expect(noteCitation(plan, 'register_committee')).toBe('Va. Code § 24.2-947.1(A)');
    expect(plan.campaignFundsChildcare?.allowed).toBe(true);
    expectAnchorsDated(plan, c, 'party_primary');
  });

  it('an independent filer', () => {
    const c = fixtureCase('va-2026-city-council-independent');
    expect(c.contest).toEqual({ date: '2026-11-03', kind: 'general', party: null });
    const plan = planFor(c, 'independent');
    expectValid(plan);
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_COMMITTEE);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS_WITH_COMMITTEE);
    expect(noteCitation(plan, 'collect_signatures')).toBe('Va. Code § 24.2-507');
    expect(noteCitation(plan, 'prepare_declaration')).toBe('Va. Code § 24.2-505(A)');
    expectAnchorsDated(plan, c, 'independent');
  });

  it('a nonpartisan filer takes the petition route, before dependent care was cited', () => {
    const c = fixtureCase('va-2025-school-board-nonpartisan');
    const plan = planFor(c, 'nonpartisan');
    expectValid(plan);
    expect(plan.validFrom).toBe('2024-07-01');
    expect(noteCitation(plan, 'collect_signatures')).toBe('Va. Code § 24.2-507');
    expect(plan.campaignFundsChildcare).toBeNull();
    expectAnchorsDated(plan, c, 'nonpartisan');
  });

  it('a congressional filer has no state statement of organization', () => {
    const c = fixtureCase('va-2026-us-house-primary');
    const plan = planFor(c, 'party_primary');
    expectValid(plan);
    expect(plan.steps.some((s) => s.id === 'register_committee')).toBe(false);
    expect(plan.campaignFundsChildcare).toBeNull();
    expectAnchorsDated(plan, c, 'party_primary');
  });

  it('a party chair has no template, so the generic plan applies', () => {
    expect(rulesFor('VA')?.runPlan('party-committee', null, '2026-12-01')).toBeNull();
  });

  it('dependent care is cited from July 1, 2026', () => {
    const va = rulesFor('VA');
    expect(va?.runPlan('sheriff', null, '2026-06-30')?.campaignFundsChildcare).toBeNull();
    const after = va?.runPlan('sheriff', null, '2026-07-01');
    expect(after?.campaignFundsChildcare).toEqual({
      allowed: true,
      citation: 'Va. Code § 24.2-948.6(A)(6)',
      quote:
        "6. For dependent care expenses that are incurred as a direct result of the person's seeking, holding, or maintaining public office; or",
    });
    expect(after?.notarizationCents).toBeNull();
    expect(after?.requiredAdsCents).toBeNull();
  });

  it('2027 bulletin rules cover electronic SOEI, small-locality exemptions, and 5-day primary extension', () => {
    const va = rulesFor('VA');
    const localNonpartisan = va?.runPlan('county-commission', 'nonpartisan', '2027-01-04');
    expect(localNonpartisan?.validFrom).toBe('2027-01-01');
    const soei = localNonpartisan?.steps.find((s) => s.id === 'check_eligibility')?.note;
    expect(soei?.quote).toContain('Ethics Council Online Filing System');
    expect(soei?.quote).toContain('Paper versions of the SOEI will not be accepted');
    expect(soei?.quote).toContain('3,500 persons or less');
    expect(soei?.quote).toContain('Incumbents');
    expect(soei?.sourceUrl).toContain('2027-11-02-Local-Office-Gen-Bulletin.pdf');

    const localPrimary = va?.runPlan('county-commission', 'party_primary', '2027-01-04');
    expect(localPrimary?.validFrom).toBe('2027-01-01');
    const ext = localPrimary?.steps.find((s) => s.id === 'file_paperwork')?.note;
    expect(ext?.quote).toContain('extended by five (5) days');
    expect(ext?.ruleCitation).toContain('SB 126');
  });

  it('a date before the first validFrom gives null', () => {
    const va = rulesFor('VA');
    expect(va?.runPlan('city-council', 'party_primary', '2024-06-30')).toBeNull();
    expect(va?.runPlan('city-council', null, '2024-06-30')).toBeNull();
    expect(va?.runPlan('city-council', null, '2024-07-01')).not.toBeNull();
  });

  it('every cited value names its source', () => {
    for (const group of VA_RUN_PLANS) {
      for (const version of group.versions) {
        const t = version.rule;
        expect(version.validFrom).toBe(t.validFrom);
        expect(() => {
          assertRunPlanTemplate(t, 'VA');
        }).not.toThrow();
        for (const step of t.steps) {
          if (step.note !== null) {
            expect(step.note.quote.trim()).not.toBe('');
            expect(step.note.sourceUrl.startsWith('https://')).toBe(true);
          }
        }
        if (t.campaignFundsChildcare !== null) {
          expect(t.campaignFundsChildcare.quote.trim()).not.toBe('');
          expect(t.campaignFundsChildcare.citation.trim()).not.toBe('');
        }
      }
    }
  });
});
