// South Carolina's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holidays (the family gives none of the state's), and its own cases worked by
// hand from S.C. Code §§ 7-11-15, 7-11-70, 7-13-10, 7-13-40, 7-13-50, 7-13-351 and 7-13-352.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SC_SCHOOLS_FIXTURES } from '../../__fixtures__/sc/schools/index.ts';
import { CHARLESTON_TRUSTEE, SUPERINTENDENT } from '../../__fixtures__/sc/schools/offices.ts';
import { MONDAY, SATURDAY, federalHolidays, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  SC_SCHOOL_GENERAL,
  SC_SCHOOL_PARTISAN,
  SC_SCHOOL_PRIMARY_PARTIES,
  SC_SCHOOL_STATEMENT,
  primaryDay,
  scSchoolsPart,
} from './schools.ts';

/**
 * The federal list, which `federalHolidays` gives from 2021; the 2018 cases' years before it are
 * given no holiday. No 2018 date of the part falls on or next to a holiday (16 and 30 March, 16 July
 * and 15 August 2018), and the register package's state test runs them with the state's own list.
 */
function holidays(year: number) {
  return { state: 'SC', year, holidays: year < 2021 ? [] : federalHolidays(year) };
}

const rules = partRulesForTest('SC', scSchoolsPart, holidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'sc.sc_school_statement.nonpartisan',
    trackSet: SC_SCHOOL_STATEMENT,
    track: 'nonpartisan',
    // 15 August 2026 was a Saturday; the calendar gives Monday 17 August (§ 7-13-352).
    rolled: {
      caseId: 'sc-2026-general-trustee',
      field: 'closesOn',
      unrolled: '2026-08-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'sc.sc_school_partisan.party_primary',
    trackSet: SC_SCHOOL_PARTISAN,
    track: 'party_primary',
    rolled: {
      published: false,
      fields: [
        { field: 'opensOn', weekday: null },
        { field: 'closesOn', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2018, 2022, 2026],
      // From 1 January 2027 a 16 March on a Saturday or Sunday opens the filing on the next
      // business day (§ 7-11-15(A) as 2026 Act No. 137 left it); 16 March 2030 is a Saturday.
      rollCase: { year: 2030, field: 'opensOn', unrolled: '2030-03-16', expected: '2030-03-18' },
      reason:
        'The superintendent is elected in 2018, 2022 and 2026, whose calendars give 16 to 30 March unmoved (30 March a Friday, a Wednesday and a Monday). From 2027 the window is 16 to 25 March, each moved off a weekend; 16 March 2030 is a Saturday, so filing opens Monday 18 March 2030.',
    },
  },
  {
    id: 'sc.sc_school_partisan.independent',
    trackSet: SC_SCHOOL_PARTISAN,
    track: 'independent',
    // 15 July 2018 was a Sunday; the calendar gives Monday 16 July (§ 7-13-351).
    rolled: {
      caseId: 'sc-2018-general-superintendent',
      field: 'closesOn',
      unrolled: '2018-07-15',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'SC',
  rules,
  fixtures: SC_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: [
    'scvotes.gov',
    'scstatehouse.gov',
    'greenvillecountysc.gov',
    'abbevillecountysc.com',
    'electionhistory.scvotes.gov',
  ],
  partisanOfficeTypes: ['state-education-board'],
  partyPrimaryExempt: false,
};

function office(base: typeof CHARLESTON_TRUSTEE): OfficeRef {
  return fixtureOffice('SC', base, 'hand');
}

function tracks(ref: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: ref, contest });
}

describe('SC school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is checked by pipeline/stages/pilots/sc.schools.test.ts.
    for (const id of [...scSchoolsPart.schedules, ...scSchoolsPart.trackSets]) {
      expect(id.startsWith('sc_school_'), id).toBe(true);
    }
    expect(scSchoolsPart.schedules).toEqual([SC_SCHOOL_GENERAL, SC_SCHOOL_PARTISAN]);
    expect(scSchoolsPart.trackSets).toEqual([SC_SCHOOL_STATEMENT, SC_SCHOOL_PARTISAN]);
  });

  it('one track of each kind', () => {
    for (const fixture of SC_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracks(
          fixtureOffice('SC', fixtureCase.office, fixtureCase.id),
          fixtureCase.contest,
        ).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds.length, fixtureCase.id).toBe(1);
      }
    }
  });

  it('no write-in track without a filing rule', () => {
    // No section read requires a write-in candidate to file.
    for (const year of [2026, 2028, 2030]) {
      for (const base of [CHARLESTON_TRUSTEE, SUPERINTENDENT]) {
        for (const contest of rules.contests({ office: office(base), year })) {
          expect(tracks(office(base), contest).map((t) => t.track)).not.toContain('write_in');
        }
      }
    }
  });

  it("the superintendent's 2030 contests, worked by hand", () => {
    // The second Tuesday in June 2030 is 11 June; the runoff two weeks later is 25 June
    // (§§ 7-13-40, 7-13-50); the general is the Tuesday after the first Monday in November, 5
    // November (§ 7-13-10).
    expect(primaryDay(2030)).toBe('2030-06-11');
    expect(
      rules
        .contests({ office: office(SUPERINTENDENT), year: 2030 })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
    ).toEqual([
      ['2030-06-11', 'primary', 'democratic', false],
      ['2030-06-11', 'primary', 'republican', false],
      ['2030-06-25', 'primary_runoff', 'democratic', false],
      ['2030-06-25', 'primary_runoff', 'republican', false],
      ['2030-11-05', 'general', null, false],
    ]);
    expect(SC_SCHOOL_PRIMARY_PARTIES.value).toEqual(['democratic', 'republican']);
    expect(SC_SCHOOL_PRIMARY_PARTIES.citation.sourceUrl).toContain('electionhistory.scvotes.gov');
  });

  it('a runoff follows its contest and takes no filing', () => {
    const contests = rules.contests({ office: office(SUPERINTENDENT), year: 2026 });
    const runoffs = contests.filter((c) => c.kind === 'primary_runoff');
    expect(runoffs.map((c) => [c.date, c.party])).toEqual([
      ['2026-06-23', 'democratic'],
      ['2026-06-23', 'republican'],
    ]);
    for (const runoff of runoffs) {
      expect(runoff.dateCitation.citation).toBe('S.C. Code § 7-13-50');
      expect(tracks(office(SUPERINTENDENT), runoff)).toEqual([]);
    }
  });

  it('trustees are elected at the general of even years only', () => {
    expect(rules.contests({ office: office(CHARLESTON_TRUSTEE), year: 2027 })).toEqual([]);
    expect(
      rules.contests({ office: office(CHARLESTON_TRUSTEE), year: 2028 }).map((c) => c.date),
    ).toEqual(['2028-11-07']);
  });

  it('the 2027 window of § 7-11-15 applies from 2028', () => {
    // 16 March 2028 is a Thursday and 25 March a Saturday, so filing closes Monday 27 March.
    const [track] = tracks(office(SUPERINTENDENT), {
      date: '2028-06-13',
      kind: 'primary',
      party: 'republican',
    });
    expect(track?.opensOn?.value).toBe('2028-03-16');
    expect(track?.closesOn.value).toBe('2028-03-27');
    expect(weekdayOf('2028-03-25')).toBe(SATURDAY);
    expect(weekdayOf('2028-03-27')).toBe(MONDAY);
    expect(track?.closesOn.citation.validFrom).toBe('2027-01-01');
    expect(track?.whereToFile?.value).toBe('the State Election Commission');
    expect(track?.fee?.value).toEqual({
      kind: 'percent_of_annual_pay',
      percent: 4,
      minimumCents: 10_000,
    });
    expect(track?.fee?.citation.citation).toBe('S.C. Code § 7-11-15(B)');
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
  });

  it('a petition candidate files for the general', () => {
    const [track] = tracks(office(SUPERINTENDENT), {
      date: '2026-11-03',
      kind: 'general',
      party: null,
    });
    expect(track?.track).toBe('independent');
    expect(track?.closesOn.value).toBe('2026-07-15');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.fee?.citation.sourceUrl).toBe('https://scvotes.gov/candidates/');
    expect(track?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
    expect(track?.signatures?.citation.quote).toContain('ten thousand');
    expect(track?.closesOn.citation.citation).toBe('S.C. Code § 7-13-351');
    expect(track?.withdrawalDeadline?.value).toBe('2026-10-04');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('S.C. Code § 7-13-390');
  });

  it('trustees file a statement of candidacy by noon', () => {
    // 15 August 2027 is a Sunday; no general is held in 2027, and 15 August 2032 is a Sunday:
    // the statement is due Monday 16 August 2032.
    const [track] = tracks(office(CHARLESTON_TRUSTEE), {
      date: '2032-11-02',
      kind: 'general',
      party: null,
    });
    expect(track?.closesOn.value).toBe('2032-08-16');
    expect(track?.closesTime?.value).toBe('12:00');
    expect(track?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.withdrawalDeadline?.value).toBe('2032-10-03');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('S.C. Code § 7-13-390');
  });

  it('no closing hour without a source', () => {
    for (const fixture of SC_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of tracks(
          fixtureOffice('SC', fixtureCase.office, fixtureCase.id),
          fixtureCase.contest,
        )) {
          expect(track.closesTime?.citation.quote.toLowerCase()).toContain('noon');
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(scSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'state-education-board']);
    const cases: readonly [string, 'nonpartisan' | 'party_primary' | 'independent', string][] = [
      ['school-board', 'nonpartisan', '2026-08-01'],
      ['state-education-board', 'party_primary', '2026-03-01'],
      ['state-education-board', 'independent', '2026-07-01'],
      ['state-education-board', 'party_primary', '2028-03-01'],
    ];
    for (const [type, track, on] of cases) {
      const template = rules.runPlan(type, track, on);
      expect(template, `${type} ${track} ${on}`).not.toBeNull();
      if (template === null) {
        continue;
      }
      expect(() => {
        assertRunPlanTemplate(template, 'SC');
      }).not.toThrow();
      expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
    }
    expect(rules.runPlan('state-education-board', 'party_primary', '2028-03-01')?.validFrom).toBe(
      '2027-01-01',
    );
    expect(rules.runPlan('school-board', 'party_primary', '2026-08-01')).toBeNull();
    expect(rules.runPlan('community-college-board', 'nonpartisan', '2026-08-01')).toBeNull();
    expect(rules.runPlan('state-education-board', 'party_primary', '2017-01-01')).toBeNull();
  });

  it('the composed part answers only its own ids', () => {
    expect(rules.schedules).toEqual([SC_SCHOOL_GENERAL, SC_SCHOOL_PARTISAN]);
    expect(
      rules.certificationDate({
        office: office(CHARLESTON_TRUSTEE),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });
});
