import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { LA_FIXTURES } from '../__fixtures__/la/index.ts';
import { rulesFor } from '../rules-for.ts';
import type { RunPlanTemplate } from '../run-plan.ts';
import type { FixtureTrackExpect, RulesFixture, TrackKind } from '../types.ts';
import { LA_RUN_PLANS } from './la.run-plan.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

type Case = RulesFixture['cases'][number];

function fixtureCase(id: string): Case {
  const found = LA_FIXTURES.flatMap((fixture) => fixture.cases).find((c) => c.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

function planFor(c: Case, track: TrackKind): RunPlanTemplate {
  const plan = rulesFor('LA')?.runPlan(c.office.officeTypeId, track, c.contest.date) ?? null;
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
    assertRunPlanTemplate(plan, 'LA');
  }).not.toThrow();
}

const GENERIC_IDS = [
  'check_eligibility',
  'choose_ballot_line',
  'collect_signatures',
  'prepare_declaration',
  'pay_filing_fee',
  'file_paperwork',
  'confirm_on_ballot',
];
const IDS_WITH_TREASURER = [
  'check_eligibility',
  'choose_ballot_line',
  'collect_signatures',
  'prepare_declaration',
  'register_committee',
  'pay_filing_fee',
  'file_paperwork',
  'confirm_on_ballot',
];
const GENERIC_ANCHORS = [null, null, 'petition_due', 'closes_on', 'closes_on', 'closes_on', null];
const ANCHORS_WITH_TREASURER = [
  null,
  null,
  'petition_due',
  'closes_on',
  null,
  'closes_on',
  'closes_on',
  null,
];

function noteCitation(plan: RunPlanTemplate | null, id: string): string | null | undefined {
  return plan?.steps.find((s) => s.id === id)?.note?.ruleCitation;
}

describe('Louisiana run plans', () => {
  it('a party-primary filer', () => {
    // The newest party-primary case: the 2026 spring closed party primary, on or after validFrom.
    const c = fixtureCase('la-2026-public-service-commission-democratic-qualifying');
    expect(c.office.officeTypeId).toBe('utility-commission');
    expect(c.contest).toEqual({ date: '2026-05-16', kind: 'primary', party: 'democratic' });
    const plan = planFor(c, 'party_primary');
    expectValid(plan);
    expect(plan.validFrom).toBe('2026-01-01');
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_TREASURER);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS_WITH_TREASURER);
    expect(noteCitation(plan, 'choose_ballot_line')).toBe('R.S. 18:410.4(B)');
    expect(noteCitation(plan, 'pay_filing_fee')).toBe('R.S. 18:410.4(A)');
    expect(noteCitation(plan, 'register_committee')).toBe('R.S. 18:1495.2(A)');
    expectAnchorsDated(plan, c, 'party_primary');
  });

  it('an independent filer', () => {
    const c = fixtureCase('la-2026-public-service-commission-independent-qualifying');
    expect(c.contest).toEqual({ date: '2026-11-03', kind: 'general', party: null });
    const plan = planFor(c, 'independent');
    expectValid(plan);
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_TREASURER);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS_WITH_TREASURER);
    expect(noteCitation(plan, 'choose_ballot_line')).toBe('R.S. 18:410.8(A)');
    expect(noteCitation(plan, 'collect_signatures')).toBe('R.S. 18:410.8(B)');
    expectAnchorsDated(plan, c, 'independent');
  });

  it('an open-primary filer gets the notice and the fee or petition', () => {
    const c = fixtureCase('la-2026-spring-city-council-qualifying');
    const plan = planFor(c, 'nonpartisan');
    expectValid(plan);
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_TREASURER);
    expect(noteCitation(plan, 'prepare_declaration')).toBe('R.S. 18:463(A)(2)(b)');
    expect(noteCitation(plan, 'pay_filing_fee')).toBe('R.S. 18:461(A)(1)');
    expectAnchorsDated(plan, c, 'nonpartisan');
  });

  it('congressional and party committee filers have no state treasurer step', () => {
    const senate = fixtureCase('la-2026-us-senate-republican-qualifying');
    const plan = planFor(senate, 'party_primary');
    expectValid(plan);
    expect(plan.steps.map((s) => s.id)).toEqual(GENERIC_IDS);
    expect(plan.steps.map((s) => s.anchor)).toEqual(GENERIC_ANCHORS);
    expect(noteCitation(plan, 'choose_ballot_line')).toBe('R.S. 18:410.4(B)');
    const committee = rulesFor('LA')?.runPlan('party-committee', 'party_primary', '2028-03-25');
    expect(committee?.steps.map((s) => s.id)).toEqual(GENERIC_IDS);
    expect(noteCitation(committee ?? null, 'file_paperwork')).toBe('R.S. 18:446(A)');
  });

  it('scoring, with no track, reads the template of the group for every track', () => {
    const plan = rulesFor('LA')?.runPlan('sheriff', null, '2026-12-01') ?? null;
    expect(noteCitation(plan, 'prepare_declaration')).toBe('R.S. 18:463(A)(2)(b)');
    expect(plan?.notarizationCents).toBeNull();
    expect(plan?.requiredAdsCents).toBeNull();
    expect(plan?.campaignFundsChildcare).toBeNull();
  });

  it('a date before the first validFrom gives null', () => {
    const la = rulesFor('LA');
    expect(la?.runPlan('utility-commission', 'party_primary', '2025-12-31')).toBeNull();
    expect(la?.runPlan('utility-commission', 'independent', '2025-12-31')).toBeNull();
    expect(la?.runPlan('sheriff', null, '2025-06-19')).toBeNull();
    expect(la?.runPlan('sheriff', null, '2025-06-20')).not.toBeNull();
    expect(la?.runPlan('utility-commission', 'party_primary', '2026-01-01')).not.toBeNull();
  });

  it('every cited value names its source', () => {
    for (const group of LA_RUN_PLANS) {
      expect(group.versions.length).toBeGreaterThan(0);
      for (const version of group.versions) {
        const t = version.rule;
        expect(version.validFrom).toBe(t.validFrom);
        expect(() => {
          assertRunPlanTemplate(t, 'LA');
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

it('keeps the qualifying fee distinct from optional party assessments', () => {
  const la = rulesFor('LA');
  const source = (type: string, track: 'independent' | 'nonpartisan' | 'party_primary') =>
    la?.runPlan(type, track, '2027-01-03')?.steps.find((s) => s.id === 'file_paperwork')?.note;
  expect(source('county-row-other', 'nonpartisan')?.quote).toContain('parish executive committee');
  expect(source('governor', 'nonpartisan')?.quote).toContain('state central committee');
  expect(source('us-house', 'party_primary')?.quote).toContain('state central committee');
  expect(source('us-house', 'independent')).toBeNull();
  expect(source('party-committee', 'party_primary')?.ruleCitation).not.toContain('464(');
});
