import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { toDayNumber } from '../dates.ts';
import type { Citation, ElectionKind } from '../types.ts';
import usJson from './__fixtures__/us-2026.json' with { type: 'json' };
import {
  checkFinanceFixture,
  FINANCE_RULE_ID,
  federalFinanceRules,
  financeReportsFor,
} from './index.ts';
import type { FinanceCalendarFixture } from './types.ts';

const KINDS: readonly ElectionKind[] = [
  'primary',
  'general',
  'primary_runoff',
  'general_runoff',
  'special',
];

const fixture = usJson as FinanceCalendarFixture;

function isIsoDate(d: string): boolean {
  try {
    toDayNumber(d);
    return true;
  } catch {
    return false;
  }
}

function expectGrounded(citation: Citation): void {
  expect(citation.citation).toMatch(/^52 U\.S\.C\. 30104\(a\)\(\d+\)/);
  const parsed = parseSafeUrl(citation.sourceUrl, SOURCE_URL_MAX);
  expect(parsed?.domain).toBe('uscode.house.gov');
  expect(citation.sourceUrl.startsWith('https://')).toBe(true);
  expect(citation.quote.trim().length).toBeGreaterThan(40);
  expect(isIsoDate(citation.validFrom)).toBe(true);
  expect(citation.validFrom < '2026-01-01').toBe(true);
  expect(citation.validTo).toBeNull();
}

describe('the FEC 2026 fixture', () => {
  it('records each page it was read from', () => {
    expect(fixture.jurisdiction).toBe('US');
    expect(fixture.cycle).toBe(2026);
    expect(fixture.calendar).toBe('read');
    expect(fixture.sources.map((s) => s.id).sort()).toEqual([
      'pre_election',
      'pre_post_general',
      'quarterly',
      'statute',
    ]);
    for (const source of fixture.sources) {
      expect(source.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(isIsoDate(source.retrievedOn)).toBe(true);
      const host = parseSafeUrl(source.url, SOURCE_URL_MAX)?.domain;
      expect(['fec.gov', 'uscode.house.gov']).toContain(host);
    }
    const ids = new Set(fixture.sources.map((s) => s.id));
    for (const row of fixture.reports) {
      expect(ids.has(row.source)).toBe(true);
      expect(isIsoDate(row.dueOn)).toBe(true);
      if (row.election !== null) {
        expect(KINDS).toContain(row.election.kind);
        expect(isIsoDate(row.election.date)).toBe(true);
      }
    }
  });

  it('holds the pre-election report of every listed primary, runoff and general, and the quarterlies', () => {
    const bySource = (id: string) => fixture.reports.filter((r) => r.source === id);
    expect(bySource('pre_election').length).toBeGreaterThanOrEqual(70);
    expect(bySource('quarterly').map((r) => r.label)).toEqual([
      'Year-End 2025',
      'April Quarterly',
      'July Quarterly',
      'October Quarterly',
      'Year-End 2026',
      'Pre-General',
      'Post-General',
    ]);
    expect(bySource('pre_post_general').map((r) => r.label)).toEqual([
      'Pre-General',
      'Post-General',
    ]);
    const kinds = new Set(bySource('pre_election').map((r) => r.election?.kind));
    expect([...kinds].sort()).toEqual(['general', 'general_runoff', 'primary', 'primary_runoff']);
  });

  it('every 2026 date is computed by the rules, or listed as a conflict', () => {
    expect(checkFinanceFixture(federalFinanceRules, fixture)).toEqual([]);
    const ruleIds = new Set(federalFinanceRules.map((r) => r.id));
    for (const conflict of fixture.conflicts) {
      expect(ruleIds.has(conflict.rule)).toBe(true);
    }
  });

  it('the weekend deadlines the FEC publishes are not moved', () => {
    // The Year-End 2025 report and the Tennessee pre-primary report fall on Saturdays.
    const yearEnd = fixture.reports.find((r) => r.label === 'Year-End 2025');
    expect(yearEnd?.dueOn).toBe('2026-01-31');
    const tennessee = fixture.reports.find((r) => r.state === 'TN');
    expect(tennessee?.dueOn).toBe('2026-07-25');
    expect(
      financeReportsFor(federalFinanceRules, [{ date: '2026-08-06', kind: 'primary' }], []).map(
        (r) => r.dueOn,
      ),
    ).toEqual(['2026-07-25']);
  });
});

describe('federalFinanceRules', () => {
  it('every rule has a well-formed id, covers House and Senate, and is filed with the FEC', () => {
    const ids = federalFinanceRules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of federalFinanceRules) {
      expect(rule.id).toMatch(FINANCE_RULE_ID);
      expect(rule.appliesTo).toEqual({
        levels: ['federal'],
        officeTypeIds: ['us-house', 'us-senate'],
      });
      expect(rule.filedWith).toBe('fec');
      expect(rule.agencyName).toBe('Federal Election Commission');
      expect(rule.weekend).toBe('none');
      expect(rule.name.length).toBeGreaterThan(0);
    }
  });

  it('every rule has a grounded citation', () => {
    for (const rule of federalFinanceRules) {
      expectGrounded(rule.citation);
      if (rule.waivedBy !== undefined) {
        expectGrounded(rule.waivedBy.citation);
        expect(rule.waivedBy.citation.quote).toContain('shall be waived');
      }
    }
    const quote = (id: string) => federalFinanceRules.find((r) => r.id === id)?.citation.quote;
    expect(quote('fec_pre_election')).toContain('no later than the 12th day before');
    expect(quote('fec_pre_election')).toContain('complete as of the 20th day before');
    expect(quote('fec_pre_general')).toBe(quote('fec_pre_election'));
    expect(quote('fec_post_general')).toContain(
      'no later than the 30th day after any general election',
    );
    expect(quote('fec_post_general')).toContain('complete as of the 20th day after');
    expect(quote('fec_april_quarterly_election_year')).toContain(
      'no later than the 15th day after the last day of each calendar quarter',
    );
    expect(quote('fec_year_end_other_year')).toContain('January 31 of the following calendar year');
    expect(quote('fec_48_hour_notice')).toContain('within 48 hours after the receipt');
  });

  it('the pre-election report applies to each election the candidate runs in, a primary included', () => {
    const pre = federalFinanceRules.find((r) => r.id === 'fec_pre_election');
    expect(pre?.electionKinds).toEqual(['primary', 'primary_runoff', 'general_runoff']);
    const preGeneral = federalFinanceRules.find((r) => r.id === 'fec_pre_general');
    expect(preGeneral?.electionKinds).toEqual(['general']);
  });

  it('gives a 2026 House or Senate candidate in Texas every report of the year', () => {
    const reports = financeReportsFor(
      federalFinanceRules,
      [
        { date: '2026-03-03', kind: 'primary' },
        { date: '2026-05-26', kind: 'primary_runoff' },
        { date: '2026-11-03', kind: 'general' },
      ],
      [2026],
    );
    expect(reports.map((r) => [r.dueOn, r.name, r.periodEnd])).toEqual([
      ['2026-01-31', 'Year-End', '2025-12-31'],
      ['2026-02-19', 'Pre-election report', '2026-02-11'],
      ['2026-04-15', 'April Quarterly', '2026-03-31'],
      ['2026-05-14', 'Pre-election report', '2026-05-06'],
      ['2026-07-15', 'July Quarterly', '2026-06-30'],
      ['2026-10-15', 'October Quarterly', '2026-09-30'],
      ['2026-10-22', 'Pre-General', '2026-10-14'],
      ['2026-12-03', 'Post-General', '2026-11-23'],
    ]);
    expect(reports.map((r) => r.citation.citation)).toContain('52 U.S.C. 30104(a)(2)(B)');
  });

  it('waives the July quarterly when a pre-primary report falls 5 to 15 days after the quarter', () => {
    // Arizona's 2026 primary is July 21; its pre-primary report is due July 9.
    const reports = financeReportsFor(
      federalFinanceRules,
      [{ date: '2026-07-21', kind: 'primary' }],
      [2026],
    );
    expect(reports.map((r) => r.name)).not.toContain('July Quarterly');
    expect(reports.map((r) => [r.dueOn, r.name])).toContainEqual([
      '2026-07-09',
      'Pre-election report',
    ]);
    expect(reports.map((r) => r.name)).toContain('April Quarterly');
  });

  it('uses (B) in a year with no regular federal election, with no waiver', () => {
    const reports = financeReportsFor(federalFinanceRules, [], [2027]);
    expect(reports.map((r) => [r.dueOn, r.name, r.citation.citation])).toEqual([
      ['2027-01-31', 'Year-End', '52 U.S.C. 30104(a)(2)(A)(iii)'],
      ['2027-04-15', 'April Quarterly', '52 U.S.C. 30104(a)(2)(B)'],
      ['2027-07-15', 'July Quarterly', '52 U.S.C. 30104(a)(2)(B)'],
      ['2027-10-15', 'October Quarterly', '52 U.S.C. 30104(a)(2)(B)'],
    ]);
    for (const rule of federalFinanceRules) {
      expect(rule.waivedBy === undefined).toBe(
        rule.citation.citation !== '52 U.S.C. 30104(a)(2)(A)(iii)',
      );
    }
  });

  it('names the 48-hour notices as a rule with no report row', () => {
    const notice = federalFinanceRules.find((r) => r.id === 'fec_48_hour_notice');
    expect(notice?.anchor).toBe('election');
    expect(notice?.dueOffsetDays).toBeNull();
    const reports = financeReportsFor(
      federalFinanceRules,
      [{ date: '2026-11-03', kind: 'general' }],
      [],
    );
    expect(reports.map((r) => r.ruleId)).not.toContain('fec_48_hour_notice');
  });

  it('leaves special elections to the dates the Commission sets', () => {
    expect(
      financeReportsFor(federalFinanceRules, [{ date: '2026-06-02', kind: 'special' }], []),
    ).toEqual([]);
  });
});
