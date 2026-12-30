import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import {
  cachedPayInForce,
  CO_COUNTIES,
  DE_FY27,
  followsPaySchedule,
  MI_SALARY_ISSUE,
  MI_SOCC_2025,
  PA_LEGISLATURE,
  payForRules,
  payInForce,
  payPeriodFor,
  payStaleAfter,
  payWindowLines,
} from './appropriations.ts';
import {
  OHIO_EXECUTIVE_QUOTE,
  OHIO_EXECUTIVE_STATUTE,
  OHIO_LEGISLATURE_QUOTE,
  OHIO_LEGISLATURE_STATUTE,
  OHIO_LSC_GUIDEBOOK,
  ohioExecutiveSalary,
  ohioLegislatorSalary,
} from './ohio-statutory.ts';

describe('annual state pay columns on reused templates and bundles', () => {
  it('uses the published il period and no other year', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates', 'il', 'statewide.yaml'),
    );
    const rates = [...template.legislature, ...template.statewide].flatMap(({ pay }) =>
      pay && 'kind' in pay && pay.kind === 'salary' ? [pay] : [],
    );
    expect(rates).toHaveLength(8);
    for (const pay of rates) {
      expect(pay.period).toBe('year');
      expect(payForRules(pay.amount_cents, pay.source_url)).toBeNull();
      for (const [today, valid] of [
        ['2026-06-30', false],
        ['2026-07-01', true],
        ['2027-06-30', true],
        ['2027-07-01', false],
      ] as const) {
        expect(payInForce(pay.source_url, today), today).toBe(valid);
        expect(cachedPayInForce(pay, today, pay.amount_cents), today).toBe(valid);
      }
    }
  });

  it('steps Ohio legislative and statewide executive pay through 2027 and 2028 only', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates', 'oh', 'statewide.yaml'),
    );
    expect(followsPaySchedule(OHIO_LSC_GUIDEBOOK, OHIO_LEGISLATURE_STATUTE)).toBe(true);
    expect(template.legislature).toHaveLength(2);
    for (const chamber of template.legislature) {
      const pay = chamber.pay;
      const next = chamber.next_pay;
      expect(pay && 'kind' in pay ? pay.source_url : null).toBe(OHIO_LSC_GUIDEBOOK);
      expect(next?.source_url).toBe(OHIO_LEGISLATURE_STATUTE);
      if (!pay || !('kind' in pay) || !next) continue;
      expect(payForRules(pay.amount_cents, pay.source_url)).toBeNull();
      expect(payForRules(next.amount_cents, next.source_url)).toBeNull();
      for (const [today, valid] of [
        ['2025-12-31', false],
        ['2026-01-01', true],
        ['2026-12-31', true],
        ['2027-01-01', false],
      ] as const) {
        expect(payInForce(pay.source_url, today), today).toBe(valid);
        expect(cachedPayInForce(pay, today, pay.amount_cents), today).toBe(valid);
      }
      for (const [today, expected] of [
        ['2026-12-31', null],
        ['2027-01-02', 7_489_700],
        ['2027-12-31', 7_489_700],
        ['2028-01-02', 7_620_800],
        ['2028-12-31', 7_620_800],
        ['2029-01-01', null],
      ] as const) {
        expect(payInForce(next.source_url, today), today).toBe(expected !== null);
        expect(ohioLegislatorSalary(next.quote, today, chamber.office_type)?.amount ?? null).toBe(
          expected,
        );
        expect(
          cachedPayInForce(next, today, expected ?? 7_489_700, chamber.office_type),
          today,
        ).toBe(expected !== null);
      }
      // Reject mismatched calendar years and non-legislative office types on cached rows.
      expect(cachedPayInForce(next, '2027-01-02', 7_620_800, chamber.office_type)).toBe(false);
      expect(cachedPayInForce(next, '2028-01-02', 7_489_700, chamber.office_type)).toBe(false);
      expect(cachedPayInForce(next, '2027-01-02', 7_489_700, 'governor')).toBe(false);
      expect(ohioLegislatorSalary(OHIO_LEGISLATURE_QUOTE.slice(0, 120), '2027-01-02')).toBeNull();
    }

    const executives = template.statewide.filter(
      (entry) => entry.pay !== null && 'kind' in entry.pay && entry.pay.kind === 'salary',
    );
    expect(executives).toHaveLength(6);
    const shortLegacyQuote = OHIO_EXECUTIVE_QUOTE.slice(0, OHIO_EXECUTIVE_QUOTE.indexOf(' (5)'));
    for (const entry of executives) {
      const pay = entry.pay;
      if (!pay || !('kind' in pay)) continue;
      expect(pay.source_url).toBe(OHIO_EXECUTIVE_STATUTE);
      expect(payForRules(pay.amount_cents, pay.source_url)).toBeNull();
      const gov = entry.key === 'governor';
      const byYear = [
        ['2025-12-31', null],
        ['2026-01-01', gov ? 18_020_300 : 13_312_100],
        ['2026-12-31', gov ? 18_020_300 : 13_312_100],
        ['2027-01-02', gov ? 18_335_700 : 13_545_000],
        ['2027-12-31', gov ? 18_335_700 : 13_545_000],
        ['2028-01-02', gov ? 18_656_500 : 13_782_100],
        ['2028-12-31', gov ? 18_656_500 : 13_782_100],
        ['2029-01-01', null],
      ] as const;
      for (const [today, expected] of byYear) {
        expect(payInForce(pay.source_url, today), `${entry.key} ${today}`).toBe(expected !== null);
        expect(
          ohioExecutiveSalary(pay.quote, today, entry.office_type, entry.key)?.amount ?? null,
          `${entry.key} ${today}`,
        ).toBe(expected);
        expect(
          cachedPayInForce(pay, today, expected ?? pay.amount_cents, entry.office_type),
          `${entry.key} ${today}`,
        ).toBe(expected !== null);
      }
      // Reject stale 2026 amounts in 2027 and legacy short quotes past 2026.
      expect(cachedPayInForce(pay, '2027-01-02', pay.amount_cents, entry.office_type)).toBe(false);
      expect(
        cachedPayInForce(
          { source_url: OHIO_EXECUTIVE_STATUTE, quote: shortLegacyQuote },
          '2026-12-31',
          pay.amount_cents,
          entry.office_type,
        ),
      ).toBe(true);
      expect(
        cachedPayInForce(
          { source_url: OHIO_EXECUTIVE_STATUTE, quote: shortLegacyQuote },
          '2027-01-02',
          gov ? 18_335_700 : 13_545_000,
          entry.office_type,
        ),
      ).toBe(false);
    }
  });

  it('splits look-again dates from statutory ends and carries late-publishing schedules forward', () => {
    // Late publisher: strict check expires after through, carry-forward preserves rate with its covered period.
    expect(payInForce(MI_SALARY_ISSUE, '2027-10-01')).toBe(false);
    expect(payInForce(MI_SALARY_ISSUE, '2027-10-01', undefined, { allowCarryForward: true })).toBe(
      true,
    );
    expect(payStaleAfter(MI_SALARY_ISSUE, '2027-09-30')).toBeNull();
    expect(payStaleAfter(MI_SALARY_ISSUE, '2027-10-01')).toEqual({
      coveredFrom: '2026-10-01',
      coveredThrough: '2027-09-30',
    });

    // Ongoing statutes (no statutory end date) remain in force in 2028 while still carrying a lookOn review date.
    const okUrl = 'https://oklegislature.gov/OK_Statutes/CompleteTitles/os20.pdf#page=656';
    expect(payInForce(okUrl, '2028-01-01')).toBe(true);
    expect(payPeriodFor(okUrl)?.lookOn).toBe('2027-06-15');
    expect(payInForce(CO_COUNTIES, '2028-06-01')).toBe(true);

    // New statewide pay schedules for PA, DE, MI.
    expect(payInForce(PA_LEGISLATURE, '2027-01-15')).toBe(true);
    expect(payInForce(DE_FY27, '2027-01-15')).toBe(true);
    expect(
      followsPaySchedule(
        'https://www.legislature.mi.gov/documents/2025-2026/michiganmanual/2025-MM-P0129-p0137.pdf',
        MI_SOCC_2025,
      ),
    ).toBe(true);

    // Ops report lists upcoming and overdue look-again windows.
    const lines = payWindowLines('2027-05-01', 60);
    expect(lines.some((l) => l.includes('#### Pay schedules due for review'))).toBe(true);
    expect(lines.some((l) => l.includes(okUrl))).toBe(true);
  });

  it('holds 2026 pay figures across early January 2027 when no 2027 schedule is published yet', () => {
    const ksLcc =
      'https://www.ksrevisor.gov/docs/LCC_Packet20260817/Item%201%20PROPOSED%20MINUTES%20July%2030,%202026.pdf';
    expect(payInForce(ksLcc, '2027-01-01')).toBe(true);
    expect(payInForce(ksLcc, '2027-01-19')).toBe(true);
    expect(payInForce(ksLcc, '2027-04-01')).toBe(false);

    // Cached Ohio 2027 old-schedule county auditor rate stays valid through March 7 and stops March 8.
    const ohAuditorMeta = {
      source_url: 'https://codes.ohio.gov/ohio-revised-code/section-325.18/12-27-2018',
      rule_citation:
        'Ohio county base 2027, regular terms only, excluding supplements. R.C. 325.03, 325.18(B) (2018)',
      quote: null,
    };
    expect(cachedPayInForce(ohAuditorMeta, '2027-01-01', 7_978_300, 'county-clerk')).toBe(true);
    expect(cachedPayInForce(ohAuditorMeta, '2027-03-07', 7_978_300, 'county-clerk')).toBe(true);
    expect(cachedPayInForce(ohAuditorMeta, '2027-03-08', 7_978_300, 'county-clerk')).toBe(false);
  });

  it('ends statutory Nevada and Idaho salaries on January 3, 2027 and never carries DC emergency pay past March 16', () => {
    const idExecUrl =
      'https://legislature.idaho.gov/statutesrules/idstat/Title59/T59CH5/SECT59-501/';
    expect(payInForce(idExecUrl, '2027-01-03')).toBe(true);
    expect(payInForce(idExecUrl, '2027-01-04')).toBe(false);
    expect(payInForce(idExecUrl, '2027-01-04', undefined, { allowCarryForward: true })).toBe(false);
    expect(payStaleAfter(idExecUrl, '2027-01-04')).toBeNull();

    for (const nvUrl of [
      'https://www.leg.state.nv.us/NRS/NRS-002.html#NRS002Sec050-2',
      'https://www.leg.state.nv.us/NRS/NRS-003.html',
    ]) {
      expect(payInForce(nvUrl, '2027-01-03'), nvUrl).toBe(true);
      expect(payInForce(nvUrl, '2027-01-04'), nvUrl).toBe(false);
      expect(payInForce(nvUrl, '2027-01-04', undefined, { allowCarryForward: true }), nvUrl).toBe(
        false,
      );
      expect(payStaleAfter(nvUrl, '2027-01-04'), nvUrl).toBeNull();
    }

    for (const dcUrl of [
      'https://code.dccouncil.gov/us/dc/council/code/sections/1-611.09#a-1-2027',
      'https://code.dccouncil.gov/us/dc/council/code/sections/1-204.03#d-2027',
    ]) {
      expect(payInForce(dcUrl, '2027-03-16'), dcUrl).toBe(true);
      expect(payInForce(dcUrl, '2027-03-17'), dcUrl).toBe(false);
      expect(payInForce(dcUrl, '2027-03-17', undefined, { allowCarryForward: true }), dcUrl).toBe(
        false,
      );
      expect(payStaleAfter(dcUrl, '2027-03-17'), dcUrl).toBeNull();
    }
  });

  it('carries forward rolling annual schedules with their covered period without reviving superseded series entries', () => {
    const ksLcc =
      'https://www.ksrevisor.gov/docs/LCC_Packet20260817/Item%201%20PROPOSED%20MINUTES%20July%2030,%202026.pdf';
    const co2027 =
      'https://content.leg.colorado.gov/sites/default/files/2026-05/r26-190-update-legislator-and-statewide-elected-official-salary-information-on-ga-website-accessible_0.pdf';
    const ri2027 =
      'https://hr.ri.gov/documents/Pay%20Scales/500%20UF%20-%20effective%20January%201%2C%202027.pdf';
    const mdJudges = 'https://mgaleg.maryland.gov/2026RS/Chapters_noln/JR_2_sj0002f.pdf';

    for (const [url, afterDay, coveredFrom, coveredThrough] of [
      [ksLcc, '2027-04-01', '2026-07-30', '2026-12-31'],
      [mdJudges, '2027-07-01', '2026-07-01', '2027-06-30'],
      [co2027, '2028-01-01', '2027-01-01', '2027-12-31'],
      [ri2027, '2028-01-01', '2027-01-05', '2027-12-31'],
    ] as const) {
      expect(payInForce(url, afterDay), `${url} strict`).toBe(false);
      expect(
        payInForce(url, afterDay, undefined, { allowCarryForward: true }),
        `${url} carry`,
      ).toBe(true);
      expect(payStaleAfter(url, afterDay), `${url} stale`).toEqual({
        coveredFrom,
        coveredThrough,
      });
    }

    // Utah daily legislative rate carries forward past its hold window with covered period.
    const utDaily = 'https://le.utah.gov/interim/2026/pdf/00000488.pdf';
    expect(payInForce(utDaily, '2027-04-01', 'state-house')).toBe(false);
    expect(payInForce(utDaily, '2027-04-01', 'state-house', { allowCarryForward: true })).toBe(
      true,
    );
    expect(payStaleAfter(utDaily, '2027-04-01')).toEqual({
      coveredFrom: '2026-01-01',
      coveredThrough: '2026-12-31',
    });

    // Superseded series predecessor (RI 2026) never carries past RI 2027 start.
    const ri2026 =
      'https://hr.ri.gov/documents/Pay%20Scales/500%20UF%20-%20effective%20July%201%2C%202026.pdf';
    expect(payInForce(ri2026, '2027-01-05', undefined, { allowCarryForward: true })).toBe(false);
  });

  it('switches Connecticut statewide salaries cleanly on January 6, 2027', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates', 'ct', 'statewide.yaml'),
    );
    const currentUrl = 'https://www.cga.ct.gov/current/pub/chap_872.htm';
    const nextUrl = 'https://www.cga.ct.gov/2026/sup/chap_872.htm';
    expect(followsPaySchedule(currentUrl, nextUrl)).toBe(true);

    const officers = template.statewide.filter((entry) => entry.next_pay !== undefined);
    expect(officers).toHaveLength(6);
    for (const entry of officers) {
      const pay = entry.pay;
      const next = entry.next_pay;
      expect(pay && 'kind' in pay ? pay.source_url : null).toBe(currentUrl);
      expect(next?.source_url).toBe(nextUrl);
      expect(next?.amount_cents).toBe(entry.key === 'governor' ? 24_893_600 : 20_805_900);
      expect(payInForce(currentUrl, '2027-01-05')).toBe(true);
      expect(payInForce(currentUrl, '2027-01-06')).toBe(false);
      expect(payInForce(currentUrl, '2027-01-06', undefined, { allowCarryForward: true })).toBe(
        false,
      );
      expect(payInForce(nextUrl, '2027-01-05')).toBe(false);
      expect(payInForce(nextUrl, '2027-01-06')).toBe(true);
    }
  });
});
