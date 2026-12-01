import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { NC_FIXTURES } from '../__fixtures__/nc/index.ts';
import { rulesFor } from '../rules-for.ts';
import type { RunPlanTemplate } from '../run-plan.ts';
import type { FixtureTrackExpect, RulesFixture, TrackKind } from '../types.ts';
import { NC_RUN_PLANS } from './nc.run-plan.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

type Case = RulesFixture['cases'][number];

function fixtureCase(id: string): Case {
  const found = NC_FIXTURES.flatMap((fixture) => fixture.cases).find((c) => c.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

function planFor(c: Case, track: TrackKind): RunPlanTemplate {
  const plan = rulesFor('NC')?.runPlan(c.office.officeTypeId, track, c.contest.date) ?? null;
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
const ANCHORS = [null, null, 'petition_due', 'closes_on', null, 'closes_on', 'closes_on', null];

describe('North Carolina run plans', () => {
  it('a party-primary filer', () => {
    // The newest party-primary case: the 2026 primary, on or after the template's validFrom.
    const c = fixtureCase('nc-2026-countyCommissioner');
    expect(c.contest).toEqual({ date: '2026-03-03', kind: 'primary', party: 'republican' });
    const plan = planFor(c, 'party_primary');
    expect(RunPlanTemplateSchema.parse(plan)).toEqual(plan);
    expect(() => {
      assertRunPlanTemplate(plan, 'NC');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_COMMITTEE);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS);
    expect(plan.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'N.C.G.S. § 163-106(a)',
    );
    expectAnchorsDated(plan, c, 'party_primary');
  });

  it('an independent filer', () => {
    const c = fixtureCase('nc-2026-unaffiliated-countyCommissioner');
    expect(c.contest).toEqual({ date: '2026-11-03', kind: 'general', party: null });
    const plan = planFor(c, 'independent');
    expect(RunPlanTemplateSchema.parse(plan)).toEqual(plan);
    expect(() => {
      assertRunPlanTemplate(plan, 'NC');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).toEqual(IDS_WITH_COMMITTEE);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS);
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'N.C.G.S. § 163-122(c)',
    );
    expectAnchorsDated(plan, c, 'independent');
  });

  it('a nonpartisan municipal filer gets the municipal notice', () => {
    const c = fixtureCase('nc-2026-city-council');
    const plan = planFor(c, 'nonpartisan');
    expect(() => {
      assertRunPlanTemplate(plan, 'NC');
    }).not.toThrow();
    expect(plan.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'N.C.G.S. § 163-294.2(a)',
    );
    expectAnchorsDated(plan, c, 'nonpartisan');
  });

  it('scoring, with no track, reads the template of the group for every track', () => {
    const plan = rulesFor('NC')?.runPlan('county-commission', null, '2026-12-01') ?? null;
    expect(plan?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'N.C.G.S. § 163-106(e)',
    );
    expect(plan?.notarizationCents).toBeNull();
    expect(plan?.requiredAdsCents).toBeNull();
  });

  it('a date before the first validFrom gives null', () => {
    expect(rulesFor('NC')?.runPlan('county-commission', 'party_primary', '2021-09-30')).toBeNull();
    expect(rulesFor('NC')?.runPlan('county-commission', null, '2021-09-30')).toBeNull();
    expect(rulesFor('NC')?.runPlan('county-commission', null, '2021-10-01')).not.toBeNull();
  });

  it('every cited value names its source', () => {
    for (const group of NC_RUN_PLANS) {
      for (const version of group.versions) {
        const t = version.rule;
        expect(version.validFrom).toBe(t.validFrom);
        expect(() => {
          assertRunPlanTemplate(t, 'NC');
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
