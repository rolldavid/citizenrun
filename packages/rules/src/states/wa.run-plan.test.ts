import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { WA_FIXTURES } from '../__fixtures__/wa/index.ts';
import { rulesFor } from '../rules-for.ts';
import type { RunPlanTemplate } from '../run-plan.ts';
import type { FixtureTrackExpect, RulesFixture, TrackKind } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { WA_RUN_PLANS } from './wa.run-plan.ts';

type Case = RulesFixture['cases'][number];

function fixtureCase(id: string): Case {
  const found = WA_FIXTURES.flatMap((fixture) => fixture.cases).find((c) => c.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

function planFor(c: Case, track: TrackKind): RunPlanTemplate {
  const plan = rulesFor('WA')?.runPlan(c.office.officeTypeId, track, c.contest.date) ?? null;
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

const IDS = [
  'check_eligibility',
  'choose_ballot_line',
  'collect_signatures',
  'prepare_declaration',
  'pay_filing_fee',
  'file_paperwork',
  'confirm_on_ballot',
];
const IDS_WITH_COMMITTEE = [...IDS.slice(0, 4), 'register_committee', ...IDS.slice(4)];
// The generic anchors: the filing week is the track's window (RCW 29A.24.050).
const ANCHORS = [null, null, 'petition_due', 'closes_on', null, 'closes_on', 'closes_on', null];

function noteCitation(plan: RunPlanTemplate, id: string): string | null | undefined {
  return plan.steps.find((s) => s.id === id)?.note?.ruleCitation;
}

// Washington has no party-primary track (top-two primary, PIPE-rules-fixtures rule 2) and its
// fixtures have no write-in case, so the write-in filer case is omitted.
describe('Washington run plans', () => {
  it('a nonpartisan filer', () => {
    // The newest nonpartisan case: the 2027 general, on or after the template's validFrom.
    const c = fixtureCase('wa-2027-city-council');
    expect(c.contest).toEqual({ date: '2027-11-02', kind: 'general', party: null });
    const plan = planFor(c, 'nonpartisan');
    expect(RunPlanTemplateSchema.parse(plan)).toEqual(plan);
    expect(() => {
      assertRunPlanTemplate(plan, 'WA');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_COMMITTEE);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS);
    expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.sourceUrl).toBe(
      'https://www.pdc.wa.gov/registration-reporting/candidates-committees/candidate-faq',
    );
    expect(noteCitation(plan, 'check_eligibility')).toBe('RCW 29A.24.075(1)');
    expect(noteCitation(plan, 'prepare_declaration')).toBe('RCW 29A.24.031(5); RCW 29A.24.060');
    expect(noteCitation(plan, 'pay_filing_fee')).toBe('RCW 29A.24.091(4)');
    expect(plan.campaignFundsChildcare?.allowed).toBe(true);
    expectAnchorsDated(plan, c, 'nonpartisan');
  });

  it('a precinct committee officer gets no registration step', () => {
    const plan = rulesFor('WA')?.runPlan('party-precinct-committee', 'nonpartisan', '2028-08-01');
    expect(plan).not.toBeNull();
    expect(() => {
      assertRunPlanTemplate(plan as RunPlanTemplate, 'WA');
    }).not.toThrow();
    expect(plan?.steps.map((s) => s.id)).toEqual(IDS);
    expect(plan?.campaignFundsChildcare).toBeNull();
    expect(plan?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'RCW 29A.24.031; RCW 29A.24.060',
    );
  });

  it('scoring, with no track, reads the template for every office', () => {
    const plan = rulesFor('WA')?.runPlan('county-commission', null, '2026-12-01') ?? null;
    expect(plan?.steps.map((s) => s.id)).toEqual(IDS_WITH_COMMITTEE);
    expect(plan?.notarizationCents).toBeNull();
    expect(plan?.requiredAdsCents).toBeNull();
  });

  it('no group names the party-primary track', () => {
    for (const group of WA_RUN_PLANS) {
      expect(group.tracks === 'all' || !group.tracks.includes('party_primary')).toBe(true);
    }
  });

  it('a date before the first validFrom gives null', () => {
    expect(rulesFor('WA')?.runPlan('city-council', 'nonpartisan', '2024-05-05')).toBeNull();
    expect(rulesFor('WA')?.runPlan('county-commission', null, '2024-05-05')).toBeNull();
    expect(rulesFor('WA')?.runPlan('county-commission', null, '2024-05-06')).not.toBeNull();
  });

  it('every cited value names its source', () => {
    for (const group of WA_RUN_PLANS) {
      for (const version of group.versions) {
        const t = version.rule;
        expect(version.validFrom).toBe(t.validFrom);
        expect(() => {
          assertRunPlanTemplate(t, 'WA');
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
