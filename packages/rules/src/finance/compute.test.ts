import { describe, expect, it } from 'vitest';
import { federalHolidays, SATURDAY, weekdayOf } from '../dates.ts';
import type { Citation } from '../types.ts';
import {
  checkFinanceFixture,
  FINANCE_STATES,
  financeReportsFor,
  financeRulesFor,
} from './index.ts';
import type {
  CalendarFinanceRule,
  ElectionFinanceRule,
  FinanceCalendarFixture,
  WeekendRule,
} from './types.ts';

// Test rules: made-up citations for the arithmetic, never data.
const CITATION: Citation = {
  citation: 'Test Code 1.1',
  sourceUrl: 'https://example.org/code/1.1',
  quote: 'a test rule',
  validFrom: '2000-01-01',
  validTo: null,
};

function electionRule(over: Partial<ElectionFinanceRule> = {}): ElectionFinanceRule {
  return {
    id: 'test_pre_election',
    name: 'Pre-election report',
    appliesTo: { levels: ['state'], officeTypeIds: null },
    anchor: 'election',
    electionKinds: ['primary', 'general'],
    dueOffsetDays: -12,
    periodEndOffsetDays: -20,
    calendar: null,
    weekend: 'none',
    filedWith: 'state_agency',
    agencyName: 'Test Agency',
    citation: CITATION,
    ...over,
  };
}

function calendarRule(over: Partial<CalendarFinanceRule> = {}): CalendarFinanceRule {
  return {
    id: 'test_quarterly',
    name: 'Quarterly report',
    appliesTo: { levels: ['state', 'county'], officeTypeIds: null },
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month: 4, day: 15, years: 'every' },
    weekend: 'none',
    filedWith: 'state_agency',
    agencyName: 'Test Agency',
    citation: CITATION,
    ...over,
  };
}

const dueOn = (weekend: WeekendRule, date: string, offset: number) =>
  financeReportsFor(
    [electionRule({ weekend, dueOffsetDays: offset })],
    [{ date, kind: 'primary' }],
    [],
  ).map((r) => r.dueOn);

describe('financeReportsFor, election rules', () => {
  it('a report 12 days before a Thursday falls on a Saturday and moves by the weekend rule', () => {
    // 2026-08-06 is a Thursday; the 12th day before is Saturday 2026-07-25.
    expect(weekdayOf('2026-07-25')).toBe(SATURDAY);
    expect(dueOn('none', '2026-08-06', -12)).toEqual(['2026-07-25']);
    expect(dueOn('next_business_day', '2026-08-06', -12)).toEqual(['2026-07-27']);
    expect(dueOn('previous_business_day', '2026-08-06', -12)).toEqual(['2026-07-24']);
  });

  it('a report 10 days before a Tuesday falls on a Saturday and moves by the weekend rule', () => {
    expect(dueOn('none', '2026-11-03', -10)).toEqual(['2026-10-24']);
    expect(dueOn('next_business_day', '2026-11-03', -10)).toEqual(['2026-10-26']);
    expect(dueOn('previous_business_day', '2026-11-03', -10)).toEqual(['2026-10-23']);
  });

  it('a business-day roll skips the holidays it is given, and only weekends without them', () => {
    // Saturday 2026-09-05, then Labor Day, Monday 2026-09-07.
    const rules = [electionRule({ weekend: 'next_business_day', dueOffsetDays: -10 })];
    const elections = [{ date: '2026-09-15', kind: 'primary' as const }];
    expect(financeReportsFor(rules, elections, [])[0]?.dueOn).toBe('2026-09-07');
    const withHolidays = financeReportsFor(rules, elections, [], {
      holidays: (year) => ({ state: 'US', year, holidays: federalHolidays(year) }),
    });
    expect(withHolidays[0]?.dueOn).toBe('2026-09-08');
  });

  it('gives one report per election of a listed kind, with the period end from the election', () => {
    const reports = financeReportsFor(
      [electionRule()],
      [
        { date: '2026-03-03', kind: 'primary' },
        { date: '2026-05-26', kind: 'primary_runoff' },
        { date: '2026-11-03', kind: 'general' },
      ],
      [2026],
    );
    expect(reports.map((r) => [r.election?.date, r.dueOn, r.periodEnd])).toEqual([
      ['2026-03-03', '2026-02-19', '2026-02-11'],
      ['2026-11-03', '2026-10-22', '2026-10-14'],
    ]);
    expect(reports[0]).toMatchObject({
      ruleId: 'test_pre_election',
      name: 'Pre-election report',
      election: { date: '2026-03-03', kind: 'primary' },
      periodStart: null,
      filedWith: 'state_agency',
      agencyName: 'Test Agency',
      citation: CITATION,
      appliesTo: { levels: ['state'], officeTypeIds: null },
    });
  });

  it('a rule with no due date of its own gives no report', () => {
    const rule = electionRule({ dueOffsetDays: null, periodEndOffsetDays: null });
    expect(financeReportsFor([rule], [{ date: '2026-11-03', kind: 'general' }], [2026])).toEqual(
      [],
    );
  });

  it('applies the rule version in force on the election date', () => {
    const old = electionRule({
      id: 'test_pre_old',
      dueOffsetDays: -7,
      citation: { ...CITATION, validTo: '2025-12-31' },
    });
    const current = electionRule({ citation: { ...CITATION, validFrom: '2026-01-01' } });
    const reports = financeReportsFor(
      [old, current],
      [
        { date: '2025-11-04', kind: 'general' },
        { date: '2026-11-03', kind: 'general' },
      ],
      [],
    );
    expect(reports.map((r) => [r.ruleId, r.dueOn])).toEqual([
      ['test_pre_old', '2025-10-28'],
      ['test_pre_election', '2026-10-22'],
    ]);
  });

  it('gives one report for elections of one date and kind listed twice (two parties)', () => {
    const reports = financeReportsFor(
      [electionRule()],
      [
        { date: '2026-03-03', kind: 'primary' },
        { date: '2026-03-03', kind: 'primary' },
      ],
      [],
    );
    expect(reports).toHaveLength(1);
  });
});

describe('financeReportsFor, calendar rules', () => {
  it('gives one date a year, whatever the elections', () => {
    const reports = financeReportsFor(
      [calendarRule()],
      [{ date: '2026-11-03', kind: 'general' }],
      [2027, 2026, 2027],
    );
    expect(reports.map((r) => [r.dueOn, r.periodEnd, r.election])).toEqual([
      ['2026-04-15', '2026-03-31', null],
      ['2027-04-15', '2027-03-31', null],
    ]);
  });

  it('keeps the years of the rule and ends the period with the quarter before the due date', () => {
    const yearEnd = calendarRule({
      id: 'test_year_end',
      calendar: { month: 1, day: 31, years: 'odd' },
    });
    const reports = financeReportsFor([yearEnd], [], [2026, 2027, 2028, 2029]);
    expect(reports.map((r) => [r.dueOn, r.periodEnd])).toEqual([
      ['2027-01-31', '2026-12-31'],
      ['2029-01-31', '2028-12-31'],
    ]);
    const even = calendarRule({ calendar: { month: 7, day: 15, years: 'even' } });
    expect(financeReportsFor([even], [], [2026, 2027]).map((r) => r.periodEnd)).toEqual([
      '2026-06-30',
    ]);
  });

  it('takes the period end from its offset when the rule states one, before the roll', () => {
    const rule = calendarRule({
      calendar: { month: 1, day: 10, years: 'every' },
      periodEndOffsetDays: -10,
      weekend: 'next_business_day',
    });
    // 2027-01-10 is a Sunday.
    expect(financeReportsFor([rule], [], [2027])).toMatchObject([
      { dueOn: '2027-01-11', periodEnd: '2026-12-31' },
    ]);
  });

  it('orders reports by due date, then name', () => {
    const reports = financeReportsFor(
      [
        calendarRule({ id: 'test_b', name: 'B report' }),
        calendarRule({ id: 'test_a', name: 'A report' }),
        electionRule(),
      ],
      [{ date: '2026-04-20', kind: 'primary' }],
      [2026],
    );
    expect(reports.map((r) => [r.dueOn, r.name])).toEqual([
      ['2026-04-08', 'Pre-election report'],
      ['2026-04-15', 'A report'],
      ['2026-04-15', 'B report'],
    ]);
  });
});

describe('financeReportsFor, waivers', () => {
  const waivable = calendarRule({
    calendar: { month: 7, day: 15, years: 'every' },
    waivedBy: {
      ruleIds: ['test_pre_election'],
      fromDayAfterPeriodEnd: 5,
      toDayAfterPeriodEnd: 15,
      citation: CITATION,
    },
  });

  it('drops a report when the waiving report is due in its window', () => {
    // Due 2026-07-09: the 9th day after the June 30 period end.
    const reports = financeReportsFor(
      [waivable, electionRule()],
      [{ date: '2026-07-21', kind: 'primary' }],
      [2026],
    );
    expect(reports.map((r) => r.ruleId)).toEqual(['test_pre_election']);
  });

  it('drops it only when the waiving report falls in the window, both ends inclusive', () => {
    const at = (election: string) =>
      financeReportsFor([waivable, electionRule()], [{ date: election, kind: 'primary' }], [2026])
        .map((r) => r.ruleId)
        .includes('test_quarterly');
    expect(at('2026-07-17')).toBe(false); // due 07-05: day 5
    expect(at('2026-07-16')).toBe(true); // due 07-04: day 4
    expect(at('2026-07-27')).toBe(false); // due 07-15: day 15
    expect(at('2026-07-28')).toBe(true); // due 07-16: day 16
  });
});

describe('a null module', () => {
  it('gives nothing', () => {
    expect(financeReportsFor(null, [{ date: '2026-11-03', kind: 'general' }], [2026])).toEqual([]);
  });

  it('every one of the 51 jurisdictions has a module, and no other code does', () => {
    expect(FINANCE_STATES).toHaveLength(51);
    expect(new Set(FINANCE_STATES).size).toBe(51);
    expect(FINANCE_STATES).toContain('DC');
    for (const state of FINANCE_STATES) {
      const rules = financeRulesFor(state);
      expect(rules === null || Array.isArray(rules)).toBe(true);
    }
    expect(financeRulesFor('PR')).toBeNull();
    expect(financeRulesFor('US')).toBeNull();
    expect(financeRulesFor('nc')).toBeNull();
  });
});

describe('checkFinanceFixture', () => {
  const fixture = (conflicts: FinanceCalendarFixture['conflicts']): FinanceCalendarFixture => ({
    jurisdiction: 'ZZ',
    cycle: 2026,
    calendar: 'read',
    sources: [],
    reports: [
      {
        source: 'calendar',
        label: 'Pre-Primary',
        state: 'ZZ',
        rule: 'test_pre_election',
        election: { date: '2026-03-03', kind: 'primary' },
        dueOn: '2026-02-19',
        periodEnd: '2026-02-11',
        recorded: {},
      },
      {
        source: 'calendar',
        label: 'April Quarterly',
        state: null,
        rule: 'test_quarterly',
        election: null,
        dueOn: '2026-04-16',
        periodEnd: '2026-03-31',
        recorded: {},
      },
    ],
    notModeled: [],
    conflicts,
  });

  it('names every published date the rules do not give', () => {
    expect(checkFinanceFixture([electionRule(), calendarRule()], fixture([]))).toEqual([
      {
        label: 'April Quarterly',
        rule: 'test_quarterly',
        published: { dueOn: '2026-04-16', periodEnd: '2026-03-31' },
        computed: { dueOn: '2026-04-15', periodEnd: '2026-03-31' },
      },
    ]);
  });

  it('accepts a difference the fixture records as a conflict', () => {
    const conflicts = [
      {
        rule: 'test_quarterly',
        label: 'April Quarterly',
        computed: '2026-04-15',
        published: '2026-04-16',
      },
    ];
    expect(checkFinanceFixture([electionRule(), calendarRule()], fixture(conflicts))).toEqual([]);
  });

  it('a null module computes nothing, so every published date is a mismatch', () => {
    expect(checkFinanceFixture(null, fixture([])).map((m) => m.computed)).toEqual([null, null]);
  });
});
