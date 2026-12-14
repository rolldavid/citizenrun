import { describe, expect, it } from 'vitest';
import {
  addDays,
  FRIDAY,
  novemberElectionDay,
  SATURDAY,
  toDayNumber,
  weekdayOf,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { Citation, ElectionKind } from '../../types.ts';
import azJson from '../__fixtures__/az-2026.json' with { type: 'json' };
import de2025Json from '../__fixtures__/de-2025.json' with { type: 'json' };
import de2026Json from '../__fixtures__/de-2026.json' with { type: 'json' };
import de2027Json from '../__fixtures__/de-2027.json' with { type: 'json' };
import fl2026Json from '../__fixtures__/fl-2026.json' with { type: 'json' };
import fl2027Json from '../__fixtures__/fl-2027.json' with { type: 'json' };
import idJson from '../__fixtures__/id-2026.json' with { type: 'json' };
import ilJson from '../__fixtures__/il-2026.json' with { type: 'json' };
import {
  checkFinanceFixture,
  FINANCE_RULE_ID,
  financeReportsFor,
  financeRulesFor,
} from '../index.ts';
import type { FinanceCalendarFixture, FinanceReportRule, Level } from '../types.ts';

const GROUP_A = [
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'DC',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
] as const;

/** The jurisdictions whose statute or calendar could not be read, or whose rules no form fits. */
const NOT_READ = ['AL', 'AK', 'AR', 'CA', 'CO', 'CT', 'DC', 'GA', 'HI', 'IN'] as const;

const KINDS: readonly ElectionKind[] = [
  'primary',
  'general',
  'primary_runoff',
  'general_runoff',
  'special',
];

/** Each state's official code host, and the hosts its calendar fixtures were read on. */
const STATES: Readonly<
  Record<
    string,
    {
      readonly codeHosts: readonly string[];
      readonly calendarHosts: readonly string[];
      readonly levels: readonly Level[];
      readonly fixtures: readonly FinanceCalendarFixture[];
    }
  >
> = {
  AZ: {
    codeHosts: ['www.azleg.gov'],
    calendarHosts: ['www.azleg.gov', 'www.azcleanelections.gov'],
    levels: ['state'],
    fixtures: [azJson as FinanceCalendarFixture],
  },
  DE: {
    codeHosts: ['delcode.delaware.gov'],
    calendarHosts: ['delcode.delaware.gov', 'elections.delaware.gov'],
    levels: ['state', 'county', 'local'],
    fixtures: [de2025Json, de2026Json, de2027Json] as FinanceCalendarFixture[],
  },
  FL: {
    codeHosts: ['www.leg.state.fl.us'],
    calendarHosts: ['www.leg.state.fl.us', 'files.floridados.gov'],
    levels: ['state', 'county', 'local'],
    fixtures: [fl2026Json, fl2027Json] as FinanceCalendarFixture[],
  },
  ID: {
    codeHosts: ['legislature.idaho.gov'],
    calendarHosts: ['legislature.idaho.gov', 'archive.voteidaho.gov'],
    levels: ['state'],
    fixtures: [idJson as FinanceCalendarFixture],
  },
  IL: {
    codeHosts: ['www.ilga.gov'],
    calendarHosts: ['www.ilga.gov', 'www.elections.il.gov'],
    levels: ['state', 'county', 'local'],
    fixtures: [ilJson as FinanceCalendarFixture],
  },
};

function rulesOf(state: string): readonly FinanceReportRule[] {
  const rules = financeRulesFor(state);
  if (rules === null) {
    throw new Error(`${state} has no finance rules`);
  }
  return rules;
}

function isIsoDate(d: string): boolean {
  try {
    toDayNumber(d);
    return true;
  } catch {
    return false;
  }
}

function expectGrounded(citation: Citation, hosts: readonly string[]): void {
  expect(citation.citation.trim().length).toBeGreaterThan(0);
  expect(citation.sourceUrl.startsWith('https://')).toBe(true);
  expect(hosts).toContain(new URL(citation.sourceUrl).hostname);
  expect(citation.quote.trim().length).toBeGreaterThan(40);
  expect(isIsoDate(citation.validFrom)).toBe(true);
  expect(citation.validFrom <= '2026-01-01').toBe(true);
  expect(citation.validTo).toBeNull();
}

const dues = (state: string, elections: Parameters<typeof financeReportsFor>[1], years: number[]) =>
  financeReportsFor(rulesOf(state), elections, years);

describe('group A modules', () => {
  it('a jurisdiction whose statute or calendar was not read keeps a null module and gives no report', () => {
    for (const state of GROUP_A) {
      const rules = financeRulesFor(state);
      expect(rules === null).toBe((NOT_READ as readonly string[]).includes(state));
    }
    for (const state of NOT_READ) {
      expect(
        financeReportsFor(
          financeRulesFor(state),
          [{ date: '2026-11-03', kind: 'general' }],
          [2026],
        ),
      ).toEqual([]);
    }
  });

  for (const [state, spec] of Object.entries(STATES)) {
    describe(state, () => {
      const rules = rulesOf(state);

      it('every rule has a well-formed unique id, a name, a filing office and a grounded citation', () => {
        const ids = rules.map((r) => r.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const rule of rules) {
          expect(rule.id).toMatch(FINANCE_RULE_ID);
          expect(rule.id.startsWith(`${state.toLowerCase()}_`)).toBe(true);
          expect(rule.name.trim().length).toBeGreaterThan(0);
          expect(rule.filedWith === 'local_filing_officer').toBe(rule.agencyName === null);
          expect(rule.filedWith).not.toBe('fec');
          expectGrounded(rule.citation, spec.codeHosts);
          if (rule.anchor === 'election') {
            expect(rule.electionKinds.length).toBeGreaterThan(0);
            for (const kind of rule.electionKinds) {
              expect(KINDS).toContain(kind);
            }
            expect(rule.dueOffsetDays).not.toBeNull();
          }
        }
      });

      it('a level the statute does not cover has no rule', () => {
        for (const rule of rules) {
          expect(rule.appliesTo.levels.length).toBeGreaterThan(0);
          for (const level of rule.appliesTo.levels) {
            expect(spec.levels).toContain(level);
          }
        }
        const covered = new Set(rules.flatMap((r) => r.appliesTo.levels));
        expect([...covered].sort()).toEqual([...spec.levels].sort());
      });

      it('each fixture records the pages it was read from', () => {
        for (const fixture of spec.fixtures) {
          expect(fixture.jurisdiction).toBe(state);
          expect(fixture.calendar).toBe('read');
          expect(fixture.sources.some((s) => s.id === 'statute')).toBe(true);
          const ids = new Set(fixture.sources.map((s) => s.id));
          expect(ids.size).toBe(fixture.sources.length);
          for (const source of fixture.sources) {
            expect(source.sha256).toMatch(/^[0-9a-f]{64}$/);
            expect(isIsoDate(source.retrievedOn)).toBe(true);
            expect(source.url.startsWith('https://')).toBe(true);
            expect(spec.calendarHosts).toContain(new URL(source.url).hostname);
          }
          expect(fixture.reports.length).toBeGreaterThan(0);
          for (const row of fixture.reports) {
            expect(ids.has(row.source)).toBe(true);
            expect(row.source).not.toBe('statute');
            expect(isIsoDate(row.dueOn)).toBe(true);
            if (row.election !== null) {
              expect(KINDS).toContain(row.election.kind);
              expect(isIsoDate(row.election.date)).toBe(true);
            }
          }
        }
      });

      it('every fixture date is computed by the rules, or listed as a conflict', () => {
        const ruleIds = new Set(rules.map((r) => r.id));
        for (const fixture of spec.fixtures) {
          expect(checkFinanceFixture(rules, fixture)).toEqual([]);
          for (const row of fixture.reports) {
            expect(ruleIds.has(row.rule)).toBe(true);
          }
          for (const conflict of fixture.conflicts) {
            expect(ruleIds.has(conflict.rule)).toBe(true);
            const row = fixture.reports.find(
              (r) => r.rule === conflict.rule && r.label === conflict.label,
            );
            expect(row?.dueOn).toBe(conflict.published);
            // A conflict records a real difference: the rule's own date for the row.
            const computed =
              row?.election === null || row === undefined
                ? financeReportsFor(rules, [], [Number(conflict.published.slice(0, 4))])
                : financeReportsFor(rules, [row.election], []);
            const mine = computed.find((r) => r.ruleId === conflict.rule)?.dueOn ?? null;
            expect(mine).toBe(conflict.computed);
            expect(mine).not.toBe(conflict.published);
          }
        }
      });
    });
  }
});

describe('Delaware', () => {
  it('dates the 30-day and 8-day reports from any election, two days after each period ends', () => {
    const reports = dues('DE', [{ date: '2028-11-07', kind: 'general' }], []);
    expect(reports.map((r) => [r.name, r.dueOn, r.periodEnd])).toEqual([
      ['30-Day Report', '2028-10-10', '2028-10-08'],
      ['8-Day Report', '2028-11-01', '2028-10-30'],
    ]);
    const special = dues('DE', [{ date: '2027-02-09', kind: 'special' }], []);
    expect(special.map((r) => r.dueOn)).toEqual(['2027-01-12', '2027-02-03']);
  });

  it('files a Year End Report every year, on January 20 even on a weekend', () => {
    // January 20, 2029 is a Saturday; the statute excludes only state holidays.
    expect(weekdayOf('2029-01-20')).toBe(SATURDAY);
    const reports = dues('DE', [], [2028, 2029]);
    expect(reports.map((r) => [r.name, r.dueOn, r.periodEnd])).toEqual([
      ['Year End Report', '2028-01-20', '2027-12-31'],
      ['Year End Report', '2029-01-20', '2028-12-31'],
    ]);
  });
});

describe('Florida', () => {
  // The 2028 elections: the general on the Tuesday after the first Monday of November, and the
  // primary 11 weeks before it (§ 100.061).
  const general = novemberElectionDay(2028);
  const primary = addDays(general, -77);
  const elections = [
    { date: primary, kind: 'primary' as const },
    { date: general, kind: 'general' as const },
  ];

  it('moves a quarterly report off a weekend and never a Friday or daily report', () => {
    const q4 = dues('FL', [], [2026]).find((r) => r.ruleId === 'fl_q4');
    expect(weekdayOf('2026-01-10')).toBe(SATURDAY);
    expect(q4?.dueOn).toBe('2026-01-12');
    const d1 = dues('FL', [{ date: '2026-11-03', kind: 'general' }], []).find(
      (r) => r.ruleId === 'fl_sw_d1',
    );
    expect(d1?.dueOn).toBe('2026-10-24');
    expect(weekdayOf('2026-10-24')).toBe(SATURDAY);
  });

  it('files the third quarterly report only in a year without a general election', () => {
    const names = (year: number) => dues('FL', [], [year]).map((r) => r.ruleId);
    expect(names(2028)).not.toContain('fl_q3');
    expect(names(2029)).toContain('fl_q3');
    expect(names(2028)).toEqual(
      expect.arrayContaining(['fl_q4', 'fl_q1', 'fl_q2', 'fl_soe_q4', 'fl_soe_q1', 'fl_soe_q2']),
    );
  });

  it('dates every report but the daily ones on a Friday, through the 4th day before the general', () => {
    const reports = dues('FL', elections, []);
    for (const report of reports) {
      if (!report.ruleId.startsWith('fl_sw_d')) {
        expect(weekdayOf(report.dueOn)).toBe(FRIDAY);
      }
      expect(report.dueOn <= addDays(general, -4)).toBe(true);
      expect(report.dueOn >= addDays(primary, -60)).toBe(true);
    }
    const statewide = reports.filter((r) => r.ruleId.startsWith('fl_sw_'));
    // Weekly from the 60th day before the primary to the 4th day before the general, with six
    // daily reports from the 10th to the 5th day before the general.
    expect(statewide.filter((r) => !r.ruleId.startsWith('fl_sw_d'))).toHaveLength(20);
    expect(statewide.filter((r) => r.ruleId.startsWith('fl_sw_d'))).toHaveLength(6);
    const legislative = reports.filter((r) => r.ruleId.startsWith('fl_leg_'));
    expect(legislative.map((r) => r.dueOn)).toEqual([
      '2028-06-23',
      '2028-07-07',
      '2028-07-21',
      '2028-07-28',
      '2028-08-04',
      '2028-08-11',
      '2028-08-18',
      '2028-09-01',
      '2028-09-15',
      '2028-09-29',
      '2028-10-13',
      '2028-10-27',
      '2028-11-03',
    ]);
  });

  it('gives county candidates the same dates, filed with the supervisor of elections', () => {
    const reports = dues('FL', elections, [2028]);
    const division = reports.filter(
      (r) => r.ruleId.startsWith('fl_leg_') || /^fl_q\d$/.test(r.ruleId),
    );
    const supervisor = reports.filter((r) => r.ruleId.startsWith('fl_soe_'));
    expect(supervisor.map((r) => [r.name, r.dueOn, r.periodEnd])).toEqual(
      division.map((r) => [r.name, r.dueOn, r.periodEnd]),
    );
    for (const report of supervisor) {
      expect(report.filedWith).toBe('local_filing_officer');
      expect(report.appliesTo.levels).toEqual(['county', 'local']);
      expect(report.appliesTo.officeTypeIds).toContain('school-board');
    }
  });

  it('gives municipal offices, the state attorney and trial judges no rule', () => {
    for (const rule of rulesOf('FL')) {
      for (const id of ['mayor', 'city-council', 'district-attorney', 'trial-judge']) {
        expect(rule.appliesTo.officeTypeIds).not.toContain(id);
      }
    }
  });
});

describe('Idaho', () => {
  it('files monthly reports in an even year and only the December report the year after', () => {
    const even = dues('ID', [], [2028]);
    expect(even.map((r) => [r.dueOn, r.periodEnd])).toEqual([
      ['2028-01-10', '2027-12-31'],
      ['2028-02-10', '2028-01-31'],
      ['2028-03-10', '2028-02-29'],
      ['2028-04-10', '2028-03-31'],
      ['2028-05-10', '2028-04-30'],
      ['2028-06-10', '2028-05-31'],
      ['2028-07-10', '2028-06-30'],
      ['2028-08-10', '2028-07-31'],
      ['2028-09-10', '2028-08-31'],
      ['2028-10-10', '2028-09-30'],
      ['2028-11-10', '2028-10-31'],
      ['2028-12-10', '2028-11-30'],
    ]);
    expect(even[0]?.name).toBe('Annual Report');
    const odd = dues('ID', [], [2029]);
    expect(odd.map((r) => [r.name, r.dueOn, r.periodEnd])).toEqual([
      ['Monthly Report (December)', '2029-01-10', '2028-12-31'],
    ]);
  });

  it('covers only the Legislature', () => {
    for (const rule of rulesOf('ID')) {
      expect(rule.appliesTo).toEqual({
        levels: ['state'],
        officeTypeIds: ['state-senate', 'state-house'],
      });
    }
  });
});

describe('Illinois', () => {
  it('moves a quarterly deadline off a weekend, and off a holiday it is given', () => {
    // January 15, 2028 is a Saturday; the Monday after it is Martin Luther King Jr. Day.
    expect(weekdayOf('2028-01-15')).toBe(SATURDAY);
    const weekendsOnly = dues('IL', [], [2028]);
    expect(weekendsOnly.map((r) => [r.name, r.dueOn, r.periodEnd])).toEqual([
      ['December Quarterly Report', '2028-01-17', '2027-12-31'],
      ['March Quarterly Report', '2028-04-17', '2028-03-31'],
      ['June Quarterly Report', '2028-07-17', '2028-06-30'],
      ['September Quarterly Report', '2028-10-16', '2028-09-30'],
    ]);
    // A test holiday calendar for the arithmetic, not data.
    const holidays = (year: number): HolidayCalendar => ({
      state: 'IL',
      year,
      holidays: [
        {
          date: '2028-01-17',
          name: 'Test holiday',
          citation: {
            citation: 'Test',
            sourceUrl: 'https://example.org/test',
            quote: 'a test holiday',
            validFrom: '2000-01-01',
            validTo: null,
          },
        },
      ],
    });
    const withHoliday = financeReportsFor(rulesOf('IL'), [], [2028], { holidays });
    expect(withHoliday[0]?.dueOn).toBe('2028-01-18');
  });

  it('applies to every state, county and local office, filed with the State Board of Elections', () => {
    for (const rule of rulesOf('IL')) {
      expect(rule.appliesTo).toEqual({ levels: ['state', 'county', 'local'], officeTypeIds: null });
      expect(rule.agencyName).toBe('Illinois State Board of Elections');
    }
  });
});

describe('Arizona', () => {
  it('files a statewide candidate quarterly every year and a legislative one quarterly in even years', () => {
    const odd = dues('AZ', [], [2027]);
    expect(odd.map((r) => [r.ruleId, r.dueOn, r.periodEnd])).toEqual([
      ['az_leg_q4', '2027-01-15', '2026-12-31'],
      ['az_sw_q4', '2027-01-15', '2026-12-31'],
      ['az_sw_q1', '2027-04-15', '2027-03-31'],
      ['az_sw_q2', '2027-07-15', '2027-06-30'],
      ['az_sw_q3', '2027-10-15', '2027-09-30'],
    ]);
    const even = dues('AZ', [], [2028]).filter((r) => r.ruleId.startsWith('az_leg_'));
    expect(even.map((r) => [r.name, r.dueOn, r.periodEnd])).toEqual([
      ['Cumulative Report', '2028-01-15', '2027-12-31'],
      ['1st Quarter Report', '2028-04-15', '2028-03-31'],
      ['2nd Quarter Report', '2028-07-15', '2028-06-30'],
      ['3rd Quarter Report', '2028-10-15', '2028-09-30'],
    ]);
  });

  it('files a post-primary report fifteen days after a primary, complete through it', () => {
    const reports = dues('AZ', [{ date: '2028-08-04', kind: 'primary' }], []);
    expect(reports.map((r) => [r.ruleId, r.dueOn, r.periodEnd])).toEqual([
      ['az_leg_post_primary', '2028-08-19', '2028-08-04'],
      ['az_sw_post_primary', '2028-08-19', '2028-08-04'],
    ]);
  });
});
