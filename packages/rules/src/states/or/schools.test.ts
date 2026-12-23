// Oregon's school and education part alone (D-950): its fixtures through the shared checker with the
// federal holiday list, and its own cases worked by hand from ORS 255.335, 255.235, 255.005,
// 255.295, 246.021 and 260.034 and from the published notices and manuals of 2023 to 2027.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OR_SCHOOLS_DECLARED_RULES,
  OR_SCHOOLS_FIXTURES,
} from '../../__fixtures__/or/schools/index.ts';
import { COLLEGE_BOARD } from '../../__fixtures__/or/schools/offices.ts';
import {
  SATURDAY,
  THURSDAY,
  TUESDAY,
  daysBefore,
  federalHolidays,
  weekdayOf,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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
import type { ContestRef, IsoDate, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  INCUMBENT_FROM,
  OR_SCHOOL_DISTRICT,
  OR_SCHOOL_REGULAR,
  orSchoolsPart,
  regularDistrictDay,
} from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('OR', orSchoolsPart);

const suite: StateSuiteInput = {
  state: 'OR',
  rules,
  fixtures: OR_SCHOOLS_FIXTURES,
  declaredRules: OR_SCHOOLS_DECLARED_RULES,
  officialHosts: ['oregonlegislature.gov', 'sos.oregon.gov', 'multco.us', 'columbiacountyor.gov'],
  // Every board of this family is nonpartisan.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const college = fixtureOffice('OR', COLLEGE_BOARD, 'hand');

/** ORS 187.020(1), for a holiday the Governor appoints. */
const APPOINTED_HOLIDAY = {
  citation: 'ORS 187.020(1)',
  sourceUrl: 'https://www.oregonlegislature.gov/bills_laws/ors/ors187.html',
  quote: 'Every day appointed by the Governor as a holiday.',
  validFrom: '2023-01-01',
  validTo: null,
};

function regular(date: IsoDate): ContestRef {
  return { date, kind: 'general', party: null };
}

function byTrack(tracks: readonly TrackOut[]): Readonly<Record<string, TrackOut>> {
  return Object.fromEntries(tracks.map((t) => [t.track, t]));
}

describe('OR school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkCyclesPresent(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is the expansion test's case.
    expect(orSchoolsPart.schedules).toEqual([OR_SCHOOL_REGULAR]);
    expect(orSchoolsPart.trackSets).toEqual([OR_SCHOOL_DISTRICT]);
    for (const id of [...orSchoolsPart.schedules, ...orSchoolsPart.trackSets]) {
      expect(id.startsWith('or_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of OR_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('OR', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
      for (const contest of fixture.contests) {
        const office = fixtureOffice('OR', contest.office, contest.id);
        for (const out of rules.contests({ office, year: contest.year })) {
          const kinds = rules.filingTracks({ office, contest: out }).map((t) => t.track);
          expect(new Set(kinds).size, `${contest.id} ${out.date}`).toBe(kinds.length);
        }
      }
    }
  });

  it('district elections are in May of odd years', () => {
    // 255.335(1): the third Tuesday in May of each odd year, nonpartisan, decided by plurality.
    expect(
      rules
        .contests({ office: college, year: 2025 })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
    ).toEqual([['2025-05-20', 'general', null, false]]);
    expect(rules.contests({ office: college, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: college, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-05-15',
    ]);
    // The part serves the regular district elections from 2023.
    expect(rules.contests({ office: college, year: 2021 })).toEqual([]);
    for (let year = 2023; year <= 2060; year += 2) {
      const day = regularDistrictDay(year);
      expect(weekdayOf(day), String(year)).toBe(TUESDAY);
      expect(day >= `${String(year)}-05-15` && day <= `${String(year)}-05-21`, day).toBe(true);
    }
  });

  it('a district candidate files in the district window', () => {
    // 2025: the 61st day before Tuesday 20 May is Thursday 20 March; 40 days before it Saturday
    // 8 February (255.235(2)(a)); by 5 p.m. (246.021(1)); $10 or a petition (255.235(1)).
    const tracks = byTrack(rules.filingTracks({ office: college, contest: regular('2025-05-20') }));
    const filer = tracks['nonpartisan'];
    expect([
      filer?.opensOn?.value,
      filer?.closesOn.value,
      filer?.closesTime?.value,
      filer?.petitionDue?.value,
      filer?.withdrawalDeadline?.value,
    ]).toEqual(['2025-02-08', '2025-03-20', '17:00', '2025-03-20', '2025-03-20']);
    expect(filer?.fee?.value).toEqual({ kind: 'fixed', cents: 1000 });
    expect(filer?.closesTime?.citation.citation).toBe('ORS 246.021(1)');
    expect(filer?.whereToFile?.citation.citation).toBe('ORS 255.005(5)');
    // The petition's lesser of 25 electors and 10 percent states no single count: not known yet.
    expect(filer?.signatures?.value).toEqual({ kind: 'none' });
    // Before ORS 260.034 there is no incumbent track.
    expect(Object.keys(tracks)).toEqual(['nonpartisan']);
  });

  it('an elected incumbent files seven days earlier from 2026', () => {
    const tracks = byTrack(rules.filingTracks({ office: college, contest: regular('2027-05-18') }));
    expect(Object.keys(tracks)).toEqual(['nonpartisan', 'incumbent']);
    const incumbent = tracks['incumbent'];
    expect([
      incumbent?.opensOn?.value,
      incumbent?.closesOn.value,
      incumbent?.closesTime?.value,
      incumbent?.withdrawalDeadline?.value,
    ]).toEqual(['2027-02-06', '2027-03-11', '17:00', '2027-03-18']);
    expect(incumbent?.closesOn.citation.citation).toBe('ORS 260.034');
    expect(incumbent?.closesOn.citation.validFrom).toBe(INCUMBENT_FROM);
    expect(tracks['nonpartisan']?.closesOn.value).toBe('2027-03-18');
  });

  it('the window falls on its weekdays every year', () => {
    for (let year = 2023; year <= 2060; year += 2) {
      const election = regularDistrictDay(year);
      const tracks = byTrack(rules.filingTracks({ office: college, contest: regular(election) }));
      // The first day is never moved: 101 days before a Tuesday is a Saturday.
      expect(weekdayOf(tracks['nonpartisan']?.opensOn?.value ?? ''), String(year)).toBe(SATURDAY);
      expect(tracks['nonpartisan']?.closesOn.value, String(year)).toBe(daysBefore(election, 61));
      expect(weekdayOf(tracks['nonpartisan']?.closesOn.value ?? ''), String(year)).toBe(THURSDAY);
      if (year >= 2027) {
        expect(tracks['incumbent']?.closesOn.value, String(year)).toBe(daysBefore(election, 68));
      }
    }
  });

  it('a deadline on a holiday moves to the next business day (246.021)', () => {
    // No Oregon or federal holiday falls in March; a holiday the Governor appoints (187.020) on
    // Thursday 18 March 2027 would move the deadline to Friday 19 March.
    const appointed = (year: number): HolidayCalendar => ({
      state: 'OR',
      year,
      holidays: [
        ...federalHolidays(year),
        ...(year === 2027
          ? [{ date: '2027-03-18', name: 'Appointed holiday', citation: APPOINTED_HOLIDAY }]
          : []),
      ],
    });
    const tracks = byTrack(
      orSchoolsPart.filingTracks({ office: college, contest: regular('2027-05-18') }, appointed),
    );
    expect(tracks['nonpartisan']?.closesOn.value).toBe('2027-03-19');
    expect(tracks['incumbent']?.closesOn.value).toBe('2027-03-11');
  });

  it('only the regular district election has tracks', () => {
    expect(rules.filingTracks({ office: college, contest: regular('2026-05-19') })).toEqual([]);
    expect(
      rules.filingTracks({
        office: college,
        contest: { date: '2027-05-18', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(rules.filingTracks({ office: college, contest: regular('2027-11-02') })).toEqual([]);
    expect(rules.filingTracks({ office: college, contest: regular('2021-05-18') })).toEqual([]);
  });

  it('the result is determined by the 45th day after the election', () => {
    expect(rules.certificationDate({ office: college, contest: regular('2027-05-18') })).toEqual(
      expect.objectContaining({ value: '2027-07-02' }),
    );
    expect(rules.certificationDate({ office: college, contest: regular('2026-05-19') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(orSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'community-college-board']);
    const cases = [
      ['school-board', 'nonpartisan', '2027-01-01'],
      ['school-board', 'incumbent', '2027-01-01'],
      ['community-college-board', 'nonpartisan', '2025-01-01'],
      ['community-college-board', 'incumbent', '2027-01-01'],
    ] as const;
    for (const [type, track, on] of cases) {
      const template = rules.runPlan(type, track, on);
      expect(template, `${type} ${track}`).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'OR');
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
    }
    expect(rules.runPlan('school-board', 'write_in', '2027-01-01')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2022-12-31')).toBeNull();
    expect(rules.runPlan('community-college-board', 'incumbent', '2025-12-31')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2027-01-01')).toBeNull();
  });

  it('run plan for a district filer', () => {
    const template = rules.runPlan('community-college-board', 'nonpartisan', '2027-01-01');
    expect(template).not.toBeNull();
    if (template !== null) {
      assertRunPlanTemplate(template, 'OR');
      expect(template.steps[0]?.note?.ruleCitation).toBe('ORS 341.326(2)');
      expect(template.steps[3]?.note?.ruleCitation).toBe('ORS 255.235(2)(a)');
      expect(template.steps[4]?.note?.ruleCitation).toBe('ORS 255.235(1)(b)');
    }
    const incumbent = rules.runPlan('school-board', 'incumbent', '2027-01-01');
    expect(incumbent?.steps[0]?.note?.ruleCitation).toBe('ORS 332.018(2)');
    expect(incumbent?.steps[3]?.note?.ruleCitation).toBe('ORS 260.034');
  });

  it('an id the part does not own throws', () => {
    const holidays = (year: number) => rules.holidays(year);
    expect(() =>
      orSchoolsPart.contests(
        { office: { ...college, schedule: 'or_other' }, year: 2027 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      orSchoolsPart.filingTracks(
        { office: { ...college, trackSet: 'or_other' }, contest: regular('2027-05-18') },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // Every fixture date is one a notice or manual published; none is after the 2027 election.
    for (const fixture of OR_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(/202[89]-/.test(text), fixture.source.url).toBe(false);
    }
  });
});
