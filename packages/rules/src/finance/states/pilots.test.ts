import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { toDayNumber } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import { laRules } from '../../states/la.ts';
import { ncRules } from '../../states/nc.ts';
import { txRules } from '../../states/tx.ts';
import { vaRules } from '../../states/va.ts';
import { waRules } from '../../states/wa.ts';
import type { ElectionKind } from '../../types.ts';
import la2026 from '../__fixtures__/la-2026.json' with { type: 'json' };
import nc2025 from '../__fixtures__/nc-2025.json' with { type: 'json' };
import nc2026 from '../__fixtures__/nc-2026.json' with { type: 'json' };
import tx2026 from '../__fixtures__/tx-2026.json' with { type: 'json' };
import tx2027 from '../__fixtures__/tx-2027.json' with { type: 'json' };
import va2026 from '../__fixtures__/va-2026.json' with { type: 'json' };
import wa2026 from '../__fixtures__/wa-2026.json' with { type: 'json' };
import {
  checkFinanceFixture,
  FINANCE_RULE_ID,
  financeReportsFor,
  financeRulesFor,
} from '../index.ts';
import type {
  FinanceCalendarFixture,
  FinanceComputeOptions,
  FinanceReportRule,
  Level,
} from '../types.ts';
import { FINANCE_RULES as LA } from './la.ts';
import { FINANCE_RULES as NC } from './nc.ts';
import { FINANCE_RULES as TX } from './tx.ts';
import { FINANCE_RULES as VA } from './va.ts';
import { FINANCE_RULES as WA } from './wa.ts';

type Pilot = {
  readonly state: string;
  readonly rules: readonly FinanceReportRule[] | null;
  readonly fixtures: readonly FinanceCalendarFixture[];
  readonly holidays: (year: number) => HolidayCalendar;
  /** The official code site each citation is read on. */
  readonly statuteHost: string;
  /** The agency site (or its document store) each calendar is read on. */
  readonly calendarHosts: readonly string[];
  /** The levels the statute covers; any other level has no rule. */
  readonly levels: readonly Level[];
};

const PILOTS: readonly Pilot[] = [
  {
    state: 'NC',
    rules: NC,
    fixtures: [nc2025 as FinanceCalendarFixture, nc2026 as FinanceCalendarFixture],
    holidays: (year) => ncRules.holidays(year),
    statuteHost: 'www.ncleg.gov',
    // The Board's PDFs are served from its document bucket, linked from www.ncsbe.gov.
    calendarHosts: ['www.ncsbe.gov', 's3.amazonaws.com'],
    levels: ['state', 'county', 'local'],
  },
  {
    state: 'WA',
    rules: WA,
    fixtures: [wa2026 as FinanceCalendarFixture],
    holidays: (year) => waRules.holidays(year),
    statuteHost: 'app.leg.wa.gov',
    calendarHosts: ['www.pdc.wa.gov'],
    levels: ['state', 'county', 'local'],
  },
  {
    state: 'TX',
    rules: TX,
    fixtures: [tx2026 as FinanceCalendarFixture, tx2027 as FinanceCalendarFixture],
    holidays: (year) => txRules.holidays(year),
    statuteHost: 'tcss.legis.texas.gov',
    calendarHosts: ['www.ethics.texas.gov'],
    levels: ['state', 'county', 'local'],
  },
  {
    state: 'LA',
    rules: LA,
    fixtures: [la2026 as FinanceCalendarFixture],
    holidays: (year) => laRules.holidays(year),
    statuteHost: 'legis.la.gov',
    calendarHosts: ['ethics.la.gov'],
    levels: ['state', 'county', 'local'],
  },
  {
    state: 'VA',
    rules: VA,
    fixtures: [va2026 as FinanceCalendarFixture],
    holidays: (year) => vaRules.holidays(year),
    statuteHost: 'law.lis.virginia.gov',
    calendarHosts: ['www.elections.virginia.gov'],
    levels: ['state', 'county', 'local'],
  },
];

const KINDS: readonly ElectionKind[] = [
  'primary',
  'general',
  'primary_runoff',
  'general_runoff',
  'special',
];

function isIsoDate(d: string): boolean {
  try {
    toDayNumber(d);
    return true;
  } catch {
    return false;
  }
}

function hostOf(url: string): string | null {
  return parseSafeUrl(url, SOURCE_URL_MAX) === null ? null : new URL(url).hostname;
}

function rulesOf(pilot: Pilot): readonly FinanceReportRule[] {
  if (pilot.rules === null) {
    throw new Error(`${pilot.state} has no finance rules`);
  }
  return pilot.rules;
}

function options(pilot: Pilot): FinanceComputeOptions {
  return { holidays: pilot.holidays };
}

function dueOf(
  rules: readonly FinanceReportRule[],
  election: { date: string; kind: ElectionKind },
  ruleId: string,
  opts: FinanceComputeOptions,
) {
  return financeReportsFor(rules, [election], [], opts).find((r) => r.ruleId === ruleId);
}

describe.each(PILOTS)('$state finance rules', (pilot) => {
  const rules = rulesOf(pilot);

  it('is the module financeRulesFor returns', () => {
    expect(financeRulesFor(pilot.state)).toBe(pilot.rules);
    expect(rules.length).toBeGreaterThan(0);
  });

  it('every rule has a well-formed, unique id and a state or local filer', () => {
    const ids = rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of rules) {
      expect(rule.id).toMatch(FINANCE_RULE_ID);
      expect(rule.id.startsWith(`${pilot.state.toLowerCase()}_`)).toBe(true);
      expect(rule.name.trim().length).toBeGreaterThan(0);
      expect(rule.filedWith).not.toBe('fec');
      expect(rule.agencyName?.trim().length ?? 0).toBeGreaterThan(0);
      for (const kind of rule.electionKinds) {
        expect(KINDS).toContain(kind);
      }
    }
  });

  it('every rule cites the statute on the official code site with a non-empty quote', () => {
    for (const rule of rules) {
      const citations = [rule.citation, ...(rule.waivedBy ? [rule.waivedBy.citation] : [])];
      for (const citation of citations) {
        expect(citation.citation.trim().length).toBeGreaterThan(0);
        expect(citation.quote.trim().length).toBeGreaterThan(20);
        expect(citation.sourceUrl.startsWith('https://')).toBe(true);
        expect(hostOf(citation.sourceUrl)).toBe(pilot.statuteHost);
        expect(isIsoDate(citation.validFrom)).toBe(true);
      }
    }
  });

  it('a rule that ends is followed the next day by the same report under the new law', () => {
    for (const rule of rules) {
      const { validTo } = rule.citation;
      if (validTo === null) {
        continue;
      }
      const next = rules.filter(
        (r) =>
          r.name === rule.name &&
          toDayNumber(r.citation.validFrom) === toDayNumber(validTo) + 1 &&
          r.citation.citation === rule.citation.citation,
      );
      expect(next).toHaveLength(1);
      expect(next[0]?.appliesTo).toEqual(rule.appliesTo);
    }
    for (const rule of rules) {
      expect(rule.waivedBy?.citation.validTo ?? null).toBeNull();
    }
  });

  it('a level the statute does not cover has no rule', () => {
    for (const rule of rules) {
      expect(rule.appliesTo.levels.length).toBeGreaterThan(0);
      for (const level of rule.appliesTo.levels) {
        expect(pilot.levels).toContain(level);
      }
      // Federal candidates file with the FEC (federalFinanceRules), never under a state module.
      expect(rule.appliesTo.levels).not.toContain('federal');
    }
    const covered = new Set(rules.flatMap((r) => r.appliesTo.levels));
    expect([...covered].sort()).toEqual([...pilot.levels].sort());
  });

  it('records each calendar with its URL, the date read and the body hash', () => {
    expect(pilot.fixtures.length).toBeGreaterThan(0);
    for (const fixture of pilot.fixtures) {
      expect(fixture.jurisdiction).toBe(pilot.state);
      expect(fixture.calendar).toBe('read');
      const ids = new Set(fixture.sources.map((s) => s.id));
      expect(ids.size).toBe(fixture.sources.length);
      expect(ids.has('statute')).toBe(true);
      for (const source of fixture.sources) {
        expect(source.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(isIsoDate(source.retrievedOn)).toBe(true);
        expect(source.url.startsWith('https://')).toBe(true);
        expect([pilot.statuteHost, ...pilot.calendarHosts]).toContain(hostOf(source.url));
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
      for (const entry of fixture.notModeled) {
        expect(isIsoDate(entry.dueOn)).toBe(true);
        expect(entry.reason.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('every fixture date is computed by the rules, or listed as a conflict', () => {
    for (const fixture of pilot.fixtures) {
      expect(checkFinanceFixture(rules, fixture, options(pilot))).toEqual([]);
    }
  });

  it('each conflict names a rule and a published row, and records what the rule computes', () => {
    const ruleIds = new Set(rules.map((r) => r.id));
    for (const fixture of pilot.fixtures) {
      for (const conflict of fixture.conflicts) {
        expect(ruleIds.has(conflict.rule)).toBe(true);
        const row = fixture.reports.find(
          (r) => r.rule === conflict.rule && r.label === conflict.label,
        );
        expect(row?.dueOn).toBe(conflict.published);
        expect(conflict.computed).not.toBe(conflict.published);
        const computed =
          row?.election == null
            ? financeReportsFor(rules, [], [Number(conflict.published.slice(0, 4))], options(pilot))
                .filter((r) => r.ruleId === conflict.rule)
                .map((r) => r.dueOn)
            : [dueOf(rules, row.election, conflict.rule, options(pilot))?.dueOn ?? null];
        expect(computed).toContain(conflict.computed);
      }
    }
  });
});

describe('North Carolina', () => {
  const rules = rulesOf(PILOTS[0] as Pilot);
  const opts = options(PILOTS[0] as Pilot);

  it('dates the first and third quarterly reports from the primary and the general', () => {
    const reports = financeReportsFor(
      rules.filter((r) => r.id.endsWith('_state')),
      [
        { date: '2026-03-03', kind: 'primary' },
        { date: '2026-11-03', kind: 'general' },
      ],
      [2026],
      opts,
    );
    expect(reports.map((r) => [r.ruleId, r.dueOn, r.periodEnd])).toEqual([
      ['nc_first_quarter_state', '2026-02-23', '2026-02-14'],
      ['nc_third_quarter_state', '2026-10-26', '2026-10-17'],
    ]);
    expect(reports.every((r) => r.filedWith === 'state_agency')).toBe(true);
  });

  it('county candidates file the same reports with the county board', () => {
    const county = rules.filter((r) => r.id.endsWith('_county'));
    expect(county.map((r) => r.id)).toEqual(['nc_first_quarter_county', 'nc_third_quarter_county']);
    for (const rule of county) {
      expect(rule.filedWith).toBe('local_filing_officer');
      expect(rule.appliesTo).toEqual({ levels: ['county'], officeTypeIds: null });
    }
  });

  it('a city holding a primary files the 35-day report before the primary only', () => {
    const withPrimary = financeReportsFor(
      rules,
      [
        { date: '2025-09-09', kind: 'primary' },
        { date: '2025-11-04', kind: 'general' },
      ],
      [],
      opts,
    ).filter((r) => r.name === 'Thirty-five-day Report');
    expect(withPrimary.map((r) => [r.ruleId, r.dueOn])).toEqual([
      ['nc_municipal_35_day_primary', '2025-08-05'],
    ]);
    const noPrimary = financeReportsFor(
      rules,
      [{ date: '2025-11-04', kind: 'general' }],
      [],
      opts,
    ).filter((r) => r.name === 'Thirty-five-day Report');
    expect(noPrimary.map((r) => [r.ruleId, r.dueOn])).toEqual([
      ['nc_municipal_35_day_election', '2025-09-30'],
    ]);
  });

  it('a Saturday deadline moves past the Labor Day holiday', () => {
    expect(
      dueOf(rules, { date: '2025-09-09', kind: 'primary' }, 'nc_municipal_pre_primary', opts)
        ?.dueOn,
    ).toBe('2025-09-02');
  });

  it('the municipal schedule applies to city offices only', () => {
    for (const rule of rules.filter((r) => r.id.startsWith('nc_municipal_'))) {
      expect(rule.appliesTo).toEqual({
        levels: ['local'],
        officeTypeIds: ['mayor', 'city-council', 'city-officer'],
      });
      expect(rule.filedWith).toBe('local_filing_officer');
    }
  });
});

describe('Washington', () => {
  it('every candidate files the 21-day and 7-day reports with the PDC, special elections included', () => {
    const rules = rulesOf(PILOTS[1] as Pilot);
    const reports = financeReportsFor(rules, [{ date: '2027-02-09', kind: 'special' }], []);
    expect(reports.map((r) => [r.ruleId, r.dueOn, r.periodEnd])).toEqual([
      ['wa_21_day_pre_election', '2027-01-19', '2027-01-18'],
      ['wa_7_day_pre_election', '2027-02-02', '2027-02-01'],
    ]);
    expect(rules.every((r) => r.filedWith === 'state_agency' && r.weekend === 'none')).toBe(true);
  });
});

describe('Texas', () => {
  const pilot = PILOTS[2] as Pilot;
  const rules = rulesOf(pilot);

  it('each report is filed with the authority that takes the treasurer appointment', () => {
    const byFiler = (suffix: string) => rules.filter((r) => r.id.endsWith(`_${suffix}`));
    expect(byFiler('tec').every((r) => r.filedWith === 'state_agency')).toBe(true);
    expect(byFiler('county').every((r) => r.filedWith === 'local_filing_officer')).toBe(true);
    expect(byFiler('local').every((r) => r.filedWith === 'local_filing_officer')).toBe(true);
    for (const rule of byFiler('county')) {
      expect(rule.appliesTo.officeTypeIds).not.toContain('trial-judge');
      expect(rule.appliesTo.officeTypeIds).not.toContain('district-attorney');
    }
  });

  it('a May uniform-date city election and its runoff get the 30th-day, 8th-day and runoff reports', () => {
    const reports = financeReportsFor(
      rules.filter((r) => r.id.endsWith('_local')),
      [
        { date: '2027-05-01', kind: 'general' },
        { date: '2027-06-12', kind: 'general_runoff' },
      ],
      [],
      options(pilot),
    );
    expect(reports.map((r) => [r.name, r.dueOn, r.periodEnd])).toEqual([
      ['30th day before election report', '2027-04-01', '2027-03-22'],
      ['8th day before election report', '2027-04-23', '2027-04-21'],
      ['Runoff report', '2027-06-04', '2027-06-02'],
    ]);
  });
});

describe('Louisiana', () => {
  const pilot = PILOTS[3] as Pilot;
  const rules = rulesOf(pilot);

  it('the 180th-day and 90th-day reports are for statewide major offices only', () => {
    for (const id of ['la_180_day_primary', 'la_90_day_primary']) {
      const rule = rules.find((r) => r.id === id);
      expect(rule?.appliesTo.levels).toEqual(['state']);
      expect(rule?.appliesTo.officeTypeIds).toContain('governor');
      expect(rule?.appliesTo.officeTypeIds).not.toContain('utility-commission');
    }
  });

  it('the annual report is due by February 15 through 2026 and by March 15 from 2027', () => {
    const annual = (year: number) =>
      financeReportsFor(rules, [], [year], options(pilot)).map((r) => [r.dueOn, r.periodEnd]);
    expect(annual(2026)).toEqual([['2026-02-18', '2025-12-31']]);
    expect(annual(2027)).toEqual([['2027-03-15', '2026-12-31']]);
  });

  it('a parish office in the fall open primary files 30-P, 10-P, 10-G and 40-G', () => {
    const reports = financeReportsFor(
      rules.filter((r) => r.appliesTo.levels.includes('county') && r.anchor === 'election'),
      [
        { date: '2027-10-09', kind: 'primary' },
        { date: '2027-11-20', kind: 'general' },
      ],
      [],
      options(pilot),
    );
    expect(reports.map((r) => [r.ruleId, r.dueOn])).toEqual([
      ['la_30_day_primary', '2027-09-09'],
      ['la_10_day_primary', '2027-09-29'],
      ['la_10_day_general', '2027-11-10'],
      ['la_40_day_post_general', '2027-12-30'],
    ]);
  });
});

describe('Virginia', () => {
  const pilot = PILOTS[4] as Pilot;
  const rules = rulesOf(pilot);

  it('the House of Delegates files the election-year reports in odd years only', () => {
    const house = rules.filter((r) => r.id.endsWith('_house'));
    expect(financeReportsFor(house, [], [2026], options(pilot))).toEqual([]);
    expect(
      financeReportsFor(house, [], [2027], options(pilot)).map((r) => [r.dueOn, r.periodEnd]),
    ).toEqual([
      ['2027-04-15', '2027-03-31'],
      ['2027-09-15', '2027-08-31'],
      ['2027-10-15', '2027-09-30'],
    ]);
  });

  it('a January 15 that falls on a Saturday moves to the next business day', () => {
    const reports = financeReportsFor(rules, [], [2028], options(pilot));
    expect(reports.find((r) => r.ruleId === 'va_january_15')?.dueOn).toBe('2028-01-18');
  });
});
