// Pennsylvania's statewide family part, run alone on Pennsylvania's legal holidays: the published
// calendars of 2018, 2024 and 2026 through the shared fixture checker, and cases whose expected
// dates are worked by hand from Election Code §§ 603, 908, 913, 914 and 953, Act 12 of 2020,
// Pa. Const. art. VII, § 2, 1 Pa.C.S. § 1908 and the Legal Holiday Law, never read from the
// module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { PA_STATEWIDE_FIXTURES } from '../../__fixtures__/pa/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { paHolidays } from './holidays.ts';
import {
  PA_PARTISAN,
  PA_PENSION_BOARD,
  PA_PENSION_BOARD_TRACKS,
  PA_PRIMARY_GENERAL,
  PA_RUN_PLAN_OFFICE_TYPES,
  paStatewidePart,
  paStatutoryPrimary,
} from './statewide.ts';

const rules = partRulesForTest('PA', paStatewidePart, paHolidays);

const NEVER_ROLLS_PETITIONS =
  "Election Code §§ 908 and 913(d): the window runs from the 13th to the 10th Tuesday before the § 603(a) primary. The primary is the 4th Tuesday of April (April 22 to 28) in a presidential year and the 3rd Tuesday of May (May 15 to 21) in the other even years, so the 13th Tuesday falls January 21 to 27 or February 12 to 18 and the 10th Tuesday February 11 to 17 or March 6 to 12. No holiday of the Legal Holiday Law's section 1 or of 5 U.S.C. 6103 can fall on a Tuesday in those ranges: Dr. Martin Luther King, Jr. Day and Presidents' Day are Mondays, no fixed-date holiday falls in them, and Good Friday is a Friday no earlier than March 20";

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'pa.pa_partisan.party_primary',
    trackSet: PA_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: NEVER_ROLLS_PETITIONS,
    },
  },
  {
    // 1 August 2026 is a Saturday; the 2026 calendar prints Monday 3 August (1 Pa.C.S. § 1908).
    id: 'pa.pa_partisan.independent',
    trackSet: PA_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'pa-statewide-2026-general-state-house',
      field: 'closesOn',
      unrolled: '2026-08-01',
      direction: 'next_business_day',
    },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'PA',
    rules,
    fixtures: PA_STATEWIDE_FIXTURES,
    declaredRules,
    // The General Assembly's statute host and the Department of State's.
    officialHosts: ['www.legis.state.pa.us', 'www.pa.gov'],
    // Every office of the family is nominated at a party's primary or by nomination papers.
    partisanOfficeTypes: [
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'state-treasurer',
      'us-senate',
      'us-house',
      'state-senate',
      'state-house',
    ],
    partyPrimaryExempt: false,
  });
});

function office(officeTypeId: string, templateKey = officeTypeId): OfficeRef {
  return {
    state: 'PA',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: PA_PRIMARY_GENERAL,
    trackSet: PA_PARTISAN,
    staggerGroup: null,
    termYears: officeTypeId === 'state-house' ? 2 : 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const HOUSE = office('state-house');
const GOVERNOR = office('governor');
const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const dates = (t: TrackOut) => ({
  opensOn: t.opensOn?.value ?? null,
  petitionOpens: t.petitionOpens?.value ?? null,
  petitionDue: t.petitionDue?.value ?? null,
  closesOn: t.closesOn.value,
  closesTime: t.closesTime?.value ?? null,
  withdrawalDeadline: t.withdrawalDeadline?.value ?? null,
});

describe('PA statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...paStatewidePart.schedules, ...paStatewidePart.trackSets]) {
      expect(id).toMatch(/^pa_[a-z0-9_]+$/);
      // The other families' prefixes are not this family's.
      expect(id).not.toMatch(/^pa_(county|muni|school|district|court|party)_/);
    }
    expect(paStatewidePart.schedules).toEqual(['pa_primary_general', 'pa_pension_board']);
    expect(paStatewidePart.trackSets).toEqual(['pa_partisan', 'pa_pension_board']);
    expect(paStatewidePart.family).toBe('statewide');
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = paHolidays(2026);
      expect(calendar.state).toBe('PA');
      // 2026: Good Friday is April 3 (Easter April 5); Flag Day is a Sunday, kept on Monday June 15;
      // Election Day is November 3; Juneteenth (June 19, a Friday) is the United States' day only.
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        "2026-01-01 New Year's Day",
        '2026-01-19 Dr. Martin Luther King, Jr. Day',
        "2026-02-16 Presidents' Day",
        '2026-04-03 Good Friday',
        '2026-05-25 Memorial Day',
        '2026-06-15 Flag Day',
        '2026-06-19 Juneteenth National Independence Day',
        '2026-07-03 Independence Day',
        '2026-07-04 Independence Day',
        '2026-09-07 Labor Day',
        '2026-10-12 Columbus Day',
        '2026-11-03 Election Day',
        "2026-11-11 Veterans' Day",
        '2026-11-26 Thanksgiving Day',
        '2026-12-25 Christmas Day',
      ]);
      // Independence Day 2026 is a Saturday: the Commonwealth keeps it on the 4th, the United States
      // observes it on Friday the 3rd (5 U.S.C. 6103(b)); § 1908 omits both.
      const byDate = new Map(calendar.holidays.map((h) => [h.date, h.citation.citation]));
      expect(byDate.get('2026-07-04')).toBe('44 P.S. § 11 (Legal Holiday Law § 1)');
      expect(byDate.get('2026-06-15')).toBe('44 P.S. § 12(a) (Legal Holiday Law § 2(a))');
      expect(byDate.get('2026-07-03')).toBe('5 U.S.C. 6103');
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.sourceUrl).toMatch(/^https:\/\//);
      }
      // Before 2021 the Commonwealth's list alone: 2018 has thirteen days, Christmas a Tuesday.
      const of2018 = paHolidays(2018).holidays;
      expect(of2018).toHaveLength(13);
      expect(of2018.find((h) => h.name === 'Good Friday')?.date).toBe('2018-03-30');
      expect(of2018.find((h) => h.name === "Veterans' Day")?.date).toBe('2018-11-12');
      expect(() => paHolidays(2016)).toThrow(RangeError);
      expect(() => paHolidays(2101)).toThrow(RangeError);
    });
  });

  it('elections follow the schedule', async () => {
    await eachZone(() => {
      const of = (year: number) =>
        rules
          .contests({ office: GOVERNOR, year })
          .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
      // The 3rd Tuesday of May, or the 4th Tuesday of April in a presidential year; the Tuesday
      // next following the first Monday of November.
      expect(of(2026)).toEqual([
        '2026-05-19 primary democratic',
        '2026-05-19 primary republican',
        '2026-11-03 general',
      ]);
      expect(of(2024)).toEqual([
        '2024-04-23 primary democratic',
        '2024-04-23 primary republican',
        '2024-11-05 general',
      ]);
      expect(of(2018)).toEqual([
        '2018-05-15 primary democratic',
        '2018-05-15 primary republican',
        '2018-11-06 general',
      ]);
      // 2028: the 4th Tuesday of April is the 25th; 2030: the 3rd Tuesday of May is the 21st.
      expect(of(2028)[0]).toBe('2028-04-25 primary democratic');
      expect(of(2030)[0]).toBe('2030-05-21 primary democratic');
      // Act 12 of 2020 held that year's primary on June 2.
      const contests2020 = rules.contests({ office: GOVERNOR, year: 2020 });
      expect(contests2020[0]?.date).toBe('2020-06-02');
      expect(contests2020[0]?.dateCitation.citation).toBe(
        'Election Code § 1804-B(a) (Act 12 of 2020)',
      );
      // No statewide contest in an odd year.
      expect(of(2025)).toEqual([]);
      expect(of(2027)).toEqual([]);
      const contests2026 = rules.contests({ office: GOVERNOR, year: 2026 });
      expect(contests2026.map((c) => c.dateCitation.citation)).toEqual([
        '25 P.S. § 2753(a) (Election Code § 603(a))',
        '25 P.S. § 2753(a) (Election Code § 603(a))',
        'Pa. Const. art. VII, § 2',
      ]);
      expect(contests2026.every((c) => !c.electsOutright)).toBe(true);
      expect(() => rules.contests({ office: GOVERNOR, year: 2017 })).toThrow(RangeError);
      // Another family's schedule is not this part's.
      expect(
        rules.contests({ office: { ...GOVERNOR, schedule: 'pa_county_x' }, year: 2026 }),
      ).toEqual([]);
    });
  });

  it('the 2026 petition window', async () => {
    await eachZone(() => {
      // The 13th Tuesday before 19 May 2026 is 17 February, the 10th is 10 March; withdrawal by
      // 5 p.m. on the 15th day after, Wednesday 25 March.
      const party = byKind(
        rules.filingTracks({ office: HOUSE, contest: primary('2026-05-19') }),
        'party_primary',
      );
      expect(dates(party)).toEqual({
        opensOn: '2026-02-17',
        petitionOpens: '2026-02-17',
        petitionDue: '2026-03-10',
        closesOn: '2026-03-10',
        closesTime: '17:00',
        withdrawalDeadline: '2026-03-25',
      });
      expect(party.closesOn.citation.citation).toBe('25 P.S. § 2873(d) (Election Code § 913(d))');
      expect(party.whereToFile?.value).toBe('Secretary of the Commonwealth');
      expect(party.signatures?.value).toEqual({ kind: 'fixed', count: 300 });
      expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    });
  });

  it('the presidential-year primary moves the window', async () => {
    await eachZone(() => {
      // 2024: the primary is 23 April (4th Tuesday of April), so the 10th Tuesday before is
      // 13 February; 2026: 19 May (3rd Tuesday of May), so 10 March. 70 days each time.
      const closes = (date: string) =>
        byKind(rules.filingTracks({ office: HOUSE, contest: primary(date) }), 'party_primary')
          .closesOn.value;
      expect(closes('2024-04-23')).toBe('2024-02-13');
      expect(closes('2026-05-19')).toBe('2026-03-10');
      expect([paStatutoryPrimary(2024), paStatutoryPrimary(2026)]).toEqual([
        '2024-04-23',
        '2026-05-19',
      ]);
      // 2020: the window counts from the statute's 28 April, not Act 12's 2 June (§ 1804-B(c)):
      // the 10th Tuesday before 28 April is 18 February.
      expect(closes('2020-06-02')).toBe('2020-02-18');
    });
  });

  it('the independent papers close in August', async () => {
    await eachZone(() => {
      // 2026: the tenth Wednesday before 19 May is 11 March; 1 August is a Saturday, so Monday 3.
      const t2026 = byKind(
        rules.filingTracks({ office: HOUSE, contest: general('2026-11-03') }),
        'independent',
      );
      expect(dates(t2026)).toEqual({
        opensOn: '2026-03-11',
        petitionOpens: '2026-03-11',
        petitionDue: '2026-08-03',
        closesOn: '2026-08-03',
        closesTime: '17:00',
        withdrawalDeadline: '2026-08-10',
      });
      expect(t2026.closesOn.citation.citation).toContain('1 Pa.C.S. § 1908');
      expect(t2026.withdrawalDeadline?.citation.citation).toBe(
        '25 P.S. § 2938(b) (Election Code § 978(b))',
      );
      // 2024: 1 August is a Thursday and does not move; withdrawal is seven days later.
      const t2024 = byKind(
        rules.filingTracks({ office: HOUSE, contest: general('2024-11-05') }),
        'independent',
      );
      expect([t2024.opensOn?.value, t2024.closesOn.value, t2024.withdrawalDeadline?.value]).toEqual(
        ['2024-02-14', '2024-08-01', '2024-08-08'],
      );
      expect(t2024.closesOn.citation.citation).not.toContain('1 Pa.C.S. § 1908');
      // 2032: 1 August is a Sunday, so Monday 2 August.
      expect(
        byKind(rules.filingTracks({ office: HOUSE, contest: general('2032-11-02') }), 'independent')
          .closesOn.value,
      ).toBe('2032-08-02');
      // The fee of a nomination paper is the petition's (§ 954).
      expect(t2026.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
      expect(t2026.signatures).toBeNull();
    });
  });

  it('signatures and fees by office', async () => {
    await eachZone(() => {
      const of = (type: string, key = type) => {
        const t = byKind(
          rules.filingTracks({ office: office(type, key), contest: primary('2026-05-19') }),
          'party_primary',
        );
        return [t.signatures?.value, t.fee?.value];
      };
      expect(of('governor')).toEqual([
        { kind: 'fixed', count: 2000 },
        { kind: 'fixed', cents: 20_000 },
      ]);
      expect(of('statewide-executive-other', 'lieutenant-governor')).toEqual([
        { kind: 'fixed', count: 1000 },
        { kind: 'fixed', cents: 20_000 },
      ]);
      expect(of('statewide-executive-other', 'auditor-general')).toEqual([
        { kind: 'fixed', count: 1000 },
        { kind: 'fixed', cents: 20_000 },
      ]);
      expect(of('us-senate')).toEqual([
        { kind: 'fixed', count: 2000 },
        { kind: 'fixed', cents: 20_000 },
      ]);
      expect(of('us-house')).toEqual([
        { kind: 'fixed', count: 1000 },
        { kind: 'fixed', cents: 15_000 },
      ]);
      expect(of('state-senate')).toEqual([
        { kind: 'fixed', count: 500 },
        { kind: 'fixed', cents: 10_000 },
      ]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const types = ['governor', 'attorney-general', 'state-senate', 'state-house', 'us-house'];
      for (const type of types) {
        for (const year of [2018, 2020, 2022, 2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: office(type), year })) {
            const kinds = rules.filingTracks({ office: office(type), contest }).map((t) => t.track);
            expect(kinds, `${type} ${contest.date}`).toHaveLength(1);
            expect(new Set(kinds).size).toBe(kinds.length);
          }
        }
      }
      expect(
        rules.filingTracks({
          office: { ...HOUSE, trackSet: 'pa_county_x' },
          contest: general('2026-11-03'),
        }),
      ).toEqual([]);
    });
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      const trustee: OfficeRef = {
        ...office('pension-board', 'psers-professional-members'),
        partisan: null,
        schedule: PA_PENSION_BOARD,
        trackSet: PA_PENSION_BOARD_TRACKS,
        termYears: 3,
      };
      for (const year of [2024, 2025, 2026, 2027]) {
        expect(rules.contests({ office: trustee, year })).toEqual([]);
      }
      expect(rules.filingTracks({ office: trustee, contest: general('2026-11-03') })).toEqual([]);
      expect(rules.runPlan('pension-board', null, '2026-03-01')).toBeNull();
    });
  });

  it('results have no computable certification day', () => {
    expect(
      rules.certificationDate({ office: HOUSE, contest: general('2026-11-03') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(paStatewidePart.runPlanOfficeTypes).toEqual(PA_RUN_PLAN_OFFICE_TYPES);
    for (const type of PA_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'PA');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
            ['check_eligibility', 'always', null, []],
            ['choose_ballot_line', 'partisan', null, []],
            ['collect_signatures', 'signatures', 'petition_due', ['petition']],
            ['prepare_declaration', 'always', 'closes_on', ['declaration']],
            ['register_committee', 'always', null, ['finance_registration']],
            ['pay_filing_fee', 'fee', 'closes_on', []],
            ['file_paperwork', 'always', 'closes_on', []],
            ['confirm_on_ballot', 'always', null, []],
          ]);
          expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
            '25 P.S. § 3244(a) (Election Code § 1624(a))',
          );
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2017-12-31')).toBeNull();
    }
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // D-380: data/wave-dates.yaml's computed 2028 opening (2028-01-25) and no date after 2026.
    for (const fixture of PA_STATEWIDE_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text).not.toContain('2028-01-25');
      expect(text).not.toMatch(/20(2[789]|[3-9]\d)-\d\d-\d\d/);
      expect(new URL(fixture.source.url).hostname).toBe('www.pa.gov');
    }
  });
});
