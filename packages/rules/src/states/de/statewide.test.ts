// Delaware's statewide family part, run alone on Delaware's legal holidays. Every expected date is
// worked by hand from 1 Del. C. § 501, 15 Del. C. §§ 102, 3002, 3101, 3103, 3106 and 3402, 29 Del.
// C. § 806 and Del. Const. art. III and V, or read from the Department of Elections' published
// calendars the fixtures reproduce, never from the module's output. The shared fixture suite runs on
// those fixtures.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  DE_STATEWIDE_DECLARED_RULES,
  DE_STATEWIDE_FIXTURES,
  DE_STATEWIDE_STATE_TEST_CASES,
} from '../../__fixtures__/de/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { deHolidays } from './holidays.ts';
import {
  DE_HOUSE,
  DE_PARTISAN,
  DE_PRIMARY_GENERAL,
  DE_RUN_PLAN_OFFICE_TYPES,
  DE_SENATE,
  DE_STATEWIDE,
  DE_STATE_OFFICERS,
  dePrimaryDay,
  deStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('DE', deStatewidePart, deHolidays);

/** The family's partisan office types: a major party's primary or an unaffiliated petition. */
const PARTISAN_TYPES: readonly string[] = [...DE_RUN_PLAN_OFFICE_TYPES, 'us-senate', 'us-house'];

const suite: StateSuiteInput = {
  state: 'DE',
  rules,
  fixtures: DE_STATEWIDE_FIXTURES,
  declaredRules: DE_STATEWIDE_DECLARED_RULES,
  officialHosts: ['elections.delaware.gov', 'delcode.delaware.gov'],
  partisanOfficeTypes: PARTISAN_TYPES,
  partyPrimaryExempt: false,
};

runStateRulesSuite(suite);

const SCHEDULE_OF: Readonly<Record<string, string>> = {
  governor: DE_STATEWIDE,
  'insurance-commissioner': DE_STATEWIDE,
  'attorney-general': DE_STATE_OFFICERS,
  'state-treasurer': DE_STATE_OFFICERS,
  'state-senate': DE_SENATE,
  'state-house': DE_HOUSE,
  'us-senate': DE_PRIMARY_GENERAL,
  'us-house': DE_PRIMARY_GENERAL,
};

function office(
  officeTypeId: string,
  staggerGroup: string | null = null,
  templateKey = officeTypeId,
): OfficeRef {
  return {
    state: 'DE',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: SCHEDULE_OF[officeTypeId] ?? DE_STATEWIDE,
    trackSet: DE_PARTISAN,
    staggerGroup,
    termYears: officeTypeId === 'state-house' ? 2 : officeTypeId === 'state-senate' ? null : 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const HOUSE = office('state-house');
const SENATE_A = office('state-senate', 'A');
const SENATE_B = office('state-senate', 'B');
const GOVERNOR = office('governor');
const AUDITOR: OfficeRef = {
  ...office('statewide-executive-other', null, 'auditor-of-accounts'),
  schedule: DE_STATE_OFFICERS,
};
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

const tracksOf = (o: OfficeRef, contest: ContestRef) => rules.filingTracks({ office: o, contest });

const contestsOf = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

const electedIn = (o: OfficeRef, from: number, to: number): number[] => {
  const years: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (rules.contests({ office: o, year }).length > 0) {
      years.push(year);
    }
  }
  return years;
};

describe('DE statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...deStatewidePart.schedules, ...deStatewidePart.trackSets]) {
      expect(id).toMatch(/^de_[a-z0-9_]+$/);
      // The other families' prefixes are not this family's.
      expect(id).not.toMatch(/^de_(county|muni|school|district|court|party)_/);
    }
    expect(deStatewidePart.schedules).toEqual([
      'de_primary_general',
      'de_statewide',
      'de_state_officers',
      'de_senate',
      'de_house',
    ]);
    expect(deStatewidePart.trackSets).toEqual(['de_partisan']);
    expect(deStatewidePart.family).toBe('statewide');
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = deHolidays(2026);
      expect(calendar.state).toBe('DE');
      // 1 Del. C. § 501 in 2026: Easter is 5 April, so Good Friday is 3 April; Independence Day is
      // a Saturday, kept on Friday 3 July; the General Election is 3 November.
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        '2026-01-01 New Year’s Day',
        '2026-01-19 Martin Luther King, Jr. Day',
        '2026-04-03 Good Friday',
        '2026-05-25 Memorial Day',
        '2026-06-19 Juneteenth',
        '2026-07-03 Independence Day (observed)',
        '2026-09-07 Labor Day',
        '2026-11-03 General Election Day',
        '2026-11-11 Veterans Day',
        '2026-11-26 Thanksgiving Day',
        '2026-11-27 The Friday following Thanksgiving Day',
        '2026-12-25 Christmas',
      ]);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toMatch(/^1 Del\. C\. § 501/);
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.sourceUrl).toBe(
          'https://delcode.delaware.gov/title1/c005/index.html',
        );
      }
      // 2027: no General Election; New Year's Day 2028 is a Saturday, kept on Friday 31 December.
      const names2027 = deHolidays(2027).holidays.map((h) => h.name);
      expect(names2027).not.toContain('General Election Day');
      expect(deHolidays(2027).holidays.map((h) => h.date)).toContain('2027-12-31');
      // 2022: Christmas is a Sunday, kept on Monday 26 December.
      expect(deHolidays(2022).holidays.map((h) => h.date)).toContain('2022-12-26');
      // 2021: Juneteenth is not yet a legal holiday (83 Del. Laws, c. 257).
      expect(deHolidays(2021).holidays.map((h) => h.name)).not.toContain('Juneteenth');
      // 2021 spans three texts of § 501: each holiday cites the one in force on its day.
      const cited2021 = deHolidays(2021).holidays.map((h) => `${h.date} ${h.citation.citation}`);
      expect(cited2021).toContain('2021-04-02 1 Del. C. § 501(a) (before 83 Del. Laws, c. 37)');
      expect(cited2021).toContain('2021-05-31 1 Del. C. § 501(b) (before 83 Del. Laws, c. 257)');
      expect(cited2021).toContain(
        '2021-07-05 1 Del. C. § 501(a) (as amended by 83 Del. Laws, c. 37)',
      );
      expect(cited2021).toContain('2021-11-11 1 Del. C. § 501');
      // 2016, the earliest contest year: the same days, no Juneteenth; Christmas is a Sunday, kept
      // on Monday 26 December; the General Election is 8 November.
      expect(deHolidays(2016).holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        '2016-01-01 New Year’s Day',
        '2016-01-18 Martin Luther King, Jr. Day',
        '2016-03-25 Good Friday',
        '2016-05-30 Memorial Day',
        '2016-07-04 Independence Day',
        '2016-09-05 Labor Day',
        '2016-11-08 General Election Day',
        '2016-11-11 Veterans Day',
        '2016-11-24 Thanksgiving Day',
        '2016-11-25 The Friday following Thanksgiving Day',
        '2016-12-26 Christmas (observed)',
      ]);
      for (const holiday of deHolidays(2016).holidays) {
        expect(holiday.citation.validFrom <= holiday.date, holiday.name).toBe(true);
        expect(holiday.citation.validTo === null || holiday.date <= holiday.citation.validTo).toBe(
          true,
        );
      }
      // 2015, the year before it, is served for the roll checks that span a year's end.
      expect(deHolidays(2015).holidays.map((h) => h.citation.citation)).toContain(
        '1 Del. C. § 501(a) (before 83 Del. Laws, c. 37)',
      );
      expect(deHolidays(2015).holidays.map((h) => h.name)).not.toContain('General Election Day');
      expect(() => deHolidays(2014)).toThrow(RangeError);
      expect(() => deHolidays(2101)).toThrow(RangeError);
    });
  });

  it('a one-county holiday is left out', () => {
    // Return Day is a legal holiday "In Sussex County" only (§ 501(a)(13)): the second day after
    // the General Election, Thursday 5 November 2026, is no holiday of the list.
    const calendar = deHolidays(2026);
    expect(calendar.holidays.map((h) => h.date)).not.toContain('2026-11-05');
    expect(calendar.holidays.some((h) => /return day/i.test(h.name))).toBe(false);
    for (const h of calendar.holidays) {
      expect(h.citation.quote.length, h.name).toBeGreaterThan(0);
    }
  });

  it('the primary and the general of each schedule', async () => {
    await eachZone(() => {
      // § 3101(3): the second Tuesday after the first Monday in September; art. V, § 1: the
      // Tuesday next after the first Monday in November.
      expect(contestsOf(HOUSE, 2026)).toEqual([
        '2026-09-15 primary democratic',
        '2026-09-15 primary republican',
        '2026-11-03 general',
      ]);
      expect(dePrimaryDay(2022)).toBe('2022-09-13');
      expect(dePrimaryDay(2024)).toBe('2024-09-10');
      expect(dePrimaryDay(2028)).toBe('2028-09-12');
      // 2030: the first Monday of September is the 2nd, so the primary is Tuesday 10 September.
      expect(dePrimaryDay(2030)).toBe('2030-09-10');
      expect(contestsOf(HOUSE, 2027)).toEqual([]);
      expect(contestsOf(office('us-house'), 2028)).toEqual([
        '2028-09-12 primary democratic',
        '2028-09-12 primary republican',
        '2028-11-07 general',
      ]);
      // art. III, §§ 2, 19 and 21; 18 Del. C. § 301: the Governor's cycle from 2024, the officers'
      // from 2022 (the Department's official results show them on the 2024 and 2022 ballots).
      expect(electedIn(GOVERNOR, 2022, 2034)).toEqual([2024, 2028, 2032]);
      expect(electedIn(office('insurance-commissioner'), 2022, 2034)).toEqual([2024, 2028, 2032]);
      expect(electedIn(office('attorney-general'), 2022, 2034)).toEqual([2022, 2026, 2030, 2034]);
      expect(electedIn(AUDITOR, 2022, 2034)).toEqual([2022, 2026, 2030, 2034]);
      expect(rules.contests({ office: GOVERNOR, year: 2024 })[2]?.dateCitation.citation).toBe(
        'Del. Const. art. III, § 2',
      );
      expect(
        rules.contests({ office: office('insurance-commissioner'), year: 2024 })[2]?.dateCitation
          .citation,
      ).toBe('18 Del. C. § 301(b)');
      // § 5703: a plurality elects.
      expect(rules.contests({ office: HOUSE, year: 2026 }).map((c) => c.electsOutright)).toEqual([
        false,
        false,
        true,
      ]);
      expect(contestsOf({ ...HOUSE, schedule: 'de_county_x' }, 2026)).toEqual([]);
      expect(() => rules.contests({ office: HOUSE, year: 2021 })).toThrow(RangeError);
    });
  });

  it("the Senate follows the constitution's terms", async () => {
    await eachZone(() => {
      // 29 Del. C. § 806 (Del. Const. art. II, § 2 leaves the terms to law): group A in 2022 and
      // 2026 for four years and in 2030 for two; group B in 2022 for two years and in 2024 and
      // 2028 for four. The General Assembly redistricts for 2032 (§ 805): no later year is known.
      expect(electedIn(SENATE_A, 2022, 2034)).toEqual([2022, 2026, 2030]);
      expect(electedIn(SENATE_B, 2022, 2034)).toEqual([2022, 2024, 2028]);
      expect(contestsOf(SENATE_B, 2024)).toEqual([
        '2024-09-10 primary democratic',
        '2024-09-10 primary republican',
        '2024-11-05 general',
      ]);
      expect(rules.contests({ office: SENATE_A, year: 2026 })[2]?.dateCitation.citation).toBe(
        '29 Del. C. § 806(a)',
      );
      expect(rules.contests({ office: SENATE_B, year: 2028 })[2]?.dateCitation.citation).toBe(
        '29 Del. C. § 806(b)',
      );
      // A Senate office with no group, or another group, has no year the statute gives.
      expect(electedIn(office('state-senate'), 2022, 2030)).toEqual([]);
      expect(electedIn(office('state-senate', 'C'), 2022, 2030)).toEqual([]);
    });
  });

  it('the July filing deadline', async () => {
    await eachZone(() => {
      // 2026, a House office: notification by 12 noon on the second Tuesday in July (14 July,
      // § 3101(1)), withdrawn by the Friday after (17 July, § 3101(2)); the 2026 calendar says the
      // same.
      const party = byKind(tracksOf(HOUSE, primary('2026-09-15')), 'party_primary');
      expect([
        party.closesOn.value,
        party.closesTime?.value,
        party.withdrawalDeadline?.value,
      ]).toEqual(['2026-07-14', '12:00', '2026-07-17']);
      expect(party.fee).toBeNull();
      expect(party.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
        ['petition_in_lieu_of_fee', { kind: 'percent_of_registered', percent: 1 }],
      ]);
      expect(party.whereToFile?.value).toBe(
        'The county chair of the candidate’s party in the county of residence, with the filing fee to the Department of Elections office for that county',
      );
      expect(
        byKind(tracksOf(GOVERNOR, primary('2028-09-12')), 'party_primary').whereToFile?.value,
      ).toBe(
        'The chair of the state committee of the candidate’s party, with the filing fee to the State Election Commissioner',
      );
      // The unaffiliated declaration and petitions by 1 September 2026, a Tuesday; petitions
      // circulated from 1 January (§ 3002(b) and (d)).
      const unaffiliated = byKind(tracksOf(HOUSE, general('2026-11-03')), 'independent');
      expect([
        unaffiliated.petitionOpens?.value,
        unaffiliated.petitionDue?.value,
        unaffiliated.closesOn.value,
        unaffiliated.closesTime,
      ]).toEqual(['2026-01-01', '2026-09-01', '2026-09-01', null]);
      expect(unaffiliated.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
      expect(unaffiliated.fee?.value).toEqual({ kind: 'none' });
      expect(unaffiliated.whereToFile?.value).toBe(
        'The Department of Elections office for the county where the candidate resides',
      );
      expect(
        byKind(tracksOf(GOVERNOR, general('2028-11-07')), 'independent').whereToFile?.value,
      ).toBe('The State Election Commissioner');
    });
  });

  it('deadlines move off a Saturday, Sunday or holiday', async () => {
    await eachZone(() => {
      // 2024: 1 September a Sunday, 2 September Labor Day: § 102 gives Tuesday 3 September at
      // 4:30 p.m.
      const moved = byKind(tracksOf(HOUSE, general('2024-11-05')), 'independent');
      expect([moved.closesOn.value, moved.closesTime?.value]).toEqual(['2024-09-03', '16:30']);
      expect(moved.closesOn.citation.citation).toBe('15 Del. C. § 102');
      // 2030: 1 September a Sunday, 2 September Labor Day: Tuesday 3 September.
      expect(byKind(tracksOf(HOUSE, general('2030-11-05')), 'independent').closesOn.value).toBe(
        '2030-09-03',
      );
      // 2028: 1 September a Friday: no move, no hour.
      const unmoved = byKind(tracksOf(HOUSE, general('2028-11-07')), 'independent');
      expect([unmoved.closesOn.value, unmoved.closesTime]).toEqual(['2028-09-01', null]);
      // Write-in: 20 September 2026 a Sunday, so Monday 21 September (§ 3402(c)); 20 September
      // 2030 a Friday; 20 September 2032 a Monday.
      const writeIn = (date: string) => byKind(tracksOf(HOUSE, general(date)), 'write_in');
      expect(writeIn('2026-11-03').closesOn.value).toBe('2026-09-21');
      expect(writeIn('2030-11-05').closesOn.value).toBe('2030-09-20');
      expect(writeIn('2032-11-02').closesOn.value).toBe('2032-09-20');
      // 2025 is no general election year; 20 September 2036 is a Saturday: Monday 22 September.
      expect(writeIn('2036-11-04').closesOn.value).toBe('2036-09-22');
      // § 3402(i): the write-in withdrawal no later than 15 days before the election.
      expect(writeIn('2026-11-03').withdrawalDeadline?.value).toBe('2026-10-19');
      expect(writeIn('2026-11-03').whereToFile?.value).toBe(
        'The Department of Elections office for the county in which the election is held',
      );
      expect(byKind(tracksOf(GOVERNOR, general('2028-11-07')), 'write_in').whereToFile?.value).toBe(
        'The State Election Commissioner',
      );
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const contest of [primary('2026-09-15'), general('2026-11-03'), general('2024-11-05')]) {
        for (const t of tracksOf(AUDITOR, contest)) {
          const time = t.closesTime;
          if (time === null) {
            // The unaffiliated declaration's section names no hour when nothing moves it.
            expect(t.track).toBe('independent');
            continue;
          }
          expect(time.citation.quote, t.track).toMatch(/12:00 noon|4:30 p\.m\./);
          expect(['12:00', '16:30']).toContain(time.value);
        }
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const offices = [GOVERNOR, AUDITOR, SENATE_A, SENATE_B, HOUSE, office('us-house')];
      for (const o of offices) {
        for (const year of [2022, 2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: o, year })) {
            const kinds = tracksOf(o, contest).map((t) => t.track);
            expect(new Set(kinds).size, `${o.templateKey} ${contest.date}`).toBe(kinds.length);
          }
        }
      }
      expect(tracksOf({ ...HOUSE, trackSet: 'de_school_x' }, general('2026-11-03'))).toEqual([]);
      expect(tracksOf(HOUSE, general('2027-11-02'))).toEqual([]);
      expect(() => tracksOf(HOUSE, general('2020-11-03'))).toThrow(RangeError);
    });
  });

  it('no notification day moves', () => {
    // The NeverRolls proof, year by year to 2060: the notification day is a Tuesday from 8 to 14
    // July and the withdrawal day a Friday from 11 to 17 July, and no legal holiday of § 501 falls
    // in either.
    for (let year = 2022; year <= 2060; year += 2) {
      const holidays = new Set(deHolidays(year).holidays.map((h) => h.date));
      const p = byKind(tracksOf(HOUSE, primary(dePrimaryDay(year))), 'party_primary');
      const day = Number(p.closesOn.value.slice(8));
      expect(new Date(`${p.closesOn.value}T12:00:00Z`).getUTCDay(), p.closesOn.value).toBe(2);
      expect(day >= 8 && day <= 14, p.closesOn.value).toBe(true);
      expect(holidays.has(p.closesOn.value), p.closesOn.value).toBe(false);
      const withdraw = p.withdrawalDeadline?.value ?? '';
      expect(new Date(`${withdraw}T12:00:00Z`).getUTCDay(), withdraw).toBe(5);
      expect(holidays.has(withdraw), withdraw).toBe(false);
    }
  });

  it('returns the verified 2026 general official results date and null for other elections', () => {
    const cert2026 = rules.certificationDate({ office: HOUSE, contest: general('2026-11-03') });
    expect(cert2026?.value).toBe('2026-11-10');
    expect(cert2026?.citation.sourceUrl).toContain('Election_StatewideResults_ID_GE2026.json');
    expect(rules.certificationDate({ office: HOUSE, contest: general('2028-11-07') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(deStatewidePart.runPlanOfficeTypes).toEqual(DE_RUN_PLAN_OFFICE_TYPES);
    for (const type of DE_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'DE');
          }).not.toThrow();
          expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
            '15 Del. C. § 8003(a)',
          );
        }
      }
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    expect(rules.runPlan('school-board', 'nonpartisan', '2026-03-01')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('state-house', 'party_primary', '2026-03-01');
    if (plan === null) {
      throw new Error('no plan');
    }
    assertRunPlanTemplate(plan, 'DE');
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
    expect(plan.validFrom).toBe('2022-01-01');
    expect(plan.notarizationCents).toBeNull();
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('governor', 'independent', '2026-03-01');
    if (plan === null) {
      throw new Error('no plan');
    }
    assertRunPlanTemplate(plan, 'DE');
    expect(plan.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'register_committee',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe('petition_due');
    expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.quote).toContain(
      'A candidate shall establish a candidate committee.',
    );
  });

  it('three published years per rule', () => {
    for (const decl of DE_STATEWIDE_DECLARED_RULES) {
      const years = new Set(
        DE_STATEWIDE_FIXTURES.flatMap((f) =>
          f.cases
            .filter((c) => c.office.trackSet === decl.trackSet)
            .filter((c) => c.expect.some((t) => t.track === decl.track))
            .map((c) => c.contest.date.slice(0, 4)),
        ),
      );
      expect([...years].sort(), decl.id).toEqual(['2022', '2024', '2026']);
    }
    expect(DE_STATEWIDE_STATE_TEST_CASES).toEqual([]);
  });
});
