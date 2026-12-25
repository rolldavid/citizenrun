// Wyoming's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from W.S. 22-2-104, 22-2-105,
// 22-2-110, 22-5-208, 22-5-209, 22-5-307, 22-22-102 and 22-22-202 and the Secretary of State's
// 2022 to 2026 calendars.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  WY_SCHOOLS_DECLARED_RULES,
  WY_SCHOOLS_FIXTURES,
  WY_SCHOOLS_STATE_TEST_CASES,
} from '../../__fixtures__/wy/schools/index.ts';
import {
  COLLEGE_BOARD,
  SCHOOL_BOARD,
  SUPERINTENDENT,
} from '../../__fixtures__/wy/schools/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/wy/schools/offices.ts';
import { MONDAY, WEDNESDAY, federalHolidays, isBusinessDay, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, IsoDate, OfficeRef, RulesFixture } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  WY_SCHOOL_COLLEGE,
  WY_SCHOOL_NONPARTISAN,
  WY_SCHOOL_PARTISAN,
  WY_SCHOOL_RUN_PLAN_TYPES,
  WY_SCHOOL_SUPERINTENDENT,
  WY_SCHOOL_TRUSTEE,
  wySchoolsPart,
} from './schools.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('WY', wySchoolsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(WY_SCHOOLS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = WY_SCHOOLS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const suite: StateSuiteInput = {
  state: 'WY',
  rules,
  fixtures,
  declaredRules: WY_SCHOOLS_DECLARED_RULES,
  officialHosts: ['sos.wyo.gov', 'wyoleg.gov'],
  // The Superintendent is on the partisan ballot (22-6-117(a)(iv)); the trustees on the nonpartisan
  // ballot (22-6-125(a)(vii), (viii)).
  partisanOfficeTypes: ['state-education-board'],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('WY', fixture, id);
}

const board = office(SCHOOL_BOARD, 'hand');
const college = office(COLLEGE_BOARD, 'hand');
const superintendent = office(SUPERINTENDENT, 'hand');

const general = (date: IsoDate): ContestRef => ({ date, kind: 'general', party: null });
const primary = (date: IsoDate, party: string): ContestRef => ({ date, kind: 'primary', party });

function contestYears(of: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: of, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

describe('Wyoming school and education family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
    expect(WY_SCHOOLS_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(wySchoolsPart.family).toBe('schools');
    expect(wySchoolsPart.schedules).toEqual([
      WY_SCHOOL_TRUSTEE,
      WY_SCHOOL_COLLEGE,
      WY_SCHOOL_SUPERINTENDENT,
    ]);
    expect(wySchoolsPart.trackSets).toEqual([WY_SCHOOL_NONPARTISAN, WY_SCHOOL_PARTISAN]);
    // The pipeline's wy.schools test checks that the fragment names each id.
    for (const id of [...wySchoolsPart.schedules, ...wySchoolsPart.trackSets]) {
      expect(id.startsWith('wy_school_'), id).toBe(true);
    }
    expect(wySchoolsPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixtureCase of WY_SCHOOLS_FIXTURES.flatMap((fixture) => fixture.cases)) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
    }
  });

  it('trustees are elected at every even-year general', () => {
    // 22-22-102(a): the Tuesday next following the first Monday in November in general election
    // years; no primary.
    expect(contestYears(board, 2020, 2030)).toEqual([2020, 2022, 2024, 2026, 2028, 2030]);
    expect(contestYears(college, 2020, 2030)).toEqual([2020, 2022, 2024, 2026, 2028, 2030]);
    expect(
      rules.contests({ office: board, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2026-11-03', 'general', null]]);
    expect(rules.contests({ office: college, year: 2024 })[0]?.dateCitation.citation).toBe(
      'W.S. 22-22-102(a)',
    );
    expect(rules.contests({ office: board, year: 2027 })).toEqual([]);
  });

  it('nonpartisan offices have their own period', () => {
    // The 2026 calendar: "Wed Aug 5, 2026 Candidate Filing - School, College, Special District
    // (Begins; ends Mon, Aug 24)": November 3 less 90 and less 71 days.
    const tracks = rules.filingTracks({ office: board, contest: general('2026-11-03') });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
    const [application] = tracks;
    expect([
      application?.opensOn?.value,
      application?.closesOn.value,
      application?.closesTime,
      application?.petitionDue,
      application?.withdrawalDeadline,
    ]).toEqual(['2026-08-05', '2026-08-24', null, null, null]);
    expect(application?.fee?.value).toEqual({ kind: 'none' });
    expect(application?.fee?.citation.citation).toBe('W.S. 22-5-208(c)');
    expect(application?.signatures?.value).toEqual({ kind: 'none' });
    expect(application?.whereToFile?.value).toBe('the county clerk');
    expect(application?.closesOn.citation.citation).toBe('W.S. 22-22-202(a)');
    // A trustee has no primary.
    expect(
      rules.filingTracks({ office: college, contest: primary('2026-08-18', 'republican') }),
    ).toEqual([]);
  });

  it('the trustee window never meets a holiday', () => {
    // Ninety days before a Tuesday is a Wednesday; seventy-one days before it a Monday.
    for (let year = 2028; year <= 2060; year += 2) {
      const [contest] = rules.contests({ office: board, year });
      if (contest === undefined) {
        throw new Error(`no contest in ${String(year)}`);
      }
      const [application] = rules.filingTracks({ office: board, contest });
      const calendar = { state: 'WY', year, holidays: federalHolidays(year) };
      expect(weekdayOf(application?.opensOn?.value ?? ''), String(year)).toBe(WEDNESDAY);
      expect(weekdayOf(application?.closesOn.value ?? ''), String(year)).toBe(MONDAY);
      expect(isBusinessDay(application?.closesOn.value ?? '', calendar)).toBe(true);
    }
  });

  it('statewide officers in gubernatorial years', () => {
    // 22-2-105(a)(ii): 1974 and every fourth year: 2022, 2026, 2030.
    expect(contestYears(superintendent, 2020, 2031)).toEqual([2022, 2026, 2030]);
    expect(
      rules
        .contests({ office: superintendent, year: 2026 })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
    ).toEqual([
      ['2026-08-18', 'primary', 'democratic', false],
      ['2026-08-18', 'primary', 'republican', false],
      ['2026-11-03', 'general', null, false],
    ]);
    // From 2027 the Constitution Party is a major party too (22-5-202).
    expect(
      rules.contests({ office: superintendent, year: 2030 }).map((c) => [c.date, c.party]),
    ).toEqual([
      ['2030-08-20', 'constitution'],
      ['2030-08-20', 'democratic'],
      ['2030-08-20', 'republican'],
      ['2030-11-05', null],
    ]);
  });

  it('the partisan filing period', () => {
    const [application] = rules.filingTracks({
      office: superintendent,
      contest: primary('2026-08-18', 'democratic'),
    });
    expect([
      application?.track,
      application?.opensOn?.value,
      application?.closesOn.value,
      application?.closesTime?.value,
    ]).toEqual(['party_primary', '2026-05-14', '2026-05-29', '17:00']);
    expect(application?.fee?.value).toEqual({ kind: 'fixed', cents: 30_000 });
    expect(application?.whereToFile?.value).toBe('the Secretary of State');
    const tracks = rules.filingTracks({ office: superintendent, contest: general('2026-11-03') });
    expect(tracks.map((t) => [t.track, t.closesOn.value, t.petitionOpens?.value])).toEqual([
      ['independent', '2026-08-24', '2026-01-01'],
    ]);
    expect(tracks[0]?.signatures).toBeNull();
  });

  it('no certification day is fixed', () => {
    // 22-16-103(c)(i): "no later than the first Friday following the election", at a time the
    // county clerk sets.
    expect(
      rules.certificationDate({ office: board, contest: general('2026-11-03') }),
    ).not.toBeNull();
    expect(
      rules.certificationDate({ office: superintendent, contest: general('2026-11-03') }),
    ).not.toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const fixtureCase of WY_SCHOOLS_FIXTURES.flatMap((fixture) => fixture.cases)) {
      for (const track of rules.filingTracks({
        office: office(fixtureCase.office, fixtureCase.id),
        contest: fixtureCase.contest,
      })) {
        if (track.track === 'party_primary') {
          expect(track.closesTime?.value, fixtureCase.id).toBe('17:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toContain('5:00 PM');
        } else {
          expect(track.closesTime, fixtureCase.id).toBeNull();
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(wySchoolsPart.runPlanOfficeTypes).toEqual([...WY_SCHOOL_RUN_PLAN_TYPES]);
    const trustee = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const partisan = trustee.map(([id, anchor]) => [
      id,
      id === 'collect_signatures' ? 'closes_on' : anchor,
    ]);
    const cases = [
      ['school-board', 'nonpartisan', trustee, 'W.S. 22-22-201(a)'],
      ['school-board', null, trustee, 'W.S. 22-22-201(a)'],
      ['community-college-board', 'nonpartisan', trustee, 'W.S. 22-22-201(b)'],
      ['state-education-board', 'party_primary', partisan, 'Wyo. Const. art. 4, § 11'],
      ['state-education-board', 'independent', partisan, 'Wyo. Const. art. 4, § 11'],
      ['state-education-board', null, partisan, 'Wyo. Const. art. 4, § 11'],
    ] as const;
    for (const [type, track, steps, eligibility] of cases) {
      const template = rules.runPlan(type, track, '2026-03-01');
      expect(template, `${type} ${String(track)}`).not.toBeNull();
      if (template === null) {
        continue;
      }
      expect(() => {
        assertRunPlanTemplate(template, 'WY');
      }).not.toThrow();
      expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
      expect(template.steps.map((s) => [s.id, s.anchor])).toEqual(steps);
      expect(template.steps[0]?.note?.ruleCitation).toBe(eligibility);
      expect(template.steps[4]?.note?.ruleCitation).toBe('W.S. 22-25-101(b)');
    }
    expect(
      rules.runPlan('school-board', 'nonpartisan', '2026-03-01')?.steps[3]?.note?.ruleCitation,
    ).toBe('W.S. 22-22-202(a)');
    expect(
      rules.runPlan('state-education-board', 'independent', '2026-03-01')?.steps[2]?.note
        ?.ruleCitation,
    ).toBe('W.S. 22-5-307');
    expect(rules.runPlan('school-board', 'write_in', '2026-03-01')).toBeNull();
    expect(rules.runPlan('state-education-board', 'nonpartisan', '2026-03-01')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2026-03-01')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2019-06-01')).toBeNull();
  });

  it('an id the part does not own throws', () => {
    const other: OfficeRef = {
      state: 'WY',
      templateKey: 'school-board',
      officeTypeId: 'school-board',
      jurisdictionKind: 'school_district',
      countyGeoid: null,
      partisan: false,
      schedule: 'wy_other',
      trackSet: 'wy_other',
      staggerGroup: null,
      termYears: null,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(() =>
      wySchoolsPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() =>
      wySchoolsPart.filingTracks({ office: other, contest: general('2026-11-03') }, (year) =>
        rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // The WY row of data/wave-dates.yaml is computed from statute (D-380); no fixture holds a 2028
    // date.
    for (const fixture of WY_SCHOOLS_FIXTURES) {
      expect(/2028-/.test(JSON.stringify(fixture)), fixture.source.url).toBe(false);
    }
  });
});
