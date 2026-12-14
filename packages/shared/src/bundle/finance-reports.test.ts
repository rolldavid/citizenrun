import { describe, expect, it } from 'vitest';
import { BFinanceReportDeadlineSchema, financeReportSourceKey } from './finance-reports.ts';
import { FILE_FIRST_REVISION, filesOfRevision } from './manifest.ts';

const ELECTION_ROW = {
  source_key: 'ZZ|state|2026-11-03|general|zz_pre_general|2026-10-26',
  state: 'ZZ',
  level: 'state',
  office_type_ids: null,
  election_date: '2026-11-03',
  election_kind: 'general',
  rule_id: 'zz_pre_general',
  name: 'Fixture pre-general report',
  due_on: '2026-10-26',
  period_start: '2026-07-01',
  period_end: '2026-10-21',
  filed_with: 'state_agency',
  agency_name: 'Fixture Ethics Board',
  citation: 'Fixture Code 1-2-3',
  source_url: 'https://example.test/fixture-statute',
  quote: 'The pre-general report is due eight days before the election.',
  calendar_source_url: 'https://example.test/fixture-calendar',
  calendar_agrees: true,
  checked_at: '2026-11-16T03:00:00.000Z',
  field_meta: {},
};

const CALENDAR_ROW = {
  ...ELECTION_ROW,
  source_key: 'ZZ|federal|cal|none|zz_year_end|2027-01-31',
  level: 'federal',
  office_type_ids: ['us-house', 'us-senate'],
  election_date: null,
  election_kind: null,
  rule_id: 'zz_year_end',
  name: 'Fixture year-end report',
  due_on: '2027-01-31',
  period_start: null,
  period_end: '2026-12-31',
  filed_with: 'fec',
  calendar_source_url: null,
  calendar_agrees: null,
};

const parses = (row: unknown): boolean => BFinanceReportDeadlineSchema.safeParse(row).success;

describe('B-finance_report_deadlines', () => {
  it('accepts an election report and a calendar report', () => {
    expect(parses(ELECTION_ROW)).toBe(true);
    expect(parses(CALENDAR_ROW)).toBe(true);
  });

  it('refuses an http URL', () => {
    expect(parses({ ...ELECTION_ROW, source_url: 'http://example.test/fixture-statute' })).toBe(
      false,
    );
    expect(
      parses({ ...ELECTION_ROW, calendar_source_url: 'http://example.test/fixture-calendar' }),
    ).toBe(false);
  });

  it('refuses an email-shaped URL', () => {
    expect(parses({ ...ELECTION_ROW, source_url: 'mailto:clerk@example.test' })).toBe(false);
    expect(parses({ ...ELECTION_ROW, source_url: 'https://example.test/clerk@example.test' })).toBe(
      false,
    );
  });

  it('refuses an unknown level or filing place', () => {
    expect(parses({ ...ELECTION_ROW, level: 'special' })).toBe(false);
    expect(parses({ ...ELECTION_ROW, filed_with: 'party' })).toBe(false);
  });

  it('refuses a federal row under US, an unknown field and a malformed rule id', () => {
    expect(
      parses({
        ...CALENDAR_ROW,
        state: 'US',
        source_key: 'US|federal|cal|none|zz_year_end|2027-01-31',
      }),
    ).toBe(false);
    expect(parses({ ...ELECTION_ROW, extra: 'x' })).toBe(false);
    expect(
      parses({
        ...ELECTION_ROW,
        rule_id: 'Zz',
        source_key: 'ZZ|state|2026-11-03|general|Zz|2026-10-26',
      }),
    ).toBe(false);
  });

  it('keeps the election date and kind null together', () => {
    expect(parses({ ...ELECTION_ROW, election_kind: null })).toBe(false);
    expect(parses({ ...CALENDAR_ROW, election_kind: 'general' })).toBe(false);
  });

  it('refuses a period that ends before it starts, and a comparison with no calendar', () => {
    expect(parses({ ...ELECTION_ROW, period_start: '2026-10-22' })).toBe(false);
    expect(parses({ ...ELECTION_ROW, calendar_source_url: null })).toBe(false);
    expect(parses({ ...ELECTION_ROW, calendar_source_url: null, calendar_agrees: null })).toBe(
      true,
    );
  });

  it('requires the source key the row composes', () => {
    expect(
      financeReportSourceKey(ELECTION_ROW as Parameters<typeof financeReportSourceKey>[0]),
    ).toBe(ELECTION_ROW.source_key);
    expect(parses({ ...ELECTION_ROW, due_on: '2026-10-27' })).toBe(false);
  });

  it('first appears at revision 15', () => {
    expect(FILE_FIRST_REVISION.finance_report_deadlines).toBe(15);
    expect(filesOfRevision(15)).toContain('finance_report_deadlines');
    expect(filesOfRevision(14)).not.toContain('finance_report_deadlines');
  });
});
