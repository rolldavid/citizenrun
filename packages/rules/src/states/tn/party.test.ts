import { describe, expect, it } from 'vitest';
import { TN_PARTY_FIXTURES } from '../../__fixtures__/tn/party/index.ts';
import { SHELBY_COMMITTEEMAN } from '../../__fixtures__/tn/party/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  STATE_EXECUTIVE_COMMITTEE_KEYS,
  TN_PARTY_COUNTY_CHAIR,
  TN_PARTY_NO_FILING,
  TN_PARTY_PRIMARY,
  TN_PARTY_RUN_PLAN_OFFICE_TYPE,
  TN_PARTY_STATE_EXECUTIVE_COMMITTEE,
  tnPartyPart,
} from './party.ts';

const OFFICIAL_HOSTS = [
  'electionsshelbytn.gov',
  'hawkinscountytn.gov',
  'elect.hamiltontn.gov',
  'montgomerytn.gov',
  'capitol.tn.gov',
];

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
    return { state: 'TN', year, holidays: federalHolidays(year) };
  }
  const shift = (d: string) => `${String(Number(d.slice(0, 4)) - CALENDAR_CYCLE)}${d.slice(4)}`;
  const holidays = federalHolidays(year + CALENDAR_CYCLE)
    .filter((h) => !h.name.startsWith('Juneteenth'))
    .map((h) => ({ ...h, date: shift(h.date) }));
  return { state: 'TN', year, holidays };
};

/** The part composed alone with the federal holidays. */
const rules = partRulesForTest('TN', tnPartyPart, federalCalendar);

const committeeDeclaration: RuleDeclaration = {
  id: 'tn.tn_party_primary.party_primary',
  trackSet: TN_PARTY_PRIMARY,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'The qualifying deadline is the first Thursday in April (1 to 7 April) for contests before 6 November 2024 and the second Tuesday in March (8 to 14 March) after 2024 Pub. Ch. 822; no Tennessee or federal holiday falls on a Thursday from 1 to 7 April or on a Tuesday from 8 to 14 March',
  },
};

runStateRulesSuite({
  state: 'TN',
  rules,
  fixtures: TN_PARTY_FIXTURES,
  declaredRules: [committeeDeclaration],
  officialHosts: OFFICIAL_HOSTS,
  // The committee is chosen in each party's primary only: no independent filer exists.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
});

const committeeman: OfficeRef = fixtureOffice('TN', SHELBY_COMMITTEEMAN, 'tn party test');

describe('Tennessee party part', () => {
  it('the test calendar is the federal list moved back 28 years', () => {
    // 2018 by hand: Martin Luther King Jr. Day 15 January, Memorial Day 28 May, Thanksgiving 22
    // November; New Year's Day 2017 fell on a Sunday and was observed on Monday 2 January.
    const dates = federalCalendar(2018).holidays.map((h) => h.date);
    expect(dates).toContain('2018-01-15');
    expect(dates).toContain('2018-05-28');
    expect(dates).toContain('2018-11-22');
    expect(dates.some((d) => d.endsWith('-06-19'))).toBe(false);
    expect(federalCalendar(2017).holidays.map((h) => h.date)).toContain('2017-01-02');
    expect(federalCalendar(2022).holidays).toEqual(federalHolidays(2022));
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/tn/party.yaml names each id.
    expect(tnPartyPart.family).toBe('party');
    expect(tnPartyPart.schedules).toEqual([
      TN_PARTY_STATE_EXECUTIVE_COMMITTEE,
      TN_PARTY_COUNTY_CHAIR,
    ]);
    expect(tnPartyPart.trackSets).toEqual([TN_PARTY_PRIMARY, TN_PARTY_NO_FILING]);
    for (const id of [...tnPartyPart.schedules, ...tnPartyPart.trackSets]) {
      expect(id.startsWith('tn_party_')).toBe(true);
    }
    expect(
      TN_PARTY_FIXTURES.some((f) =>
        f.contests.some((c) => c.office.schedule === TN_PARTY_STATE_EXECUTIVE_COMMITTEE),
      ),
    ).toBe(true);
    expect(
      TN_PARTY_FIXTURES.some((f) => f.cases.some((c) => c.office.trackSet === TN_PARTY_PRIMARY)),
    ).toBe(true);
    const countyChair = {
      ...fixtureOffice('TN', SHELBY_COMMITTEEMAN, 'county-chair'),
      templateKey: 'county-chair',
      schedule: TN_PARTY_COUNTY_CHAIR,
      trackSet: TN_PARTY_NO_FILING,
    };
    expect(tnPartyPart.contests({ office: countyChair, year: 2026 }, federalCalendar)).toEqual([]);
    expect(
      tnPartyPart.filingTracks(
        {
          office: countyChair,
          contest: { date: '2026-08-06', kind: 'primary', party: 'democratic' },
        },
        federalCalendar,
      ),
    ).toEqual([]);
    expect(
      TN_PARTY_FIXTURES.flatMap((f) => [...f.contests, ...f.cases]).every((item) =>
        (STATE_EXECUTIVE_COMMITTEE_KEYS as readonly string[]).includes(item.office.templateKey),
      ),
    ).toBe(true);
  });

  it('one track of each kind', () => {
    for (const fixture of TN_PARTY_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('TN', contest.office, contest.id);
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
    expect(tnPartyPart.runPlanOfficeTypes).toEqual([TN_PARTY_RUN_PLAN_OFFICE_TYPE]);
    const tracks: (TrackKind | null)[] = ['party_primary', null];
    for (const track of tracks) {
      const plan = rules.runPlan(TN_PARTY_RUN_PLAN_OFFICE_TYPE, track, '2026-01-15');
      expect(plan).not.toBeNull();
      if (plan !== null) {
        expect(() => {
          assertRunPlanTemplate(plan, 'TN');
        }).not.toThrow();
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'closes_on'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        // The petition goes in with the qualifying papers: the anchor's note quotes the guide.
        const collect = plan.steps.find((s) => s.id === 'collect_signatures');
        expect(collect?.note?.quote).toContain('before 12:00 Noon on the date of the Qualifying');
      }
    }
    // No independent and no write-in filer has a plan of this part, and no other office type.
    expect(rules.runPlan(TN_PARTY_RUN_PLAN_OFFICE_TYPE, 'independent', '2026-01-15')).toBeNull();
    expect(rules.runPlan('party-precinct-committee', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan(TN_PARTY_RUN_PLAN_OFFICE_TYPE, 'party_primary', '2017-12-31')).toBeNull();
  });

  it("the committee is elected at the August primary of the Governor's years", () => {
    // The first Thursday in August, worked by hand: 1 August 2030 is a Thursday; 1 August 2034 is
    // a Tuesday, so the 3rd.
    const expected: Record<number, string> = {
      2018: '2018-08-02',
      2022: '2022-08-04',
      2026: '2026-08-06',
      2030: '2030-08-01',
      2034: '2034-08-03',
    };
    for (let year = 2018; year <= 2035; year += 1) {
      const contests = rules.contests({ office: committeeman, year });
      const date = expected[year];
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

  it('the qualifying deadline moved with 2024 Pub. Ch. 822', () => {
    const track = (contest: ContestRef) => {
      const [only, ...rest] = rules.filingTracks({ office: committeeman, contest });
      expect(rest).toEqual([]);
      return only;
    };
    // Before 6 November 2024: the first Thursday in April. After: the second Tuesday in March;
    // 2030 by hand: 1 March 2030 is a Friday, so the second Tuesday is 12 March.
    const before = track({ date: '2022-08-04', kind: 'primary', party: 'republican' });
    expect([before?.closesOn.value, before?.closesTime?.value]).toEqual(['2022-04-07', '12:00']);
    expect(before?.closesOn.citation.validTo).toBe('2024-11-05');
    const after = track({ date: '2030-08-01', kind: 'primary', party: 'democratic' });
    expect([after?.closesOn.value, after?.withdrawalDeadline?.value]).toEqual([
      '2030-03-12',
      '2030-03-19',
    ]);
    expect(after?.closesOn.citation.validFrom).toBe('2024-11-06');
    expect(after?.closesOn.citation.sourceUrl).toBe(
      'https://www.capitol.tn.gov/Bills/113/Amend/SA0906.pdf',
    );
    // Twenty-five signers, no fee, the county election commission of residence.
    expect(after?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(after?.fee?.value).toEqual({ kind: 'none' });
    expect(after?.whereToFile?.value).toContain('county election commission');
    expect(after?.petitionOpens?.value).toBe('2030-01-11');
    expect(after?.petitionOpens?.citation.citation).toBe('Tenn. Code Ann. 2-5-102(b)(5)');
    expect(after?.petitionDue?.value).toBe('2030-03-12');
    expect(after?.petitionDue?.citation.citation).toBe('Tenn. Code Ann. 2-5-101(a)(1)');
  });

  it('only a party primary has a track, and no primary has a certification day', () => {
    expect(
      rules.filingTracks({
        office: committeeman,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.certificationDate({
        office: committeeman,
        contest: { date: '2026-08-06', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('an unserved year or an unknown id throws', () => {
    expect(() => rules.contests({ office: committeeman, year: 2017 })).toThrow(RangeError);
    expect(() =>
      tnPartyPart.contests(
        { office: { ...committeeman, schedule: 'tn_august' }, year: 2026 },
        federalCalendar,
      ),
    ).toThrow(RangeError);
    expect(() =>
      tnPartyPart.filingTracks(
        {
          office: { ...committeeman, trackSet: 'tn_partisan' },
          contest: { date: '2026-08-06', kind: 'primary', party: 'democratic' },
        },
        federalCalendar,
      ),
    ).toThrow(RangeError);
  });
});
