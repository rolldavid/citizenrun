import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MA_PARTY_FIXTURES, MA_PARTY_STATE_TEST_CASES } from '../../__fixtures__/ma/party/index.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from '../../__fixtures__/ma/party/offices.ts';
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
import type { StateHolidays } from '../../compose.ts';
import { FRIDAY, addDays, federalHolidays, weekdayOf } from '../../dates.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  DEADLINE_HOUR,
  FILING_DEADLINE,
  FIRST_SERVED_YEAR,
  MA_PARTY_PRESIDENTIAL_PRIMARY,
  MA_PARTY_WARD_TOWN_COMMITTEE,
  PARTY_ENROLLMENT,
  PARTY_OFFICE_TYPE,
  REGISTRARS_DEADLINE,
  SIGNATURES_NEEDED,
  maPartyPart,
} from './party.ts';

/** `federalHolidays` serves 2021 on (Juneteenth's first year). */
const FIRST_FEDERAL_LIST_YEAR = 2021;
/** The Gregorian calendar repeats its dates and weekdays every 28 years from 1901 to 2099. */
const CALENDAR_CYCLE = 28;

/**
 * The federal holidays (a family other than statewide gives no state list, D-951) as Massachusetts
 * observes the days it shares with them, reaching back to the 2016 fixture's years. A year before
 * 2021 takes the list of the year 28 later, which falls on the same weekdays, moved back 28 years,
 * without Juneteenth, which 2021 first made a holiday. A holiday the federal list observes on a
 * Friday because it falls on a Saturday stays on the Saturday: M.G.L. c. 4, s. 7, clause
 * Eighteenth moves a legal holiday only "when any of said days occurs on Sunday" (the 2023 calendar
 * keeps the registrars' deadline on Friday, 10 November 2023, the day before Veterans Day).
 */
/** The fixed-date holidays the federal list and c. 4, s. 7 share, as MM-DD. */
const FIXED_DATE_HOLIDAYS: readonly string[] = ['01-01', '06-19', '07-04', '11-11', '12-25'];

const federalCalendar: StateHolidays = (year) => {
  const list =
    year >= FIRST_FEDERAL_LIST_YEAR
      ? federalHolidays(year)
      : federalHolidays(year + CALENDAR_CYCLE)
          .filter((h) => !h.name.startsWith('Juneteenth'))
          .map((h) => ({
            ...h,
            date: `${String(Number(h.date.slice(0, 4)) - CALENDAR_CYCLE)}${h.date.slice(4)}`,
          }));
  const holidays = list.map((h) => {
    const saturday = addDays(h.date, 1);
    return weekdayOf(h.date) === FRIDAY && FIXED_DATE_HOLIDAYS.includes(saturday.slice(5))
      ? { ...h, date: saturday }
      : h;
  });
  return { state: 'MA', year, holidays };
};

/** The part alone, with the federal list. */
const rules = partRulesForTest('MA', maPartyPart, federalCalendar);

const member: OfficeRef = fixtureOffice('MA', WARD_TOWN_COMMITTEE_MEMBER, 'ward town committee');

const declaration: RuleDeclaration = {
  id: 'ma.ma_party_ward_town_committee.party_primary',
  trackSet: MA_PARTY_WARD_TOWN_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['petitionDue', 'closesOn'],
    reason:
      'The papers are filed by the third Tuesday in November of the year before the primary, a Tuesday from 15 to 21 November, and are due at the registrars eleven days before it, a Friday from 4 to 10 November; no legal holiday falls on those days (Veterans Day is 11 November, Thanksgiving 22 to 28 November), so neither date ever moves.',
  },
};

const SUITE: StateSuiteInput = {
  state: 'MA',
  rules,
  fixtures: MA_PARTY_FIXTURES,
  declaredRules: [declaration],
  officialHosts: [
    'sec.state.ma.us',
    'malegislature.gov',
    'www.eastlongmeadowma.gov',
    'ocpf2.blob.core.windows.net',
    'www.uxbridge-ma.gov',
  ],
  // A ward or town committee member is chosen at the party's primary only: no independent filer.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

/** Every contest the fixtures hold, as the rules give it. */
function fixtureContests(): { office: OfficeRef; contest: ContestRef }[] {
  return MA_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('MA', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Massachusetts party part', () => {
  it('the test calendar is the federal list as Massachusetts observes it', () => {
    // 2015 by hand: Veterans Day Wednesday 11 November, Thanksgiving 26 November; no Juneteenth.
    const dates = federalCalendar(2015).holidays.map((h) => h.date);
    expect(dates).toContain('2015-11-11');
    expect(dates).toContain('2015-11-26');
    expect(dates.some((d) => d.endsWith('-06-19'))).toBe(false);
    // 2023: Veterans Day fell on Saturday 11 November; the federal list observes it on Friday 10
    // November, Massachusetts on the Saturday itself.
    const days2023 = federalCalendar(2023).holidays.map((h) => h.date);
    expect(federalHolidays(2023).map((h) => h.date)).toContain('2023-11-10');
    expect(days2023).toContain('2023-11-11');
    expect(days2023).not.toContain('2023-11-10');
    // 2025: Independence Day fell on Friday 4 July itself and stays there.
    expect(federalCalendar(2025).holidays).toEqual(federalHolidays(2025));
    expect(federalCalendar(2025).holidays.map((h) => h.date)).toContain('2025-07-04');
  });

  it('fixtures reproduce the published calendars', async () => {
    expect(MA_PARTY_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkCyclesPresent,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ma/party.yaml names each id.
    expect(maPartyPart.family).toBe('party');
    expect(maPartyPart.schedules).toEqual([MA_PARTY_PRESIDENTIAL_PRIMARY]);
    expect(maPartyPart.trackSets).toEqual([MA_PARTY_WARD_TOWN_COMMITTEE]);
    for (const id of [...maPartyPart.schedules, ...maPartyPart.trackSets]) {
      expect(id).toMatch(/^ma_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(maPartyPart.schedules);
    expect(rules.trackSets).toEqual(maPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      expect(contests).toHaveLength(3);
      for (const { office, contest } of contests) {
        // The pipeline gives each contest its party jurisdiction's party; the tracks are the same.
        for (const party of [null, 'democratic', 'republican']) {
          const kinds = rules
            .filingTracks({ office, contest: { ...contest, party } })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(['party_primary']);
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(maPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2027-08-03');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'MA');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      // The signatures are due at the local registrars first (c. 53, s. 46), the papers at the
      // Secretary (c. 53, s. 48); party offices are outside the campaign finance law.
      expect(
        plan.steps.filter((s) => s.note !== null).map((s) => [s.id, s.note?.ruleCitation]),
      ).toEqual([
        ['check_eligibility', 'M.G.L. c. 52, § 2'],
        ['collect_signatures', 'M.G.L. c. 53, § 46'],
        ['file_paperwork', 'M.G.L. c. 53, § 48'],
      ]);
      expect(plan.steps[2]?.note?.quote).toBe(REGISTRARS_DEADLINE.quote);
      expect(plan.steps[0]?.note?.quote).toBe(PARTY_ENROLLMENT.quote);
    }
    // The part gives no other track, so it answers no other plan; nor before the years it serves.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2027-08-03')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2027-08-03')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2015-12-31')).toBeNull();
  });

  it('party committees at the presidential primary', async () => {
    // c. 53, s. 28: the first Tuesday in March of a presidential year. One contest in 2024 on the
    // fixture's date and none in 2026 (the pipeline sets its party from the office). Worked by hand
    // for later years: 1 March 2028 is a Wednesday, so 7 March 2028; 1 March 2032 is a Monday, so
    // 2 March 2032.
    const years: Record<number, string> = {
      2016: '2016-03-01',
      2020: '2020-03-03',
      2024: '2024-03-05',
      2028: '2028-03-07',
      2032: '2032-03-02',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2033; year += 1) {
        const date = years[year];
        expect(
          rules
            .contests({ office: member, year })
            .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
          String(year),
        ).toEqual(date === undefined ? [] : [[date, 'primary', null, true]]);
      }
    });
  });

  it('two deadlines for nomination papers', () => {
    // The 2024 primary: due at the local registrars by 5 p.m. on Friday, 10 November 2023, and at
    // the Secretary by Tuesday, 21 November 2023 (the third Tuesday in November), each cited.
    const contest: ContestRef = { date: '2024-03-05', kind: 'primary', party: 'democratic' };
    const [track] = rules.filingTracks({ office: member, contest });
    expect(track?.petitionDue).toEqual({ value: '2023-11-10', citation: REGISTRARS_DEADLINE });
    expect(track?.closesOn).toEqual({ value: '2023-11-21', citation: FILING_DEADLINE });
    expect(track?.closesTime).toEqual({ value: '17:00', citation: DEADLINE_HOUR });
    expect(track?.signatures).toEqual({
      value: { kind: 'fixed', count: 5 },
      citation: SIGNATURES_NEEDED,
    });
    expect(track?.whereToFile?.value).toBe('the Secretary of the Commonwealth, Elections Division');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.fee?.citation.quote).toContain('no filing fees');
    expect(track?.withdrawalDeadline?.value).toBe('2023-11-24');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('M.G.L. c. 55B, § 5');
    // No first day to circulate or file was read for these papers.
    expect([track?.opensOn, track?.petitionOpens]).toEqual([null, null]);
  });

  it('the 2028 papers are due in November 2027', () => {
    // Worked by hand: 2 November 2027 is the first Tuesday, so the third is 16 November 2027 and
    // the registrars' day, eleven days before, is Friday 5 November 2027. A rule test, not a fixture.
    const contest: ContestRef = { date: '2028-03-07', kind: 'primary', party: 'republican' };
    const [track] = rules.filingTracks({ office: member, contest });
    expect([track?.petitionDue?.value, track?.closesOn.value]).toEqual([
      '2027-11-05',
      '2027-11-16',
    ]);
  });

  it('a contest other than the presidential primary has no track and no certification', () => {
    const statePrimary: ContestRef = { date: '2026-09-01', kind: 'primary', party: 'democratic' };
    const general: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
    const primary: ContestRef = { date: '2024-03-05', kind: 'primary', party: 'democratic' };
    expect(rules.filingTracks({ office: member, contest: statePrimary })).toEqual([]);
    expect(rules.filingTracks({ office: member, contest: general })).toEqual([]);
    expect(rules.certificationDate({ office: member, contest: general })).toBeNull();
    expect(rules.certificationDate({ office: member, contest: primary })).toBeNull();
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'MA', year, holidays: [] });
    expect(() =>
      maPartyPart.contests(
        { office: { ...member, schedule: 'ma_state_primary' }, year: 2024 },
        holidays,
      ),
    ).toThrow(new RangeError('MA party: unknown schedule ma_state_primary'));
    expect(() =>
      maPartyPart.filingTracks(
        {
          office: { ...member, trackSet: 'ma_party_nomination' },
          contest: { date: '2024-03-05', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('MA party: unknown track set ma_party_nomination'));
    expect(() => rules.contests({ office: member, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: member, year: 2101 })).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // Massachusetts has no wave-dates row; no fixture holds a 2028 date of any kind (D-380).
    const text = JSON.stringify(MA_PARTY_FIXTURES);
    expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
    expect(text).not.toContain('2027-11-');
  });
});
