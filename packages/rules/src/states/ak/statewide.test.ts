// Alaska's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the Division of Elections' publications the fixtures quote and the sections
// the part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AK_STATEWIDE_FIXTURES } from '../../__fixtures__/ak/statewide/index.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SENATOR_GROUP_A,
  SENATOR_GROUP_B,
  US_REPRESENTATIVE,
  US_SENATOR,
} from '../../__fixtures__/ak/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { akHolidays } from './holidays.ts';
import {
  AK_FEDERAL,
  AK_GUBERNATORIAL,
  AK_JUNE_FIRST,
  AK_JUNE_FIRST_EXTENDED,
  AK_LEGISLATURE,
  AK_TOP_FOUR,
  AK_WRITE_IN,
  akPrimary,
  akStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('AK', akStatewidePart, akHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ak.ak_top_four.nonpartisan',
    trackSet: AK_TOP_FOUR,
    track: 'nonpartisan',
    // AS 15.25.040(b) extends the June 1 deadline 24 hours only when June 1 "is a Sunday or
    // holiday"; a Saturday stays (the Division's notice of 30 May 2024 kept Saturday, 1 June 2024).
    // No holiday of AS 44.12.010 falls on June 1 (Memorial Day is the last Monday of May, Juneteenth
    // June 19), so only a Sunday moves it. The published calendars searched: 2022 (Wednesday),
    // 2024 (Saturday, unmoved), 2026 (Monday). After 2028 June 1 is a Saturday in 2030, a Tuesday
    // in 2032, a Thursday in 2034 and a Sunday in 2036, extended to Monday, 2 June 2036.
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2036, field: 'closesOn', unrolled: '2036-06-01', expected: '2036-06-02' },
      reason:
        'The declaration is due at 5:00 p.m. on June 1 (AS 15.25.040(a)), extended 24 hours when June 1 is a Sunday or holiday (AS 15.25.040(b)). No AS 44.12.010 holiday falls on June 1; the 2022, 2024 and 2026 publications show Wednesday, Saturday (unmoved) and Monday. The first even year after 2028 whose June 1 is a Sunday is 2036, moved to Monday, 2 June.',
    },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'AK',
    rules,
    fixtures: AK_STATEWIDE_FIXTURES,
    declaredRules,
    // The Division of Elections' host and the Legislature's.
    officialHosts: ['www.elections.alaska.gov', 'www.akleg.gov'],
    // The top-four primary nominates for no party (AS 15.25.010): exempt from the party-primary
    // case, as a top-two state is, and a candidate with no party files the same declaration.
    partisanOfficeTypes: [],
    partyPrimaryExempt: true,
  });
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'AK',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: AK_GUBERNATORIAL,
    trackSet: AK_TOP_FOUR,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const dates = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind} ${String(c.party)} ${String(c.electsOutright)}`);

/** An even year's contests: the top-four primary with no party, then the general; neither elects outright. */
const year = (primary: string, general: string) => [
  `${primary} primary null false`,
  `${general} general null false`,
];

const HOUSE = office(REPRESENTATIVE);
const primaryOf = (date: string): ContestRef => ({ date, kind: 'primary', party: null });
const generalOf = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function tracks(o: OfficeRef, c: ContestRef) {
  return rules.filingTracks({ office: o, contest: c });
}

describe('AK statewide part', () => {
  it('the primary has no party', async () => {
    await eachZone(() => {
      // The 2026 packets: "Tues., 08/18/26 PRIMARY ELECTION DAY" and "Tues., 11/03/26 GENERAL
      // ELECTION DAY"; 2024 (H03): 20 August and 5 November; 2022: 16 August and 8 November.
      expect(dates(HOUSE, 2026)).toEqual(year('2026-08-18', '2026-11-03'));
      expect(dates(HOUSE, 2024)).toEqual(year('2024-08-20', '2024-11-05'));
      expect(dates(office(GOVERNOR), 2022)).toEqual(year('2022-08-16', '2022-11-08'));
      expect(akPrimary(2026).citation.citation).toBe('AS 15.25.020');
    });
  });

  it('one declaration for the primary', async () => {
    await eachZone(() => {
      // The 2026 packet: "File completed forms no later than 5:00 p.m. on the filing deadline,
      // Monday, JUNE 1, 2026." and "Sat., 06/27/26 Last day for candidates to withdraw".
      const all = tracks(HOUSE, primaryOf('2026-08-18'));
      expect(all.map((t) => t.track)).toEqual(['nonpartisan']);
      const [declaration] = all;
      expect([
        declaration?.closesOn.value,
        declaration?.closesTime?.value,
        declaration?.opensOn?.value ?? null,
        declaration?.withdrawalDeadline?.value,
        declaration?.fee?.value,
        declaration?.signatures?.value,
        declaration?.alternatives,
      ]).toEqual([
        '2026-06-01',
        '17:00',
        null,
        '2026-06-27',
        { kind: 'fixed', cents: 3_000 },
        { kind: 'none' },
        [],
      ]);
      expect(declaration?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
      expect(declaration?.closesOn.citation).toEqual(AK_JUNE_FIRST);
      expect(declaration?.whereToFile?.value).toBe(
        'Director of Elections or an election supervisor',
      );
    });
  });

  it('a candidate with no party files the same declaration', () => {
    // The independent filer under the top-four primary: the same nonpartisan track.
    const fixtureCase = AK_STATEWIDE_FIXTURES.flatMap((f) => f.cases).find(
      (c) => c.id === 'ak-2026-house-no-party-declaration',
    );
    expect(fixtureCase).toBeDefined();
    if (fixtureCase !== undefined) {
      const got = rules.filingTracks({
        office: office(fixtureCase.office),
        contest: fixtureCase.contest,
      });
      expect(got).toEqual(tracks(HOUSE, primaryOf('2026-08-18')));
      expect(got.map((t) => t.track)).toEqual(['nonpartisan']);
    }
    // No party track and no independent petition for any office of the family.
    for (const o of [
      GOVERNOR,
      LIEUTENANT_GOVERNOR,
      US_REPRESENTATIVE,
      US_SENATOR,
      SENATOR_GROUP_A,
    ]) {
      for (const c of [primaryOf('2026-08-18'), generalOf('2026-11-03')]) {
        const kinds = tracks(office(o), c).map((t) => t.track);
        expect(kinds).not.toContain('party_primary');
        expect(kinds).not.toContain('independent');
      }
    }
  });

  it('write-in for the general', async () => {
    await eachZone(() => {
      // The 2026 packet: "Thur., 10/29/26 Filing deadline for write-in candidates"; the 2022
      // packet: "Thur., 11/03/22 Filing deadline for write-in candidates". Five days before the
      // general (AS 15.25.105(c)): 3 November 2026 less five is 29 October.
      const all = tracks(HOUSE, generalOf('2026-11-03'));
      expect(all.map((t) => [t.track, t.closesOn.value, t.closesTime, t.fee?.value])).toEqual([
        ['write_in', '2026-10-29', null, { kind: 'none' }],
      ]);
      expect(all[0]?.closesOn.citation).toEqual(AK_WRITE_IN);
      expect(tracks(office(GOVERNOR), generalOf('2022-11-08'))[0]?.closesOn.value).toBe(
        '2022-11-03',
      );
      // Worked by hand: 5 November 2024 less five days is Thursday, 31 October 2024.
      expect(tracks(office(US_REPRESENTATIVE), generalOf('2024-11-05'))[0]?.closesOn.value).toBe(
        '2024-10-31',
      );
    });
  });

  it('a Saturday June 1 stays and a Sunday June 1 moves to Monday', () => {
    // The notice of 30 May 2024 and H03: "5:00 p.m., Saturday, June 1, 2024".
    expect(tracks(HOUSE, primaryOf('2024-08-20'))[0]?.closesOn.value).toBe('2024-06-01');
    // Worked by hand: 1 June 2030 is a Saturday (stays); 1 June 2036 is a Sunday, so 2 June.
    expect(tracks(HOUSE, primaryOf('2030-08-20'))[0]?.closesOn.value).toBe('2030-06-01');
    const moved = tracks(HOUSE, primaryOf('2036-08-19'))[0]?.closesOn;
    expect([moved?.value, moved?.citation]).toEqual(['2036-06-02', AK_JUNE_FIRST_EXTENDED]);
  });

  it('withdrawal 52 days before the primary', () => {
    // AS 15.25.055; worked by hand: 20 August 2024 less 52 days is Saturday, 29 June 2024. The 2022
    // packet: "Sat., 06/25/22", 52 days before 16 August 2022.
    expect(tracks(HOUSE, primaryOf('2024-08-20'))[0]?.withdrawalDeadline?.value).toBe('2024-06-29');
    expect(tracks(HOUSE, primaryOf('2022-08-16'))[0]?.withdrawalDeadline?.value).toBe('2022-06-25');
  });

  it('each office pays its own fee', () => {
    // AS 15.25.050(a): $100 for governor, lieutenant governor and Congress, $30 for the Legislature.
    const fee = (o: Partial<OfficeRef>) =>
      tracks(office(o), primaryOf('2026-08-18'))[0]?.fee?.value;
    expect(fee(GOVERNOR)).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(fee(LIEUTENANT_GOVERNOR)).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(fee(US_SENATOR)).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(fee(US_REPRESENTATIVE)).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(fee(SENATOR_GROUP_B)).toEqual({ kind: 'fixed', cents: 3_000 });
    expect(fee(REPRESENTATIVE)).toEqual({ kind: 'fixed', cents: 3_000 });
  });

  it('senate seats follow their letter groups', () => {
    // H03: "10 State Senate Seats B, D, F, H, J, L, N, P, R, T (4 Year Term)" in 2024 (group A);
    // the other half, A to S, in 2026 (group B; Alaska Const. art. II, § 3).
    const a = office(SENATOR_GROUP_A);
    const b = office(SENATOR_GROUP_B);
    expect(dates(a, 2024)).toEqual(year('2024-08-20', '2024-11-05'));
    expect(dates(a, 2026)).toEqual([]);
    expect(dates(b, 2024)).toEqual([]);
    expect(dates(b, 2026)).toEqual(year('2026-08-18', '2026-11-03'));
    expect(dates(a, 2032)).toHaveLength(2);
    expect(dates(b, 2030)).toHaveLength(2);
    // The 2022 Senate election followed the redistricting, whose term assignments were not read.
    expect(() => rules.contests({ office: b, year: 2022 })).toThrow(RangeError);
    expect(() => rules.contests({ office: { ...b, staggerGroup: null }, year: 2026 })).toThrow(
      RangeError,
    );
  });

  it('the Governor every fourth year, the House and Congress every even year', () => {
    expect(dates(office(GOVERNOR), 2024)).toEqual([]);
    expect(dates(office(LIEUTENANT_GOVERNOR), 2030)).toHaveLength(2);
    expect(dates(office({ ...REPRESENTATIVE, schedule: AK_LEGISLATURE }), 2027)).toEqual([]);
    expect(dates(office({ ...US_SENATOR, schedule: AK_FEDERAL }), 2026)).toHaveLength(2);
    expect(dates(office({ ...US_REPRESENTATIVE }), 2025)).toEqual([]);
  });

  it('returns the verified 2026 general certification date and null for other elections', () => {
    // The state ballot counting review closes on no day the code fixes (AS 15.15.440, 15.15.450);
    // verified official 2026 general certification date is returned for 2026-11-03.
    const cert2026 = rules.certificationDate({ office: HOUSE, contest: generalOf('2026-11-03') });
    expect(cert2026?.value).toBe('2026-11-23');
    expect(cert2026?.citation.sourceUrl).toContain('ElectionSummaryReportRPT.pdf');
    expect(rules.certificationDate({ office: HOUSE, contest: primaryOf('2026-08-18') })).toBeNull();
    expect(rules.certificationDate({ office: HOUSE, contest: generalOf('2028-11-07') })).toBeNull();
  });

  it('one track of each kind', () => {
    for (const fixture of AK_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(c.office), contest: c.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, c.id).toBe(kinds.length);
      }
      for (const c of fixture.contests) {
        for (const contest of rules.contests({ office: office(c.office), year: c.year })) {
          const kinds = rules
            .filingTracks({ office: office(c.office), contest })
            .map((t) => t.track);
          expect(new Set(kinds).size, c.id).toBe(kinds.length);
        }
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of AK_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('5:00 p.m.');
          }
        }
      }
    }
    // The write-in section states no hour.
    expect(tracks(HOUSE, generalOf('2026-11-03'))[0]?.closesTime).toBeNull();
  });

  it('holidays carry citations', () => {
    const calendar = akHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).toMatch(/^AS 44\.12\.0(10\(a\)\(\d+\)|20)$/);
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/www\.akleg\.gov\//);
    }
    // Worked by hand from AS 44.12.010(a) and 44.12.020: Alaska Day, 18 October 2026, is a Sunday,
    // so Monday 19 October is a holiday too (the Division's calendar: "10/19/2026 Alaska Day
    // Observed"); Independence Day 2026 is a Saturday and is not moved.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-03-30',
      '2026-05-25',
      '2026-06-19',
      '2026-07-04',
      '2026-09-07',
      '2026-10-18',
      '2026-10-19',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    // Juneteenth Day is a legal holiday from 25 September 2024 (SB 22, 2024), so not in 2024.
    expect(akHolidays(2024).holidays.map((h) => h.date)).not.toContain('2024-06-19');
    expect(akHolidays(2025).holidays.map((h) => h.date)).toContain('2025-06-19');
    expect(() => akHolidays(2020)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(akStatewidePart.schedules).toEqual([AK_GUBERNATORIAL, AK_LEGISLATURE, AK_FEDERAL]);
    expect(akStatewidePart.trackSets).toEqual([AK_TOP_FOUR]);
    for (const id of [...akStatewidePart.schedules, ...akStatewidePart.trackSets]) {
      expect(id).toMatch(/^ak_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^ak_(county|muni|school|court|district|party|reaa)_/);
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of akStatewidePart.runPlanOfficeTypes) {
      for (const kind of ['nonpartisan', 'write_in'] as const) {
        const plan = rules.runPlan(type, kind, '2026-01-01');
        expect(plan, `${type} ${kind}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'AK');
          }).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'party_primary', '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, 'independent', '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, 'nonpartisan', '2021-12-31')).toBeNull();
    }
    // The borough and city filers' plans are their families'.
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-01-01')).toBeNull();
  });

  const STEPS = [
    ['check_eligibility', null],
    ['choose_ballot_line', null],
    ['collect_signatures', 'petition_due'],
    ['prepare_declaration', 'closes_on'],
    ['register_committee', null],
    ['pay_filing_fee', 'closes_on'],
    ['file_paperwork', 'closes_on'],
    ['confirm_on_ballot', null],
  ];

  it('run plan for a top-four filer', () => {
    const plan = rules.runPlan('state-house', 'nonpartisan', '2026-05-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(STEPS);
    expect(plan?.state).toBe('AK');
  });

  it('run plan for a write-in filer', () => {
    const plan = rules.runPlan('state-house', 'write_in', '2026-10-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(STEPS);
    expect(plan?.steps.every((s) => s.note === null)).toBe(true);
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml holds no AK row, and no 2028 calendar is published (D-380).
    expect(JSON.stringify(AK_STATEWIDE_FIXTURES)).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: office(GOVERNOR), year: 2020 })).toThrow(RangeError);
    expect(() => tracks(HOUSE, primaryOf('2102-08-16'))).toThrow(RangeError);
  });
});
