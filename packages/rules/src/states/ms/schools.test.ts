// Mississippi's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holidays (the family gives none of the state's), and its own cases worked by
// hand from Miss. Code Ann. §§ 37-5-7, 37-5-9, 37-7-215, 37-7-225 and 37-7-227 as Laws 2024,
// S.B. 2144 and Laws 2025, S.B. 2659 left them.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MS_SCHOOLS_FIXTURES } from '../../__fixtures__/ms/schools/index.ts';
import {
  CONSOLIDATED_TRUSTEE,
  COUNTY_BOARD_MEMBER,
} from '../../__fixtures__/ms/schools/offices.ts';
import { THURSDAY, TUESDAY, federalHolidays, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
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
  MS_SCHOOL_BOARD,
  MS_SCHOOL_COUNTY_BOARD,
  MS_SCHOOL_HOLMES_KEY,
  MS_SCHOOL_TRUSTEE,
  msSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('MS', msSchoolsPart);

const NEVER_ROLLS_REASON =
  'Through 30 June 2025 the window runs from the 90th day (a Wednesday, 4 to 10 August) to the 60th day (a Friday, 3 to 9 September) before a general held on the first Tuesday after the first Monday in November; from 1 July 2025 from the 105th day (a Tuesday, 20 to 26 July) to the 75th (a Thursday, 19 to 25 August). No holiday of the state or the federal list falls on those days.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ms.ms_school_county_board.nonpartisan',
    trackSet: MS_SCHOOL_COUNTY_BOARD,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS_REASON },
  },
  {
    id: 'ms.ms_school_trustee.nonpartisan',
    trackSet: MS_SCHOOL_TRUSTEE,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS_REASON },
  },
];

const suite: StateSuiteInput = {
  state: 'MS',
  rules,
  fixtures: MS_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.ms.gov', 'billstatus.ls.state.ms.us'],
  // County boards of education and school district trustees run on the nonpartisan ballot.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(base: typeof COUNTY_BOARD_MEMBER, templateKey?: string): OfficeRef {
  const ref = fixtureOffice('MS', base, 'hand');
  return templateKey === undefined ? ref : { ...ref, templateKey };
}

function tracks(ref: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: ref, contest });
}

const GENERAL_2027: ContestRef = { date: '2027-11-02', kind: 'general', party: null };

describe('MS school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is checked by pipeline/stages/pilots/ms.schools.test.ts.
    for (const id of [...msSchoolsPart.schedules, ...msSchoolsPart.trackSets]) {
      expect(id.startsWith('ms_school_'), id).toBe(true);
    }
    expect([...msSchoolsPart.schedules, ...msSchoolsPart.trackSets]).toEqual([
      'ms_school_board',
      'ms_school_county_board',
      'ms_school_trustee',
    ]);
  });

  it('one track of each kind', () => {
    for (const fixture of MS_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracks(
          fixtureOffice('MS', fixtureCase.office, fixtureCase.id),
          fixtureCase.contest,
        ).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('runoffs have no filing tracks', () => {
    for (const base of [COUNTY_BOARD_MEMBER, CONSOLIDATED_TRUSTEE]) {
      for (const contest of rules.contests({ office: office(base), year: 2027 })) {
        const expected = contest.kind === 'general' ? 1 : 0;
        expect(tracks(office(base), contest)).toHaveLength(expected);
      }
    }
  });

  it('the 2027 contests, worked by hand', () => {
    // 2 November 2027 is the first Tuesday after the first Monday in November (§ 37-7-215); the
    // runoff is four weeks later, 30 November (Laws 2024, S.B. 2144, from 1 January 2025).
    for (const base of [COUNTY_BOARD_MEMBER, CONSOLIDATED_TRUSTEE]) {
      expect(
        rules
          .contests({ office: office(base), year: 2027 })
          .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
      ).toEqual([
        ['2027-11-02', 'general', null, false],
        ['2027-11-30', 'general_runoff', null, false],
      ]);
    }
  });

  it('school boards are nonpartisan', () => {
    for (const base of [COUNTY_BOARD_MEMBER, CONSOLIDATED_TRUSTEE]) {
      const kinds = tracks(office(base), GENERAL_2027).map((t) => t.track);
      expect(kinds).toEqual(['nonpartisan']);
      expect(kinds).not.toContain('party_primary');
    }
  });

  it('qualifying comes from the code: the 2027 window, worked by hand', () => {
    // 105 days before 2 November 2027 is Tuesday 20 July; 75 days before is Thursday 19 August.
    const [county] = tracks(office(COUNTY_BOARD_MEMBER), GENERAL_2027);
    const [trustee] = tracks(office(CONSOLIDATED_TRUSTEE), GENERAL_2027);
    for (const track of [county, trustee]) {
      expect(track?.opensOn?.value).toBe('2027-07-20');
      expect(track?.closesOn.value).toBe('2027-08-19');
      expect(track?.petitionDue?.value).toBe('2027-08-19');
      expect(track?.closesTime?.value).toBe('17:00');
      expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
      expect(track?.fee?.value).toEqual({ kind: 'none' });
    }
    expect(weekdayOf('2027-07-20')).toBe(TUESDAY);
    expect(weekdayOf('2027-08-19')).toBe(THURSDAY);
    expect(county?.closesOn.citation.citation).toBe('Miss. Code Ann. § 37-5-9');
    expect(county?.whereToFile?.value).toBe('the county election commissioners');
    expect(county?.whereToFile?.citation.citation).toBe('Miss. Code Ann. § 37-5-9');
    expect(trustee?.closesOn.citation.citation).toBe('Miss. Code Ann. § 37-7-225');
    expect(trustee?.whereToFile?.value).toBe('the county registrar');
    expect(trustee?.whereToFile?.citation.citation).toBe('Miss. Code Ann. § 37-7-225');
  });

  it('a 75th day on a holiday moves to the next business day', () => {
    // A calendar that makes Thursday 19 August 2027 a holiday: the petition is due Friday 20 August.
    const withHoliday = partRulesForTest('MS', msSchoolsPart, (year) => ({
      state: 'MS',
      year,
      holidays: [
        ...federalHolidays(year),
        ...(year === 2027
          ? [
              {
                date: '2027-08-19',
                name: 'test holiday',
                citation: {
                  citation: 'test',
                  sourceUrl: 'https://example.org/',
                  quote: 'test',
                  validFrom: '2027-01-01',
                  validTo: null,
                },
              },
            ]
          : []),
      ],
    }));
    const [track] = withHoliday.filingTracks({
      office: office(COUNTY_BOARD_MEMBER),
      contest: GENERAL_2027,
    });
    expect(track?.closesOn.value).toBe('2027-08-20');
    expect(track?.closesOn.citation.quote).toContain('seventy-fifth day before the election falls');
    expect(track?.opensOn?.value).toBe('2027-07-20');
  });

  it("Holmes County's board is elected in 2023 and every four years", () => {
    const holmes = office(COUNTY_BOARD_MEMBER, MS_SCHOOL_HOLMES_KEY);
    const years = [2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031].filter(
      (year) => rules.contests({ office: holmes, year }).length > 0,
    );
    expect(years).toEqual([2023, 2027, 2031]);
    const [general] = rules.contests({ office: holmes, year: 2027 });
    expect(general?.dateCitation.citation).toBe('Miss. Code Ann. § 37-5-7(4)');
  });

  it('the runoff moved from three to four weeks in 2025', () => {
    const county = office(COUNTY_BOARD_MEMBER);
    expect(rules.contests({ office: county, year: 2024 }).map((c) => c.date)).toEqual([
      '2024-11-05',
      '2024-11-26',
    ]);
    expect(rules.contests({ office: county, year: 2025 }).map((c) => c.date)).toEqual([
      '2025-11-04',
      '2025-12-02',
    ]);
  });

  it('run plans pass the shared check', () => {
    expect(msSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-07-21');
    expect(template).not.toBeNull();
    if (template === null) {
      return;
    }
    expect(() => {
      assertRunPlanTemplate(template, 'MS');
    }).not.toThrow();
    expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(template.steps[2]?.note?.ruleCitation).toBe('Miss. Code Ann. § 37-5-9');
    // No other track, no other office type, and nothing before the window's law took effect.
    expect(rules.runPlan('school-board', 'party_primary', '2026-07-21')).toBeNull();
    expect(rules.runPlan('community-college-board', 'nonpartisan', '2026-07-21')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2025-06-30')).toBeNull();
  });

  it('the composed part answers only its own ids', () => {
    expect(rules.schedules).toEqual([MS_SCHOOL_BOARD]);
    expect(rules.trackSets).toEqual([MS_SCHOOL_COUNTY_BOARD, MS_SCHOOL_TRUSTEE]);
    expect(
      rules.certificationDate({ office: office(COUNTY_BOARD_MEMBER), contest: GENERAL_2027 }),
    ).toBeNull();
  });
});
