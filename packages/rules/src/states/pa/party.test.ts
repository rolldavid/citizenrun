import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { PA_PARTY_FIXTURES } from '../../__fixtures__/pa/party/index.ts';
import {
  COUNTY_COMMITTEE_MEMBER,
  STATE_COMMITTEE_MEMBER,
} from '../../__fixtures__/pa/party/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  CIRCULATION,
  COUNTY_COMMITTEE_TYPE,
  COUNTY_FILING_OFFICE,
  COUNTY_SIGNATURES,
  ENROLLED_MEMBERS_ONLY,
  FILING_DEADLINE,
  FILING_HOUR,
  FIRST_SERVED_YEAR,
  NO_FEE,
  ORDER_2022,
  PA_PARTY_COUNTY_COMMITTEE,
  PA_PARTY_STATE_COMMITTEE,
  STATE_COMMITTEE_TYPE,
  STATE_FEE,
  STATE_FILING_OFFICE,
  STATE_SIGNATURES,
  paPartyPart,
} from './party.ts';

/** `federalHolidays` serves 2021 on (Juneteenth's first year). */
const FIRST_FEDERAL_LIST_YEAR = 2021;
/** The Gregorian calendar repeats its dates and weekdays every 28 years from 1901 to 2099. */
const CALENDAR_CYCLE = 28;

/**
 * The federal holidays (a family other than statewide gives no state list, D-951), reaching back to
 * the 2018 fixture's years: a year before 2021 takes the list of the year 28 later, which falls on
 * the same weekdays, moved back 28 years, without Juneteenth, which 2021 first made a holiday.
 */
const federalCalendar: StateHolidays = (year) => {
  if (year >= FIRST_FEDERAL_LIST_YEAR) {
    return { state: 'PA', year, holidays: federalHolidays(year) };
  }
  const shift = (d: string) => `${String(Number(d.slice(0, 4)) - CALENDAR_CYCLE)}${d.slice(4)}`;
  const holidays = federalHolidays(year + CALENDAR_CYCLE)
    .filter((h) => !h.name.startsWith('Juneteenth'))
    .map((h) => ({ ...h, date: shift(h.date) }));
  return { state: 'PA', year, holidays };
};

/** The part composed alone with the federal holidays. */
const rules = partRulesForTest('PA', paPartyPart, federalCalendar);

const stateCommittee: OfficeRef = fixtureOffice('PA', STATE_COMMITTEE_MEMBER, 'state committee');
const countyCommittee: OfficeRef = fixtureOffice('PA', COUNTY_COMMITTEE_MEMBER, 'county committee');

const stateCommitteeDeclaration: RuleDeclaration = {
  id: 'pa.pa_party_state_committee.party_primary',
  trackSet: PA_PARTY_STATE_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['opensOn', 'closesOn', 'petitionDue'],
    reason:
      "The State committee is elected at the general primary of the Governor's years, the third Tuesday of May (15 to 21 May); the window opens on the thirteenth Tuesday before it (13 to 19 February) and closes on the tenth (6 to 12 March), always Tuesdays, and the 2022 order's dates (Friday 18 March, Monday 28 March 2022) are business days. No federal holiday falls on a Tuesday from 13 to 19 February or from 6 to 12 March (Washington's Birthday is a Monday)",
  },
};

const SUITE: StateSuiteInput = {
  state: 'PA',
  rules,
  fixtures: PA_PARTY_FIXTURES,
  declaredRules: [stateCommitteeDeclaration],
  officialHosts: ['pa.gov', 'legis.state.pa.us'],
  // A party office is chosen at the party's primary only: no independent filer exists (Election
  // Code §§ 801(c), 907).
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
  return PA_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('PA', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

describe('Pennsylvania party part', () => {
  it('fixtures reproduce the published calendars', async () => {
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

  it('the federal list reaches back to the 2018 fixture', () => {
    const dates = federalCalendar(2018).holidays.map((h) => h.date);
    expect(dates).toContain('2018-02-19');
    expect(dates.some((d) => d.endsWith('-06-19'))).toBe(false);
    expect(federalCalendar(2017).holidays.map((h) => h.date)).toContain('2017-01-02');
    expect(federalCalendar(2022).holidays).toEqual(federalHolidays(2022));
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/pa/party.yaml names each id.
    expect(paPartyPart.family).toBe('party');
    expect(paPartyPart.schedules).toEqual([PA_PARTY_COUNTY_COMMITTEE, PA_PARTY_STATE_COMMITTEE]);
    expect(paPartyPart.trackSets).toEqual([PA_PARTY_COUNTY_COMMITTEE, PA_PARTY_STATE_COMMITTEE]);
    for (const id of [...paPartyPart.schedules, ...paPartyPart.trackSets]) {
      expect(id).toMatch(/^pa_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(paPartyPart.schedules);
    expect(rules.trackSets).toEqual(paPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      // 2018, 2022 and 2026, one primary per party; none in 2024.
      expect(contests).toHaveLength(6);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary']);
      }
      const county = rules.filingTracks({
        office: countyCommittee,
        contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      });
      expect(county.map((t) => t.track)).toEqual(['party_primary']);
    });
  });

  it('run plans pass the shared check', () => {
    expect(paPartyPart.runPlanOfficeTypes).toEqual([COUNTY_COMMITTEE_TYPE, STATE_COMMITTEE_TYPE]);
    for (const [type, office] of [
      [COUNTY_COMMITTEE_TYPE, COUNTY_FILING_OFFICE],
      [STATE_COMMITTEE_TYPE, STATE_FILING_OFFICE],
    ] as const) {
      const plan = rules.runPlan(type, 'party_primary', '2026-01-05');
      expect(plan).not.toBeNull();
      if (plan === null) {
        continue;
      }
      assertRunPlanTemplate(plan, 'PA');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      const notes = Object.fromEntries(plan.steps.map((s) => [s.id, s.note?.quote ?? null]));
      expect(notes['check_eligibility']).toBe(ENROLLED_MEMBERS_ONLY.quote);
      expect(notes['collect_signatures']).toBe(CIRCULATION.quote);
      expect(notes['file_paperwork']).toBe(office.quote);
      // No other track has a plan of this part, nor a date before the years it serves.
      for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
        expect(rules.runPlan(type, track, '2026-01-05')).toBeNull();
      }
      expect(rules.runPlan(type, 'party_primary', '2017-12-31')).toBeNull();
    }
    expect(rules.runPlan('state-senate', 'party_primary', '2026-01-05')).toBeNull();
  });

  it("the State committee is elected at the general primary of the Governor's years", async () => {
    // Worked by hand: the third Tuesday of May. 1 May 2030 is a Wednesday, so the Tuesdays are 7,
    // 14 and 21 May; 1 May 2034 is a Monday, so 2, 9 and 16 May.
    const expected: Record<number, string> = {
      2018: '2018-05-15',
      2022: '2022-05-17',
      2026: '2026-05-19',
      2030: '2030-05-21',
      2034: '2034-05-16',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2035; year += 1) {
        const contests = rules.contests({ office: stateCommittee, year });
        const date = expected[year];
        if (date === undefined) {
          expect(contests, String(year)).toEqual([]);
          continue;
        }
        expect(
          contests.map((c) => [c.date, c.kind, c.party, c.electsOutright, c.dateCitation.citation]),
        ).toEqual([
          [date, 'primary', 'democratic', true, 'Election Code § 603(a), 25 P.S. § 2753(a)'],
          [date, 'primary', 'republican', true, 'Election Code § 603(a), 25 P.S. § 2753(a)'],
        ]);
      }
    });
  });

  it('the county committee year is the party rules, so no contest is given', () => {
    for (let year = FIRST_SERVED_YEAR; year <= 2035; year += 1) {
      expect(rules.contests({ office: countyCommittee, year })).toEqual([]);
    }
  });

  it('the State committee files with the Secretary of the Commonwealth by five o’clock', () => {
    const [track, ...rest] = rules.filingTracks({
      office: stateCommittee,
      contest: { date: '2030-05-21', kind: 'primary', party: 'republican' },
    });
    expect(rest).toEqual([]);
    // 2030 by hand: 91 days before 21 May is Tuesday 19 February; 70 days, Tuesday 12 March;
    // fifteen days after, Wednesday 27 March.
    expect(track?.opensOn).toEqual({ value: '2030-02-19', citation: CIRCULATION });
    expect(track?.petitionOpens?.value).toBe('2030-02-19');
    expect(track?.closesOn).toEqual({ value: '2030-03-12', citation: FILING_DEADLINE });
    expect(track?.petitionDue?.value).toBe('2030-03-12');
    expect(track?.closesTime).toEqual({ value: '17:00', citation: FILING_HOUR });
    expect(track?.withdrawalDeadline?.value).toBe('2030-03-27');
    expect(track?.fee).toEqual({ value: { kind: 'fixed', cents: 2500 }, citation: STATE_FEE });
    expect(track?.signatures).toEqual({
      value: { kind: 'fixed', count: 100 },
      citation: STATE_SIGNATURES,
    });
    expect(track?.whereToFile).toEqual({
      value: 'the Secretary of the Commonwealth',
      citation: STATE_FILING_OFFICE,
    });
  });

  it('the 2022 window is the one the Supreme Court ordered', () => {
    const [track] = rules.filingTracks({
      office: stateCommittee,
      contest: { date: '2022-05-17', kind: 'primary', party: 'democratic' },
    });
    expect(track?.opensOn).toEqual({ value: '2022-03-18', citation: ORDER_2022 });
    expect(track?.closesOn).toEqual({ value: '2022-03-28', citation: ORDER_2022 });
    expect(track?.withdrawalDeadline).toEqual({ value: '2022-03-31', citation: ORDER_2022 });
    // The Code's Tuesdays would have been 15 February and 8 March.
    expect(track?.closesOn.value).not.toBe('2022-03-08');
  });

  it('the presidential-year primary moves the window', () => {
    // The county committee files for whatever spring primary its party's rules choose. 2024: the
    // fourth Tuesday of April, 23 April; its thirteenth and tenth Tuesdays, 23 January and
    // 13 February, as the Department's 2024 calendar prints them. 2026: 19 May, so 17 February and
    // 10 March. 2027 (a municipal primary, 18 May): 16 February and 9 March.
    const window = (date: string) => {
      const [track] = rules.filingTracks({
        office: countyCommittee,
        contest: { date, kind: 'primary', party: 'democratic' },
      });
      return [track?.opensOn?.value, track?.closesOn.value, track?.withdrawalDeadline?.value];
    };
    expect(window('2024-04-23')).toEqual(['2024-01-23', '2024-02-13', '2024-02-28']);
    expect(window('2026-05-19')).toEqual(['2026-02-17', '2026-03-10', '2026-03-25']);
    expect(window('2027-05-18')).toEqual(['2027-02-16', '2027-03-09', '2027-03-24']);
  });

  it('the county committee files with the county board, with no fee and ten signatures', () => {
    const [track] = rules.filingTracks({
      office: countyCommittee,
      contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
    });
    expect(track?.whereToFile).toEqual({
      value: 'the county board of elections',
      citation: COUNTY_FILING_OFFICE,
    });
    // "the ordinary closing hour of said office": no hour.
    expect(track?.closesTime).toBeNull();
    expect(track?.fee).toEqual({ value: { kind: 'none' }, citation: NO_FEE });
    expect(track?.signatures).toEqual({
      value: { kind: 'fixed', count: 10 },
      citation: COUNTY_SIGNATURES,
    });
  });

  it('a contest other than a spring primary has no track and no certification', () => {
    for (const contest of [
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2026-05-12', kind: 'primary', party: 'democratic' },
    ] as const) {
      for (const office of [stateCommittee, countyCommittee]) {
        expect(rules.filingTracks({ office, contest })).toEqual([]);
        expect(rules.certificationDate({ office, contest })).toBeNull();
      }
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'PA', year, holidays: [] });
    expect(() =>
      paPartyPart.contests(
        { office: { ...stateCommittee, schedule: 'pa_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('PA party: unknown schedule pa_primary'));
    expect(() =>
      paPartyPart.filingTracks(
        {
          office: { ...countyCommittee, trackSet: 'pa_partisan' },
          contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
        },
        holidays,
      ),
    ).toThrow(new RangeError('PA party: unknown track set pa_partisan'));
    expect(() => rules.contests({ office: stateCommittee, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: stateCommittee, year: 2101 })).toThrow(RangeError);
  });
});
