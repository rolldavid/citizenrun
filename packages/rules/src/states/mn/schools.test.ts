// Minnesota's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holiday list, and its own cases worked by hand from Minn. Stat. 205A.03,
// 205A.04, 205A.06, 128D.08 and 645.15.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MN_SCHOOLS_FIXTURES } from '../../__fixtures__/mn/schools/index.ts';
import {
  MINNEAPOLIS_AT_LARGE,
  SCHOOL_BOARD,
  SCHOOL_BOARD_WITH_PRIMARY,
} from '../../__fixtures__/mn/schools/offices.ts';
import { TUESDAY, THURSDAY, daysBefore, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MN_SCHOOL_GENERAL,
  MN_SCHOOL_NONPARTISAN,
  MN_SCHOOL_PRIMARY_GENERAL,
  MN_SCHOOL_PRIMARY_NONPARTISAN,
  MN_SCHOOL_UNKNOWN,
  mnSchoolsPart,
} from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('MN', mnSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mn.mn_school_nonpartisan.nonpartisan',
    trackSet: MN_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The window of a district with no primary opens and closes a whole number of weeks before the general election, a Tuesday from 2 to 8 November: on Tuesdays from 13 July to 16 August, which no holiday of 645.44 reaches (Independence Day is moved to a Friday or a Monday)',
    },
  },
  {
    id: 'mn.mn_school_primary_nonpartisan.nonpartisan',
    trackSet: MN_SCHOOL_PRIMARY_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The window of a district with a primary opens 84 and closes 70 days before the second Tuesday in August (8 to 14 August): on Tuesdays from 16 May to 5 June, which no holiday of 645.44 reaches (Memorial Day is a Monday, Juneteenth falls after 5 June)',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MN',
  rules,
  fixtures: MN_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: [
    'northfieldschools.org',
    'duluthmn.gov',
    'olmstedcounty.gov',
    'vote.minneapolismn.gov',
    'revisor.mn.gov',
  ],
  // School board members are elected without partisan designation (205A.06, subd. 1).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function tracks(
  office: typeof SCHOOL_BOARD,
  contest: ContestRef,
  caseId = 'hand',
): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('MN', office, caseId), contest });
}

function dates(out: readonly TrackOut[]) {
  return out.map((t) => [
    t.track,
    t.opensOn?.value ?? null,
    t.closesOn.value,
    t.withdrawalDeadline?.value ?? null,
  ]);
}

describe('MN school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkCyclesPresent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is the expansion test's case.
    expect(mnSchoolsPart.schedules).toEqual([
      MN_SCHOOL_GENERAL,
      MN_SCHOOL_PRIMARY_GENERAL,
      MN_SCHOOL_UNKNOWN,
    ]);
    expect(mnSchoolsPart.trackSets).toEqual([MN_SCHOOL_NONPARTISAN, MN_SCHOOL_PRIMARY_NONPARTISAN]);
    for (const id of [...mnSchoolsPart.schedules, ...mnSchoolsPart.trackSets]) {
      expect(id.startsWith('mn_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MN_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracks(fixtureCase.office, fixtureCase.contest, fixtureCase.id).map(
          (t) => t.track,
        );
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
    // A district with no primary files for the general; one with a primary files for the primary.
    expect(tracks(SCHOOL_BOARD, { date: '2026-08-11', kind: 'primary', party: null })).toEqual([]);
    expect(
      tracks(SCHOOL_BOARD_WITH_PRIMARY, { date: '2026-11-03', kind: 'general', party: null }),
    ).toEqual([]);
  });

  it('the 2026 period with no primary', () => {
    // 3 November 2026 less 112 days is Tuesday 14 July; less 98 days Tuesday 28 July; the
    // withdrawal is two days after the last day, Thursday 30 July (205A.06, subd. 5).
    const out = tracks(SCHOOL_BOARD, { date: '2026-11-03', kind: 'general', party: null });
    expect(dates(out)).toEqual([['nonpartisan', '2026-07-14', '2026-07-28', '2026-07-30']]);
    const [track] = out;
    expect(track?.opensOn?.citation.citation).toContain('2025 Minn. Laws ch. 39');
    expect(track?.closesTime).toBeNull();
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 200 });
    expect(track?.fee?.citation.citation).toBe('Minn. Stat. 205A.06, subd. 3');
    expect(track?.whereToFile?.value).toBe('the school district clerk');
    expect(track?.alternatives).toEqual([]);
  });

  it('the window moved on 1 January 2026', () => {
    // 5 November 2024 less 98 days is Tuesday 30 July and less 84 days Tuesday 13 August, the text
    // before 2025 c 39 art 8 s 79; 2 November 2027 less 112 days is Tuesday 13 July, less 98
    // Tuesday 27 July, the text after it.
    expect(
      dates(tracks(SCHOOL_BOARD, { date: '2024-11-05', kind: 'general', party: null })),
    ).toEqual([['nonpartisan', '2024-07-30', '2024-08-13', '2024-08-15']]);
    expect(
      dates(tracks(SCHOOL_BOARD, { date: '2027-11-02', kind: 'general', party: null })),
    ).toEqual([['nonpartisan', '2027-07-13', '2027-07-27', '2027-07-29']]);
  });

  it('the windows count back from the election', () => {
    for (const [general, primary] of [
      ['2023-11-07', '2023-08-08'],
      ['2024-11-05', '2024-08-13'],
      ['2026-11-03', '2026-08-11'],
    ] as const) {
      const [late] = tracks(SCHOOL_BOARD, { date: general, kind: 'general', party: null });
      const [early] = tracks(SCHOOL_BOARD_WITH_PRIMARY, {
        date: primary,
        kind: 'primary',
        party: null,
      });
      const [from, to] = general < '2026-01-01' ? [98, 84] : [112, 98];
      expect(late?.opensOn?.value).toBe(daysBefore(general, from));
      expect(late?.closesOn.value).toBe(daysBefore(general, to));
      expect(early?.opensOn?.value).toBe(daysBefore(primary, 84));
      expect(early?.closesOn.value).toBe(daysBefore(primary, 70));
      for (const d of [late?.opensOn?.value, late?.closesOn.value, early?.closesOn.value]) {
        expect(weekdayOf(d ?? ''), d ?? undefined).toBe(TUESDAY);
      }
      expect(weekdayOf(early?.withdrawalDeadline?.value ?? ''), primary).toBe(THURSDAY);
    }
  });

  it('the schedules give the statute dates in every year', () => {
    const board = fixtureOffice('MN', SCHOOL_BOARD, 'hand');
    const withPrimary = fixtureOffice('MN', SCHOOL_BOARD_WITH_PRIMARY, 'hand');
    // A board chooses the odd or the even year (205A.04): both years carry the statute's date.
    expect(rules.contests({ office: board, year: 2027 }).map((c) => [c.date, c.kind])).toEqual([
      ['2027-11-02', 'general'],
    ]);
    expect(rules.contests({ office: board, year: 2028 }).map((c) => [c.date, c.kind])).toEqual([
      ['2028-11-07', 'general'],
    ]);
    expect(
      rules.contests({ office: withPrimary, year: 2028 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2028-08-08', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    for (const c of rules.contests({ office: withPrimary, year: 2027 })) {
      expect(c.electsOutright).toBe(false);
    }
    expect(() => rules.contests({ office: board, year: 2015 })).toThrow(RangeError);
    // A board no source sizes or dates: no contest in any year.
    const unknown = fixtureOffice('MN', { ...SCHOOL_BOARD, schedule: MN_SCHOOL_UNKNOWN }, 'hand');
    for (const year of [2026, 2027, 2028]) {
      expect(rules.contests({ office: unknown, year })).toEqual([]);
    }
  });

  it('Minneapolis candidates file with the city', () => {
    const [track] = tracks(MINNEAPOLIS_AT_LARGE, {
      date: '2026-08-11',
      kind: 'primary',
      party: null,
    });
    expect(track?.whereToFile?.value).toBe('the filing office for Minneapolis municipal officers');
    expect(track?.whereToFile?.citation.citation).toBe('Minn. Stat. 128D.08, subd. 1');
    const [other] = tracks(SCHOOL_BOARD_WITH_PRIMARY, {
      date: '2026-08-11',
      kind: 'primary',
      party: null,
    });
    expect(other?.whereToFile?.value).toBe('the school district clerk');
  });

  it('a last day on a holiday moves to the next business day', () => {
    // No published year shows it; worked by hand with a calendar that makes the 2026 closing day,
    // Tuesday 28 July, a holiday: 645.15 moves it to Wednesday 29 July, and the withdrawal to
    // Friday 31 July.
    const moved = partRulesForTest('MN', mnSchoolsPart, (year) => ({
      state: 'MN',
      year,
      holidays:
        year === 2026
          ? [
              {
                date: '2026-07-28',
                name: 'test holiday',
                citation: {
                  citation: 'test',
                  sourceUrl: 'https://www.revisor.mn.gov/statutes/cite/645.44',
                  quote: 'test',
                  validFrom: '2016-01-01',
                  validTo: null,
                },
              },
            ]
          : [],
    }));
    const [track] = moved.filingTracks({
      office: fixtureOffice('MN', SCHOOL_BOARD, 'hand'),
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(track?.closesOn.value).toBe('2026-07-29');
    expect(track?.closesOn.citation.citation).toBe('Minn. Stat. 645.15');
    expect(track?.withdrawalDeadline?.value).toBe('2026-07-31');
  });

  it('no certification date: the canvass is a range of days', () => {
    expect(
      rules.certificationDate({
        office: fixtureOffice('MN', SCHOOL_BOARD, 'hand'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(mnSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-07-14');
    expect(template).not.toBeNull();
    if (template !== null) {
      expect(() => {
        assertRunPlanTemplate(template, 'MN');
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
    // No other track is filed for a school board, and no other type is this part's.
    expect(rules.runPlan('school-board', 'party_primary', '2026-07-14')).toBeNull();
    expect(rules.runPlan('school-board', 'write_in', '2026-07-14')).toBeNull();
    expect(rules.runPlan('state-house', 'nonpartisan', '2026-07-14')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // Research's computed 2027 window and any 2028 date are never fixtures (D-380).
    for (const fixture of MN_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(/2027-07-1[3-9]|2027-07-2[0-7]|2028-/.test(text), fixture.source.url).toBe(false);
    }
  });
});
