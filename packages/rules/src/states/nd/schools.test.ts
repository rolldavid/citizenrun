// North Dakota's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holiday list, and its own cases worked by hand from N.D.C.C. 15.1-09-08,
// 15.1-09-15, 15.1-09-22, 16.1-11-06, 16.1-11-12, 16.1-12-02.2 and the Secretary of State's
// 2022 and 2024 calendars and 2026 guide.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ND_SCHOOLS_DECLARED_RULES,
  ND_SCHOOLS_FIXTURES,
  ND_SCHOOLS_STATE_TEST_CASES,
} from '../../__fixtures__/nd/schools/index.ts';
import { SCHOOL_BOARD, SUPERINTENDENT } from '../../__fixtures__/nd/schools/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/nd/schools/offices.ts';
import { MONDAY, TUESDAY, federalHolidays, isBusinessDay, weekdayOf } from '../../dates.ts';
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
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, IsoDate, OfficeRef, RulesFixture, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ND_SCHOOL_BOARD,
  ND_SCHOOL_RUN_PLAN_TYPES,
  ND_SCHOOL_STATEWIDE,
  ND_SCHOOL_SUPERINTENDENT,
  ndSchoolsPart,
} from './schools.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('ND', ndSchoolsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(ND_SCHOOLS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = ND_SCHOOLS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = ND_SCHOOLS_DECLARED_RULES;

const suite: StateSuiteInput = {
  state: 'ND',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.nd.gov', 'ndlegis.gov'],
  // The Superintendent and the school boards are on no-party ballots (16.1-11-08, 15.1-09-11).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('ND', fixture, id);
}

const board = office(SCHOOL_BOARD, 'hand');
const superintendent = office(SUPERINTENDENT, 'hand');

function general(date: IsoDate): ContestRef {
  return { date, kind: 'general', party: null };
}

function primary(date: IsoDate): ContestRef {
  return { date, kind: 'primary', party: null };
}

function boardTracks(contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: board, contest });
}

function allCases() {
  return ND_SCHOOLS_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('North Dakota school and education family rules', () => {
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
    expect(ND_SCHOOLS_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(ndSchoolsPart.family).toBe('schools');
    expect(ndSchoolsPart.schedules).toEqual([ND_SCHOOL_BOARD, ND_SCHOOL_SUPERINTENDENT]);
    expect(ndSchoolsPart.trackSets).toEqual([ND_SCHOOL_BOARD, ND_SCHOOL_STATEWIDE]);
    // The pipeline's nd.schools test checks that the fragment names each id.
    for (const id of [...ndSchoolsPart.schedules, ...ndSchoolsPart.trackSets]) {
      expect(id.startsWith('nd_school_'), id).toBe(true);
    }
    expect(ndSchoolsPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
    }
    for (const date of ['2026-04-14', '2026-06-09', '2027-06-08']) {
      const kinds = boardTracks(general(date)).map((t) => t.track);
      expect(kinds, date).toEqual(['nonpartisan']);
    }
  });

  it('a board-set school date gives no contest', () => {
    // Each board holds its election on a day it sets between April 1 and June 30 (15.1-09-22).
    for (let year = 2022; year <= 2030; year++) {
      expect(rules.contests({ office: board, year }), String(year)).toEqual([]);
    }
  });

  it('a school board candidate files with the business manager by the sixty-fourth day', () => {
    // The 2026 guide: "School District Candidate Filing Deadline Monday, April 6, 2026" for a
    // board that chose the primary day, Tuesday, June 9, 2026 (June 9 less 64 days).
    const [june] = boardTracks(general('2026-06-09'));
    expect([
      june?.track,
      june?.opensOn,
      june?.closesOn.value,
      june?.closesTime?.value,
      june?.petitionDue,
      june?.withdrawalDeadline,
    ]).toEqual(['nonpartisan', null, '2026-04-06', '16:00', null, null]);
    expect(june?.closesOn.citation.citation).toBe('N.D.C.C. § 15.1-09-08');
    expect(june?.whereToFile?.value).toBe('the school district business manager');
    expect(june?.signatures?.value).toEqual({ kind: 'none' });
    expect(june?.fee?.value).toEqual({ kind: 'none' });
    // A board's own day: Tuesday, April 14, 2026 less 64 days is Monday, February 9.
    expect(boardTracks(general('2026-04-14'))[0]?.closesOn.value).toBe('2026-02-09');
    // Monday, June 1, 2026 less 64 days is Sunday, March 29: the next business day (1-03-05).
    expect(boardTracks(general('2026-06-01'))[0]?.closesOn.value).toBe('2026-03-30');
  });

  it('only a day in the window has a school board deadline', () => {
    expect(boardTracks(general('2026-03-31'))).toEqual([]);
    expect(boardTracks(general('2026-07-01'))).toEqual([]);
    expect(boardTracks(primary('2026-06-09'))).toEqual([]);
  });

  it('the school board canvasses on the thirteenth day', () => {
    // June 9, 2026 plus 13 days is Monday, June 22.
    const date = rules.certificationDate({ office: board, contest: general('2026-06-09') });
    expect(date?.value).toBe('2026-06-22');
    expect(date?.citation.citation).toBe('N.D.C.C. § 15.1-09-15');
    expect(rules.certificationDate({ office: board, contest: general('2026-08-04') })).toBeNull();
  });

  it('the Superintendent is elected in the presidential cycle', () => {
    for (let year = 2022; year <= 2032; year++) {
      const out = rules.contests({ office: superintendent, year }).map((c) => [c.date, c.kind]);
      if ((year - 2024) % 4 === 0) {
        expect(out.length, String(year)).toBe(2);
      } else {
        expect(out, String(year)).toEqual([]);
      }
    }
    const out2028 = rules.contests({ office: superintendent, year: 2028 });
    expect(out2028.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2028-06-13', 'primary', null, false],
      ['2028-11-07', 'general', null, false],
    ]);
  });

  it('the petition deadline before the June primary', () => {
    const tracks = rules.filingTracks({ office: superintendent, contest: primary('2024-06-11') });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
    const [petition, writeIn] = tracks;
    expect([
      petition?.petitionOpens?.value,
      petition?.opensOn?.value,
      petition?.closesOn.value,
      petition?.closesTime?.value,
      petition?.withdrawalDeadline?.value,
    ]).toEqual(['2024-01-01', '2024-01-02', '2024-04-08', '16:00', '2024-04-10']);
    expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 300 });
    expect(petition?.whereToFile?.value).toBe('Secretary of State');
    expect(petition?.closesOn.citation.citation).toBe('N.D.C.C. § 16.1-11-06(1)');
    expect(writeIn?.closesOn.value).toBe('2024-05-21');
    // A no-party office has no independent nomination (16.1-12-02): the general has a write-in only.
    expect(
      rules
        .filingTracks({ office: superintendent, contest: general('2024-11-05') })
        .map((t) => [t.track, t.closesOn.value]),
    ).toEqual([['write_in', '2024-10-15']]);
  });

  it('the petition deadline and the write-in day never meet a holiday', () => {
    // The sixty-fourth day before a second Tuesday in June is a Monday, April 5 to 11; the
    // twenty-first day before a Tuesday election is a Tuesday.
    for (let year = 2028; year <= 2060; year += 4) {
      const [contestPrimary, contestGeneral] = rules.contests({ office: superintendent, year });
      if (contestPrimary === undefined || contestGeneral === undefined) {
        throw new Error(`no contests in ${String(year)}`);
      }
      const [petition, writeIn] = rules.filingTracks({
        office: superintendent,
        contest: contestPrimary,
      });
      const calendar = { state: 'ND', year, holidays: federalHolidays(year) };
      expect(weekdayOf(petition?.closesOn.value ?? ''), String(year)).toBe(MONDAY);
      expect(weekdayOf(writeIn?.closesOn.value ?? ''), String(year)).toBe(TUESDAY);
      expect(isBusinessDay(petition?.closesOn.value ?? '', calendar)).toBe(true);
      const [late] = rules.filingTracks({ office: superintendent, contest: contestGeneral });
      expect(weekdayOf(late?.closesOn.value ?? ''), String(year)).toBe(TUESDAY);
    }
  });

  it('the state canvassing board certifies the Superintendent', () => {
    // November 5, 2024 plus 17 days is Friday, November 22.
    const date = rules.certificationDate({
      office: superintendent,
      contest: general('2024-11-05'),
    });
    expect(date?.value).toBe('2024-11-22');
    expect(date?.citation.citation).toBe('N.D.C.C. § 16.1-15-35');
  });

  it('run plans pass the shared check', () => {
    expect(ndSchoolsPart.runPlanOfficeTypes).toEqual([...ND_SCHOOL_RUN_PLAN_TYPES]);
    const cases = [
      ['school-board', 'nonpartisan', 'N.D.C.C. § 15.1-09-08'],
      ['state-education-board', 'nonpartisan', 'N.D.C.C. § 16.1-11-10'],
      ['state-education-board', 'write_in', 'N.D.C.C. § 16.1-12-02.2(1)'],
    ] as const;
    for (const [type, track, declaration] of cases) {
      const template = rules.runPlan(type, track, '2026-03-01');
      expect(template, `${type} ${track}`).not.toBeNull();
      if (template === null) {
        continue;
      }
      expect(() => {
        assertRunPlanTemplate(template, 'ND');
      }).not.toThrow();
      expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
      expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      expect(template.steps[3]?.note?.ruleCitation).toBe(declaration);
    }
    expect(rules.runPlan('school-board', 'write_in', '2026-03-01')).toBeNull();
    expect(rules.runPlan('state-education-board', 'independent', '2026-03-01')).toBeNull();
    expect(rules.runPlan('state-house', 'nonpartisan', '2026-03-01')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2021-06-01')).toBeNull();
  });

  it('an id the part does not own throws', () => {
    expect(() =>
      ndSchoolsPart.contests({ office: { ...board, schedule: 'nd_other' }, year: 2026 }, (year) =>
        rules.holidays(year),
      ),
    ).toThrow(RangeError);
    expect(() =>
      ndSchoolsPart.filingTracks(
        { office: { ...board, trackSet: 'nd_other' }, contest: general('2026-06-09') },
        (year) => rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // The ND row of data/wave-dates.yaml is computed from statute (D-380); no fixture holds a 2028
    // date.
    for (const fixture of ND_SCHOOLS_FIXTURES) {
      expect(/2028-/.test(JSON.stringify(fixture)), fixture.source.url).toBe(false);
    }
  });
});
