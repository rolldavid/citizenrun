import { describe, expect, it } from 'vitest';
import { WV_PARTY_FIXTURES } from '../../__fixtures__/wv/party/index.ts';
import {
  KANAWHA_COUNTY_MEMBER,
  KANAWHA_STATE_MEMBER,
} from '../../__fixtures__/wv/party/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  COUNTY_COMMITTEE_KEY,
  DISTRICT_COMMITTEE_KEYS,
  STATE_COMMITTEE_KEY,
  WV_PARTY_COMMITTEE,
  WV_PARTY_RUN_PLAN_OFFICE_TYPE,
  isCommitteeYear,
  wvPartyPart,
} from './party.ts';

const OFFICIAL_HOSTS = ['sos.wv.gov', 'code.wvlegislature.gov', 'wvlegislature.gov'];

/** `federalHolidays` serves 2021 on (Juneteenth's first year). */
const FIRST_FEDERAL_LIST_YEAR = 2021;
/** The Gregorian calendar repeats its dates and weekdays every 28 years from 1901 to 2099. */
const CALENDAR_CYCLE = 28;

/**
 * The federal holidays (a family other than statewide gives no state list, D-951), reaching back to
 * the 2014 fixture's years: a year before 2021 takes the list of the year 28 later, which falls on
 * the same weekdays, moved back 28 years, without Juneteenth, which 2021 first made a holiday.
 */
const federalCalendar: StateHolidays = (year) => {
  if (year >= FIRST_FEDERAL_LIST_YEAR) {
    return { state: 'WV', year, holidays: federalHolidays(year) };
  }
  const shift = (d: string) => `${String(Number(d.slice(0, 4)) - CALENDAR_CYCLE)}${d.slice(4)}`;
  const holidays = federalHolidays(year + CALENDAR_CYCLE)
    .filter((h) => !h.name.startsWith('Juneteenth'))
    .map((h) => ({ ...h, date: shift(h.date) }));
  return { state: 'WV', year, holidays };
};

/** The part composed alone with the federal holidays. */
const rules = partRulesForTest('WV', wvPartyPart, federalCalendar);

const committeeDeclaration: RuleDeclaration = {
  id: 'wv.wv_party_committee.party_primary',
  trackSet: WV_PARTY_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['opensOn'],
    reason:
      'The certificate of announcement opens on the second Monday in January (8 to 14 January), on which no federal or West Virginia holiday falls (New Year’s Day is 1 January, Martin Luther King’s Birthday the third Monday); it closes on the last Saturday in January, a Saturday the Code itself names and on which it keeps the filing offices open, so that date is never moved',
  },
};

runStateRulesSuite({
  state: 'WV',
  rules,
  fixtures: WV_PARTY_FIXTURES,
  declaredRules: [committeeDeclaration],
  officialHosts: OFFICIAL_HOSTS,
  // The committees are chosen in each party's primary only: no independent filer exists.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
});

const stateMember: OfficeRef = fixtureOffice('WV', KANAWHA_STATE_MEMBER, 'wv party test');
const countyMember: OfficeRef = fixtureOffice('WV', KANAWHA_COUNTY_MEMBER, 'wv party test');

function onlyTrack(office: OfficeRef, contest: ContestRef, track: TrackKind) {
  const matching = rules.filingTracks({ office, contest }).filter((t) => t.track === track);
  expect(matching).toHaveLength(1);
  return matching[0];
}

describe('West Virginia party part', () => {
  it('the test calendar is the federal list moved back 28 years', () => {
    // 2014 by hand: Martin Luther King Jr. Day 20 January, Memorial Day 26 May, Thanksgiving 27
    // November; New Year's Day 2017 fell on a Sunday and was observed on Monday 2 January.
    const dates = federalCalendar(2014).holidays.map((h) => h.date);
    expect(dates).toContain('2014-01-20');
    expect(dates).toContain('2014-05-26');
    expect(dates).toContain('2014-11-27');
    expect(dates.some((d) => d.endsWith('-06-19'))).toBe(false);
    expect(federalCalendar(2017).holidays.map((h) => h.date)).toContain('2017-01-02');
    expect(federalCalendar(2022).holidays).toEqual(federalHolidays(2022));
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/wv/party.yaml names each id.
    expect(wvPartyPart.family).toBe('party');
    expect(wvPartyPart.schedules).toEqual([WV_PARTY_COMMITTEE]);
    expect(wvPartyPart.trackSets).toEqual([WV_PARTY_COMMITTEE]);
    for (const id of [...wvPartyPart.schedules, ...wvPartyPart.trackSets]) {
      expect(id.startsWith('wv_party_')).toBe(true);
    }
    for (const id of wvPartyPart.schedules) {
      expect(WV_PARTY_FIXTURES.some((f) => f.contests.some((c) => c.office.schedule === id))).toBe(
        true,
      );
    }
    for (const id of wvPartyPart.trackSets) {
      expect(WV_PARTY_FIXTURES.some((f) => f.cases.some((c) => c.office.trackSet === id))).toBe(
        true,
      );
    }
    const keys = WV_PARTY_FIXTURES.flatMap((f) => [...f.contests, ...f.cases]).map(
      (item) => item.office.templateKey,
    );
    expect([...new Set(keys)].sort()).toEqual([COUNTY_COMMITTEE_KEY, STATE_COMMITTEE_KEY]);
  });

  it('one track of each kind', () => {
    for (const fixture of WV_PARTY_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('WV', contest.office, contest.id);
        for (const out of rules.contests({ office, year: contest.year })) {
          const kinds = rules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // Write-in certificates for the committees from the 2026 cycle (the 2026 guide).
          expect(kinds).toEqual(
            out.date >= '2025-01-01' ? ['party_primary', 'write_in'] : ['party_primary'],
          );
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(wvPartyPart.runPlanOfficeTypes).toEqual([WV_PARTY_RUN_PLAN_OFFICE_TYPE]);
    const tracks: (TrackKind | null)[] = ['party_primary', 'write_in', null];
    for (const track of tracks) {
      const plan = rules.runPlan(WV_PARTY_RUN_PLAN_OFFICE_TYPE, track, '2026-01-15');
      expect(plan).not.toBeNull();
      if (plan !== null) {
        expect(() => {
          assertRunPlanTemplate(plan, 'WV');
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
        expect(file?.note?.quote).toContain('County Clerk’s office: 9:00 a.m. until 12:00 p.m.');
      }
    }
    // No independent filer, no other office type, nothing before the plan's law.
    expect(rules.runPlan(WV_PARTY_RUN_PLAN_OFFICE_TYPE, 'independent', '2026-01-15')).toBeNull();
    expect(rules.runPlan('party-precinct-committee', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan(WV_PARTY_RUN_PLAN_OFFICE_TYPE, 'party_primary', '2024-12-31')).toBeNull();
  });

  it('the committees are elected at the primary every fourth year from 2010', () => {
    // The second Tuesday in May, worked by hand: 1 May 2030 is a Wednesday, so 14 May; 1 May 2034
    // is a Monday, so 9 May.
    const expected: Record<number, string> = {
      2014: '2014-05-13',
      2018: '2018-05-08',
      2022: '2022-05-10',
      2026: '2026-05-12',
      2030: '2030-05-14',
      2034: '2034-05-09',
    };
    for (let year = 2014; year <= 2035; year += 1) {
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
  });

  it('fees and filing officers follow the committee', () => {
    const contest: ContestRef = { date: '2026-05-12', kind: 'primary', party: 'democratic' };
    const state = onlyTrack(stateMember, contest, 'party_primary');
    const county = onlyTrack(countyMember, contest, 'party_primary');
    // § 3-5-8(a)(6): $20 for the state committee, $10 for a county committee.
    expect(state?.fee?.value).toEqual({ kind: 'fixed', cents: 2000 });
    expect(county?.fee?.value).toEqual({ kind: 'fixed', cents: 1000 });
    expect(state?.fee?.citation.citation).toBe('W. Va. Code § 3-5-8(a)(6)');
    expect(state?.whereToFile?.value).toContain('the Secretary of State');
    expect(county?.whereToFile?.value).toBe('the clerk of the county commission');
    // The last day's hours: the Secretary of State until 11:59 p.m., the county clerk until noon.
    expect([state?.closesTime?.value, county?.closesTime?.value]).toEqual(['23:59', '12:00']);
    // A district committee member pays $5 and files with the county clerk.
    for (const key of DISTRICT_COMMITTEE_KEYS) {
      const district = onlyTrack({ ...countyMember, templateKey: key }, contest, 'party_primary');
      expect(district?.fee?.value).toEqual({ kind: 'fixed', cents: 500 });
      expect(district?.whereToFile?.value).toBe('the clerk of the county commission');
    }
    // Before 2016 SB 379 (in force 4 March 2016) no fee is given; before 2022 no withdrawal day.
    const early = onlyTrack(countyMember, { ...contest, date: '2014-05-13' }, 'party_primary');
    expect([early?.fee, early?.withdrawalDeadline]).toEqual([null, null]);
    expect(early?.closesTime?.value).toBe('23:59');
    expect(() =>
      rules.filingTracks({ office: { ...countyMember, templateKey: 'chair' }, contest }),
    ).toThrow(RangeError);
  });

  it('a write-in certificate is due on the 49th day before the 2026 primary', () => {
    // The 2026 calendar: "March 24, 2026 Write-In Candidate Filing Deadline for Primary Election:
    // • Judicial races • Board of Education Member • Executive committee"; § 3-6-4a(c)(1): "the
    // close of business on the forty-ninth day before the election", so no hour.
    const contest: ContestRef = { date: '2026-05-12', kind: 'primary', party: 'republican' };
    const primary = onlyTrack(stateMember, contest, 'party_primary');
    expect(primary?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'fixed', count: 80 }],
    ]);
    expect(primary?.alternatives[0]?.signatures.citation.citation).toBe('W. Va. Code § 3-5-8a');
    const writeIn = onlyTrack(stateMember, contest, 'write_in');
    expect(writeIn?.closesOn.value).toBe('2026-03-24');
    expect(writeIn?.closesTime).toBeNull();
    expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn?.closesOn.citation.citation).toBe('W. Va. Code § 3-6-4a(c)(1)');
    // The 2022 guide allowed primary write-ins only for the board of education and conservation
    // supervisors: no write-in track before the 2026 cycle.
    expect(
      rules
        .filingTracks({ office: stateMember, contest: { ...contest, date: '2022-05-10' } })
        .map((t) => t.track),
    ).toEqual(['party_primary']);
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
        contest: { date: '2026-05-12', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('an unserved year or an unknown id throws', () => {
    expect(() => rules.contests({ office: countyMember, year: 2013 })).toThrow(RangeError);
    expect(() =>
      wvPartyPart.contests(
        { office: { ...countyMember, schedule: 'wv_primary' }, year: 2026 },
        federalCalendar,
      ),
    ).toThrow(RangeError);
    expect(() =>
      wvPartyPart.filingTracks(
        {
          office: { ...countyMember, trackSet: 'wv_partisan' },
          contest: { date: '2026-05-12', kind: 'primary', party: 'democratic' },
        },
        federalCalendar,
      ),
    ).toThrow(RangeError);
  });
});
