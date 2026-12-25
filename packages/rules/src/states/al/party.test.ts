import { describe, expect, it } from 'vitest';
import { AL_PARTY_FIXTURES } from '../../__fixtures__/al/party/index.ts';
import { ELMORE_COUNTY_MEMBER, MADISON_STATE_MEMBER } from '../../__fixtures__/al/party/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { FRIDAY, federalHolidays, weekdayOf } from '../../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AL_PARTY_COMMITTEE,
  AL_PARTY_RUN_PLAN_OFFICE_TYPE,
  COUNTY_COMMITTEE_KEY,
  STATE_COMMITTEE_KEY,
  alPartyPart,
  isCommitteeYear,
} from './party.ts';

const OFFICIAL_HOSTS = ['sos.alabama.gov', 'alaleg.gov', 'alison.legislature.state.al.us'];

/** `federalHolidays` serves 2021 on (Juneteenth's first year). */
const FIRST_FEDERAL_LIST_YEAR = 2021;
/** The Gregorian calendar repeats its dates and weekdays every 28 years from 1901 to 2099. */
const CALENDAR_CYCLE = 28;

/**
 * The federal holidays (a family other than statewide gives no state list, D-951), reaching back to
 * the 2018 fixture's year: a year before 2021 takes the list of the year 28 later, which falls on
 * the same weekdays, moved back 28 years, without Juneteenth, which 2021 first made a holiday.
 */
const federalCalendar: StateHolidays = (year) => {
  if (year >= FIRST_FEDERAL_LIST_YEAR) {
    return { state: 'AL', year, holidays: federalHolidays(year) };
  }
  const shift = (d: string) => `${String(Number(d.slice(0, 4)) - CALENDAR_CYCLE)}${d.slice(4)}`;
  const holidays = federalHolidays(year + CALENDAR_CYCLE)
    .filter((h) => !h.name.startsWith('Juneteenth'))
    .map((h) => ({ ...h, date: shift(h.date) }));
  return { state: 'AL', year, holidays };
};

/** The part composed alone with the federal holidays. */
const rules = partRulesForTest('AL', alPartyPart, federalCalendar);

const committeeDeclaration: RuleDeclaration = {
  id: 'al.al_party_committee.party_primary',
  trackSet: AL_PARTY_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'The declaration is due on the 116th day before a Tuesday primary, always a Friday: 9 February 2018 (first Tuesday in June), 28 January 2022 (fourth Tuesday in May), and from Act 2025-283 the Friday 23 to 29 January before a primary on 19 to 25 May, the Tuesday before Memorial Day; no federal or Alabama holiday falls on a Friday from 23 January to 1 February (New Year’s Day is 1 January, the King and Lee birthday the third Monday in January)',
  },
};

runStateRulesSuite({
  state: 'AL',
  rules,
  fixtures: AL_PARTY_FIXTURES,
  declaredRules: [committeeDeclaration],
  officialHosts: OFFICIAL_HOSTS,
  // The committees are chosen in each party's primary only: no independent filer exists.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
});

const stateMember: OfficeRef = fixtureOffice('AL', MADISON_STATE_MEMBER, 'al party test');
const countyMember: OfficeRef = fixtureOffice('AL', ELMORE_COUNTY_MEMBER, 'al party test');

describe('Alabama party part', () => {
  it('the test calendar is the federal list moved back 28 years', () => {
    // 2018 by hand: Martin Luther King Jr. Day 15 January, Memorial Day 28 May, Thanksgiving 22
    // November.
    const dates = federalCalendar(2018).holidays.map((h) => h.date);
    expect(dates).toContain('2018-01-15');
    expect(dates).toContain('2018-05-28');
    expect(dates).toContain('2018-11-22');
    expect(dates.some((d) => d.endsWith('-06-19'))).toBe(false);
    expect(federalCalendar(2022).holidays).toEqual(federalHolidays(2022));
  });

  it('ids carry the family prefix', () => {
    expect(alPartyPart.family).toBe('party');
    expect(alPartyPart.schedules).toEqual([AL_PARTY_COMMITTEE]);
    expect(alPartyPart.trackSets).toEqual([AL_PARTY_COMMITTEE]);
    // The pipeline's family test checks that data/templates/al/party.yaml names each id.
    for (const id of [...alPartyPart.schedules, ...alPartyPart.trackSets]) {
      expect(id.startsWith('al_party_')).toBe(true);
    }
    for (const id of alPartyPart.schedules) {
      expect(AL_PARTY_FIXTURES.some((f) => f.contests.some((c) => c.office.schedule === id))).toBe(
        true,
      );
    }
    for (const id of alPartyPart.trackSets) {
      expect(AL_PARTY_FIXTURES.some((f) => f.cases.some((c) => c.office.trackSet === id))).toBe(
        true,
      );
    }
    const keys = AL_PARTY_FIXTURES.flatMap((f) => [...f.contests, ...f.cases]).map(
      (item) => item.office.templateKey,
    );
    expect([...new Set(keys)].sort()).toEqual([COUNTY_COMMITTEE_KEY, STATE_COMMITTEE_KEY]);
  });

  it('one track of each kind', () => {
    for (const fixture of AL_PARTY_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('AL', contest.office, contest.id);
        for (const out of rules.contests({ office, year: contest.year })) {
          const kinds = rules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(['party_primary']);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(alPartyPart.runPlanOfficeTypes).toEqual([AL_PARTY_RUN_PLAN_OFFICE_TYPE]);
    const plan = rules.runPlan(AL_PARTY_RUN_PLAN_OFFICE_TYPE, 'party_primary', '2026-01-15');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      expect(() => {
        assertRunPlanTemplate(plan, 'AL');
      }).not.toThrow();
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
        ['check_eligibility', 'always', null],
        ['choose_ballot_line', 'partisan', null],
        ['collect_signatures', 'signatures', 'petition_due'],
        ['prepare_declaration', 'always', 'closes_on'],
        ['pay_filing_fee', 'fee', 'closes_on'],
        ['file_paperwork', 'always', 'closes_on'],
        ['confirm_on_ballot', 'always', null],
      ]);
      const file = plan.steps.find((s) => s.id === 'file_paperwork');
      expect(file?.note?.quote).toContain('no later than this day by 5 PM; 116 days before');
    }
    // No independent or write-in filer, no other office type, nothing before the served years.
    for (const track of ['independent', 'write_in', null] as (TrackKind | null)[]) {
      expect(rules.runPlan(AL_PARTY_RUN_PLAN_OFFICE_TYPE, track, '2026-01-15')).toBeNull();
    }
    expect(rules.runPlan('party-precinct-committee', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan(AL_PARTY_RUN_PLAN_OFFICE_TYPE, 'party_primary', '2017-12-31')).toBeNull();
  });

  it('the committees are elected at the gubernatorial primary every fourth year', () => {
    // Worked by hand: 5 June 2018 (the 2018 calendar); the fourth Tuesday in May 2022, 24 May; from
    // Act 2025-283 the Tuesday before Memorial Day (the last Monday in May): 25 May 2026 gives
    // 19 May, 27 May 2030 gives 21 May, 29 May 2034 gives 23 May.
    const expected: Record<number, string> = {
      2018: '2018-06-05',
      2022: '2022-05-24',
      2026: '2026-05-19',
      2030: '2030-05-21',
      2034: '2034-05-23',
    };
    for (let year = 2018; year <= 2035; year += 1) {
      const contests = rules.contests({ office: countyMember, year });
      const date = expected[year];
      expect(isCommitteeYear(year)).toBe(date !== undefined);
      if (date === undefined) {
        expect(contests, String(year)).toEqual([]);
        continue;
      }
      expect(
        contests.map(({ date: d, kind, party, electsOutright }) => [
          d,
          kind,
          party,
          electsOutright,
        ]),
      ).toEqual([
        [date, 'primary', 'democratic', true],
        [date, 'primary', 'republican', true],
      ]);
    }
    // The presidential primary of 2024 elects no committee (the 2024 fixture).
    expect(rules.contests({ office: stateMember, year: 2024 })).toEqual([]);
  });

  it('qualifying is with the party, by 5 PM on the 116th day, with no fee given', () => {
    const contest: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'democratic' };
    for (const office of [stateMember, countyMember]) {
      const tracks = rules.filingTracks({ office, contest });
      expect(tracks).toHaveLength(1);
      const [track] = tracks;
      expect(track?.track).toBe('party_primary');
      expect(track?.closesOn.value).toBe('2026-01-23');
      expect(weekdayOf(track?.closesOn.value ?? '')).toBe(FRIDAY);
      expect(track?.closesOn.citation.citation).toBe('Ala. Code § 17-13-5(a)');
      expect(track?.whereToFile?.value).toContain('chairman');
      expect(track?.whereToFile?.citation.citation).toBe('Ala. Code § 17-13-45');
      // The party sets the qualifying fee (§ 17-13-47) and opens its own period.
      expect([track?.fee, track?.opensOn?.value ?? null, track?.signatures?.value]).toEqual([
        null,
        null,
        { kind: 'none' },
      ]);
      expect(track?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
      expect(track?.withdrawalDeadline?.value).toBe('2026-03-09');
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of AL_PARTY_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('AL', fixtureCase.office, fixtureCase.id);
        for (const track of rules.filingTracks({ office, contest: fixtureCase.contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote).toMatch(/by 5 PM/);
          }
        }
      }
    }
  });

  it('only a party primary has a track, and no primary has a certification day', () => {
    expect(
      rules.filingTracks({
        office: countyMember,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.certificationDate({
        office: countyMember,
        contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('an unserved year or an unknown id throws', () => {
    expect(() => rules.contests({ office: countyMember, year: 2017 })).toThrow(RangeError);
    expect(() =>
      alPartyPart.contests(
        { office: { ...countyMember, schedule: 'al_primary' }, year: 2026 },
        federalCalendar,
      ),
    ).toThrow(RangeError);
    const contest: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'democratic' };
    expect(() =>
      alPartyPart.filingTracks(
        { office: { ...countyMember, trackSet: 'al_party_primary' }, contest },
        federalCalendar,
      ),
    ).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({ office: { ...countyMember, templateKey: 'chair' }, contest }),
    ).toThrow(RangeError);
  });
});
