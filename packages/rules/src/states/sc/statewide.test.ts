// South Carolina's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the calendars the fixtures quote and the sections the part cites, never read
// from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SC_STATEWIDE_FIXTURES } from '../../__fixtures__/sc/statewide/index.ts';
import {
  COMMISSIONER_OF_AGRICULTURE,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SENATOR,
  US_SENATOR,
} from '../../__fixtures__/sc/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { scHolidays } from './holidays.ts';
import {
  SC_LIEUTENANT_GOVERNOR,
  SC_PARTISAN,
  SC_RUNNING_MATE,
  SC_SENATE,
  SC_STATEWIDE_RUN_PLAN_TYPES,
  SC_STATE_FEDERAL,
  SC_STATE_OFFICERS,
  scStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('SC', scStatewidePart, scHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    // 30 March 2024 was a Saturday: the filing period closed at noon on Monday 1 April.
    id: 'sc.sc_partisan.party_primary',
    trackSet: SC_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'sc-2024-state-house-primary',
      field: 'closesOn',
      unrolled: '2024-03-30',
      direction: 'next_business_day',
    },
  },
  {
    // 15 July 2018 was a Sunday: petitions were due at noon on Monday 16 July.
    id: 'sc.sc_partisan.independent',
    trackSet: SC_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'sc-2018-state-house-independent',
      field: 'petitionDue',
      unrolled: '2018-07-15',
      direction: 'next_business_day',
    },
  },
];

runStateRulesSuite({
  state: 'SC',
  rules,
  fixtures: SC_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['scvotes.gov', 'scstatehouse.gov'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
  ],
  partyPrimaryExempt: false,
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'SC',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: SC_STATE_FEDERAL,
    trackSet: SC_PARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const HOUSE = office(REPRESENTATIVE);
const dates = (o: OfficeRef, year: number) =>
  rules.contests({ office: o, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
const only = (tracks: readonly TrackOut[]): TrackOut => {
  expect(tracks).toHaveLength(1);
  const [track] = tracks;
  if (track === undefined) {
    throw new Error('no track');
  }
  return track;
};

describe('SC statewide part', () => {
  it('the 2026 filing period for a party candidate', async () => {
    await eachZone(() => {
      // The 2026 calendar: noon on Monday 16 March to noon on Monday 30 March.
      const primary: ContestRef = { date: '2026-06-09', kind: 'primary', party: 'republican' };
      const track = only(rules.filingTracks({ office: HOUSE, contest: primary }));
      expect(track.track).toBe('party_primary');
      expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
        '2026-03-16',
        '2026-03-30',
        '12:00',
      ]);
      // One percent of the salary for a two-year term.
      expect(track.fee?.value).toEqual({
        kind: 'percent_of_annual_pay',
        percent: 2,
        minimumCents: 10_000,
      });
      expect(track.whereToFile?.citation.citation).toBe('S.C. Code § 7-11-15(A)(2)');
      expect(track.signatures?.value).toEqual({ kind: 'none' });
      const governor = only(rules.filingTracks({ office: office(GOVERNOR), contest: primary }));
      expect(governor.fee?.value).toEqual({
        kind: 'percent_of_annual_pay',
        percent: 4,
        minimumCents: 10_000,
      });
      expect(governor.signatures?.value).toEqual({ kind: 'none' });
      expect(governor.whereToFile?.value).toBe('The State Election Commission');
    });
  });

  it('a petition candidate files for the general', async () => {
    await eachZone(() => {
      const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      const track = only(rules.filingTracks({ office: HOUSE, contest: general }));
      expect(track.track).toBe('independent');
      // 15 July 2026 is a Wednesday.
      expect([track.closesOn.value, track.petitionDue?.value, track.closesTime?.value]).toEqual([
        '2026-07-15',
        '2026-07-15',
        '12:00',
      ]);
      expect(track.petitionDue?.citation.citation).toBe('S.C. Code § 7-13-351');
      expect(track.fee?.value).toEqual({ kind: 'none' });
      expect(track.fee?.citation.sourceUrl).toBe('https://scvotes.gov/candidates/');
      expect(track.whereToFile?.value).toBe('The State Election Commission');
      expect(track.whereToFile?.citation.sourceUrl).toBe('https://scvotes.gov/candidates/');
      expect(track.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
      // A statewide office's five percent can pass the ten-thousand cap, so no rule is given.
      const governor = only(rules.filingTracks({ office: office(GOVERNOR), contest: general }));
      expect(governor.fee?.value).toEqual({ kind: 'none' });
      expect(governor.signatures).toBeNull();
      expect(governor.whereToFile?.value).toBe('The State Election Commission');
    });
  });

  it('the filing period from 2027', async () => {
    await eachZone(() => {
      // 2026 Act No. 137: noon on 16 March to noon on 25 March, each moved off a weekend. In 2028,
      // 16 March is a Thursday and 25 March a Saturday, so filing closes on Monday 27 March.
      const in2028 = only(
        rules.filingTracks({
          office: office(SENATOR),
          contest: { date: '2028-06-13', kind: 'primary', party: 'democratic' },
        }),
      );
      expect([in2028.opensOn?.value, in2028.closesOn.value]).toEqual(['2028-03-16', '2028-03-27']);
      expect(in2028.closesOn.citation.validFrom).toBe('2027-01-01');
      expect(in2028.fee?.citation).toMatchObject({
        citation: 'S.C. Code § 7-11-15(B)',
        validFrom: '2027-01-01',
      });
      expect(in2028.fee?.value).toMatchObject({ minimumCents: 10_000 });
      // In 2030, 16 March is a Saturday: filing opens on Monday 18 March; 25 March is a Monday.
      const in2030 = only(
        rules.filingTracks({
          office: HOUSE,
          contest: { date: '2030-06-11', kind: 'primary', party: 'republican' },
        }),
      );
      expect([in2030.opensOn?.value, in2030.closesOn.value]).toEqual(['2030-03-18', '2030-03-25']);
      // 15 July 2028 is a Saturday: petitions are due on Monday 17 July.
      const petition = only(
        rules.filingTracks({
          office: HOUSE,
          contest: { date: '2028-11-07', kind: 'general', party: null },
        }),
      );
      expect(petition.petitionDue?.value).toBe('2028-07-17');
      expect(petition.petitionDue?.citation.sourceUrl).toBe(
        'https://www.scstatehouse.gov/code/t07c013',
      );
    });
  });

  it('the Senate is elected every four years', async () => {
    await eachZone(() => {
      const senator = office(SENATOR);
      // 11 June 2024 is the second Tuesday; the runoff two weeks later; the general 5 November.
      expect(dates(senator, 2024)).toEqual([
        '2024-06-11 primary democratic',
        '2024-06-11 primary republican',
        '2024-06-25 primary_runoff democratic',
        '2024-06-25 primary_runoff republican',
        '2024-11-05 general null',
      ]);
      expect(dates(senator, 2026)).toEqual([]);
      // 1 June 2028 is a Thursday: the second Tuesday is 13 June; the general 7 November.
      expect(dates(senator, 2028)).toEqual([
        '2028-06-13 primary democratic',
        '2028-06-13 primary republican',
        '2028-06-27 primary_runoff democratic',
        '2028-06-27 primary_runoff republican',
        '2028-11-07 general null',
      ]);
      expect(dates(HOUSE, 2027)).toEqual([]);
      expect(() => rules.contests({ office: HOUSE, year: 2017 })).toThrow(RangeError);
    });
  });

  it('the constitutional officers with the Governor', async () => {
    await eachZone(() => {
      const agriculture = office(COMMISSIONER_OF_AGRICULTURE);
      expect(dates(agriculture, 2026)).toHaveLength(5);
      expect(dates(agriculture, 2028)).toEqual([]);
      expect(dates(agriculture, 2030)).toHaveLength(5);
      const lieutenant = office(LIEUTENANT_GOVERNOR);
      expect(dates(lieutenant, 2026)).toEqual(['2026-11-03 general null']);
      expect(dates(lieutenant, 2028)).toEqual([]);
      expect(
        rules.filingTracks({
          office: lieutenant,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
      ).toEqual([]);
    });
  });

  it('a runoff follows its contest', async () => {
    await eachZone(() => {
      // The 2024 and 2026 calendars: runoffs on 25 June 2024 and 23 June 2026.
      for (const [year, runoff] of [
        [2024, '2024-06-25'],
        [2026, '2026-06-23'],
      ] as const) {
        const runoffs = rules
          .contests({ office: HOUSE, year })
          .filter((c) => c.kind === 'primary_runoff');
        expect(runoffs.map((c) => [c.date, c.party])).toEqual([
          [runoff, 'democratic'],
          [runoff, 'republican'],
        ]);
        for (const c of runoffs) {
          expect(c.dateCitation.citation).toBe('S.C. Code §§ 7-13-50, 7-17-600');
        }
      }
      // No runoff follows the general: the highest number of votes elects (no general_runoff).
      expect(
        rules.contests({ office: HOUSE, year: 2026 }).filter((c) => c.kind === 'general_runoff'),
      ).toEqual([]);
    });
  });

  it('a runoff takes no filing', () => {
    for (const year of [2024, 2026]) {
      for (const c of rules.contests({ office: HOUSE, year })) {
        if (c.kind === 'primary_runoff') {
          expect(rules.filingTracks({ office: HOUSE, contest: c })).toEqual([]);
        }
      }
    }
  });

  it('certification follows the canvass sections', () => {
    // The Saturday after the 9 June 2026 primary; ten days after the 3 November general.
    expect(
      rules.certificationDate({
        office: HOUSE,
        contest: { date: '2026-06-09', kind: 'primary', party: 'democratic' },
      })?.value,
    ).toBe('2026-06-13');
    expect(
      rules.certificationDate({
        office: HOUSE,
        contest: { date: '2026-06-23', kind: 'primary_runoff', party: 'democratic' },
      })?.value,
    ).toBe('2026-06-27');
    expect(
      rules.certificationDate({
        office: HOUSE,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      })?.value,
    ).toBe('2026-11-13');
  });

  it('no write-in track without a filing rule', () => {
    for (const fixture of SC_STATEWIDE_FIXTURES) {
      for (const c of fixture.contests) {
        for (const contest of rules.contests({ office: office(c.office), year: c.year })) {
          const kinds = rules
            .filingTracks({ office: office(c.office), contest })
            .map((t) => t.track);
          expect(kinds, c.id).not.toContain('write_in');
        }
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of SC_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const track of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, c.id).toMatch(/noon/);
          }
        }
      }
    }
  });

  it('one track of each kind', () => {
    for (const fixture of SC_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        const tracks = rules.filingTracks({ office: office(c.office), contest: c.contest });
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, c.id).toBe(kinds.length);
      }
      for (const c of fixture.contests) {
        for (const contest of rules.contests({ office: office(c.office), year: c.year })) {
          const kinds = rules
            .filingTracks({ office: office(c.office), contest })
            .map((t) => t.track);
          expect(new Set(kinds).size, c.id).toBe(kinds.length);
        }
      }
    }
  });

  it('holidays carry citations', () => {
    const calendar = scHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).not.toBe('');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\//);
    }
    // Worked by hand: 10 May 2026 is a Sunday, kept on Monday 11 May; 4 July 2026 is a Saturday,
    // kept on Friday 3 July; 26 December 2026 is a Saturday, kept on Friday 25 December beside
    // Christmas Day.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-11',
      '2026-05-25',
      '2026-07-03',
      '2026-09-07',
      '2026-11-11',
      '2026-11-26',
      '2026-11-27',
      '2026-12-24',
      '2026-12-25',
      '2026-12-25',
    ]);
    expect(scHolidays(2017).holidays.length).toBeGreaterThan(0);
    expect(() => scHolidays(2016)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(scStatewidePart.schedules).toEqual([
      SC_STATE_FEDERAL,
      SC_STATE_OFFICERS,
      SC_LIEUTENANT_GOVERNOR,
      SC_SENATE,
    ]);
    expect(scStatewidePart.trackSets).toEqual([SC_PARTISAN, SC_RUNNING_MATE]);
    for (const id of [...scStatewidePart.schedules, ...scStatewidePart.trackSets]) {
      expect(id).toMatch(/^sc_/);
    }
  });

  it('scopes congressional party filing to the pledge and commission without the state finance step', () => {
    for (const type of ['us-house', 'us-senate']) {
      expect(scStatewidePart.runPlanOfficeTypes).toContain(type);
      for (const on of ['2026-12-31', '2027-01-01']) {
        const plan = rules.runPlan(type, 'party_primary', on);
        if (!plan) throw Error('Missing congressional primary plan');
        assertRunPlanTemplate(plan, 'SC');
        expect(plan.steps.map((step) => step.id)).not.toContain('register_committee');
        const declaration = plan.steps.find((step) => step.id === 'prepare_declaration');
        expect(declaration?.note).toMatchObject({
          ruleCitation: 'S.C. Code § 7-11-15(A)(1)',
          sourceUrl: 'https://www.scstatehouse.gov/code/t07c011',
          quote: expect.stringContaining('with the State Election Commission'),
        });
        const charge = plan.steps.find((step) => step.id === 'pay_filing_fee')?.note;
        if (on < '2027-01-01') expect(charge).toBeNull();
        else expect(charge?.quote).toContain('may charge');
      }
      for (const kind of ['independent', 'write_in', 'nonpartisan', 'incumbent', null] as const) {
        expect(rules.runPlan(type, kind, '2028-03-16')).toBeNull();
      }
      expect(rules.runPlan(type, 'party_primary', '2017-12-31')).toBeNull();
    }
    const local = rules.runPlan('state-house', 'party_primary', '2028-03-16');
    expect(local?.steps.find((step) => step.id === 'register_committee')?.note?.ruleCitation).toBe(
      'S.C. Code § 8-13-1308(A)',
    );
    const petition = rules.runPlan('state-house', 'independent', '2028-03-16');
    expect(petition?.steps.find((step) => step.id === 'pay_filing_fee')?.note).toBeNull();
  });

  it('run plans pass the shared check', () => {
    for (const type of SC_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, track, '2026-03-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'SC');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
            ['check_eligibility', 'always', null],
            ['choose_ballot_line', 'partisan', null],
            ['collect_signatures', 'signatures', 'petition_due'],
            ['prepare_declaration', 'always', 'closes_on'],
            ['register_committee', 'always', null],
            ['pay_filing_fee', 'fee', 'closes_on'],
            ['file_paperwork', 'always', 'closes_on'],
            ['confirm_on_ballot', 'always', null],
          ]);
          const committee = plan.steps.find((s) => s.id === 'register_committee');
          expect(committee?.note?.ruleCitation).toBe('S.C. Code § 8-13-1308(A)');
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
    }
    expect(rules.runPlan('sheriff', 'party_primary', '2026-03-01')).toBeNull();
    expect(office(US_SENATOR).officeTypeId).toBe('us-senate');
  });
});
