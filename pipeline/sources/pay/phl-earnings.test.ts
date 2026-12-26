import { describe, expect, it } from 'vitest';
import {
  PHL_CARTO_SQL_BASE,
  PHL_ELECTED_TITLES,
  PhlEarningsError,
  parsePhlGroupedEarningsJson,
  phlGroupedEarningsUrl,
  toPhlRegisterRecords,
} from './phl-earnings.ts';

const MASKED_PHL_RESPONSE = {
  rows: [
    // Older quarter Q2 should be superseded by Q3 for calendar_year 2026.
    { title: 'MAYOR', base_salary: 280000, calendar_year: '2026', quarter: 2, row_count: 1 },
    { title: 'MAYOR', base_salary: 288555, calendar_year: '2026', quarter: 3, row_count: 1 },
    {
      title: 'COUNCIL MEMBER',
      base_salary: 171384,
      calendar_year: '2026',
      quarter: 3,
      row_count: 14,
    },
    {
      title: 'CITY COMMISSIONER',
      base_salary: 171384,
      calendar_year: '2026',
      quarter: 3,
      row_count: 3,
    },
    {
      title: 'DEPUTY CITY COMMISSIONER',
      base_salary: 140000,
      calendar_year: '2026',
      quarter: 3,
      row_count: 4,
    },
    {
      title: 'REGISTER OF WILLS',
      base_salary: 171384,
      calendar_year: '2026',
      quarter: 3,
      row_count: 1,
    },
    { title: 'SHERIFF', base_salary: 171384, calendar_year: '2026', quarter: 3, row_count: 1 },
    {
      title: 'DISTRICT ATTORNEY',
      base_salary: 233916,
      calendar_year: '2026',
      quarter: 3,
      row_count: 1,
    },
  ],
};

describe('Philadelphia Carto grouped earnings reader', () => {
  it('builds a grouped SQL query URL with no employee-identifying columns', () => {
    const url = phlGroupedEarningsUrl(2026);
    expect(url.startsWith(`${PHL_CARTO_SQL_BASE}?q=`)).toBe(true);
    const decoded = decodeURIComponent(url);
    expect(decoded).toContain('GROUP BY');
    expect(decoded).toContain("calendar_year = '2026'");
    expect(decoded.toLowerCase()).not.toContain('first_name');
    expect(decoded.toLowerCase()).not.toContain('last_name');
  });

  it('keeps the latest quarter per year, excludes deputy staff, and converts to RegisterRecords', () => {
    const parsed = parsePhlGroupedEarningsJson(MASKED_PHL_RESPONSE);
    expect(parsed).toHaveLength(6);
    expect(parsed.every((r) => r.quarter === 3)).toBe(true);
    expect(parsed.find((r) => r.position === 'MAYOR')?.annualSalaryCents).toBe(28_855_500);
    expect(parsed.find((r) => r.position === 'DISTRICT ATTORNEY')?.annualSalaryCents).toBe(
      23_391_600,
    );
    expect(parsed.some((r) => r.position.includes('DEPUTY'))).toBe(false);

    const records = toPhlRegisterRecords(parsed);
    expect(records).toHaveLength(6);
    expect(records[0]).toMatchObject({
      year: 2026,
      unit: { name: 'Philadelphia', county: 'Philadelphia', kind: 'city' },
      rate: { kind: 'salary', period: 'year' },
    });
    expect(PHL_ELECTED_TITLES).toHaveLength(6);
  });

  it('refuses responses containing unexpected PII columns', () => {
    expect(() =>
      parsePhlGroupedEarningsJson({
        rows: [
          {
            first_name: 'Jane',
            title: 'MAYOR',
            base_salary: 288555,
            calendar_year: '2026',
            quarter: 3,
          },
        ],
      }),
    ).toThrow(PhlEarningsError);
  });
});
