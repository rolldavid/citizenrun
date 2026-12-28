import { LOADER_SCHEMA_REVISION } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  CIVIC_ID_TABLE,
  DEFERRED_FILES,
  FULL_FILES,
  MATCH_FILES,
  ROW_SCHEMAS,
  STAGED_FILES_REVISION,
  isFullFile,
  needsMatch,
} from './tables.ts';

describe('the staged files', () => {
  it('stage forms after search_synonyms and filings after forms, before the writer may emit them', () => {
    expect(STAGED_FILES_REVISION).toBe(Math.max(LOADER_SCHEMA_REVISION, 4));
    expect(FULL_FILES).toEqual([
      'jurisdictions',
      'districts',
      'district_registrations',
      'district_fallbacks',
      'offices',
      'office_powers',
      'elections',
      'filing_tracks',
      'results',
      'people',
      'person_aliases',
      'given_name_aliases',
      'officeholders',
      'power_phrases',
      'search_synonyms',
      'forms',
      'filings',
      'parties',
      'elector_contests',
      'finance_report_deadlines',
      'campaign_links',
      'legislative_committees',
      'committee_memberships',
      'office_pay_years',
      'contact_points',
      'person_facts',
      'office_past_terms',
      'person_merges',
    ]);
    expect(isFullFile('forms')).toBe(true);
    expect(isFullFile('filings')).toBe(true);
    expect(CIVIC_ID_TABLE.forms).toBe('forms');
    expect(ROW_SCHEMAS.forms).toBeDefined();
  });

  it('stage filings keyed by the candidacy their key would create, and defer no file', () => {
    expect(CIVIC_ID_TABLE.filings).toBe('candidacies');
    expect(ROW_SCHEMAS.filings.safeParse({ source_key: 'x' }).success).toBe(false);
    expect([...DEFERRED_FILES]).toEqual([]);
    expect([...MATCH_FILES]).toEqual(['filings', 'results', 'filing_sources']);
    expect(needsMatch({ files: [{ name: 'filings' }] })).toBe(true);
    expect(needsMatch({ files: [{ name: 'results' }] })).toBe(true);
    expect(needsMatch({ files: [{ name: 'offices' }] })).toBe(false);
  });

  it('stage the parties file after the forms, keyed by the party key', () => {
    expect(isFullFile('parties')).toBe(true);
    expect(CIVIC_ID_TABLE.parties).toBeNull();
    expect(ROW_SCHEMAS.parties.safeParse({ source_key: 'x_party', key: 'y_party' }).success).toBe(
      false,
    );
  });

  it('stage the registrations right after the districts, keyed by their source key', () => {
    expect(isFullFile('district_registrations')).toBe(true);
    expect(FULL_FILES.indexOf('district_registrations')).toBe(FULL_FILES.indexOf('districts') + 1);
    expect(CIVIC_ID_TABLE.district_registrations).toBe('district_registrations');
    const row = {
      source_key: 'tiger:county:99001|2026-11-03|eavs',
      district_key: 'tiger:county:99001',
      as_of: '2026-11-03',
      registered: 100,
      active: 90,
      basis: 'eavs',
      source_url: 'https://example.test/fixture-registration',
      quote: null,
      checked_at: '2027-01-15T05:00:00.000Z',
    };
    expect(ROW_SCHEMAS.district_registrations.safeParse(row).success).toBe(true);
    expect(ROW_SCHEMAS.district_registrations.safeParse({ ...row, active: 101 }).success).toBe(
      false,
    );
  });

  it('stage the pay years after the offices, keyed by office, year and period', () => {
    expect(isFullFile('office_pay_years')).toBe(true);
    expect(FULL_FILES.indexOf('office_pay_years')).toBeGreaterThan(FULL_FILES.indexOf('offices'));
    expect(CIVIC_ID_TABLE.office_pay_years).toBeNull();
    const row = {
      source_key: 'fixture-office|2018|year',
      office_key: 'fixture-office',
      year: 2018,
      period: 'year',
      amount_cents: 1_250_000,
      basis: 'register',
      source_url: 'https://example.test/fixture-pay-register',
      quote: 'Fixture Office 2018 12,500.00',
      checked_at: '2027-01-15T05:00:00.000Z',
    };
    expect(ROW_SCHEMAS.office_pay_years.safeParse(row).success).toBe(true);
    expect(ROW_SCHEMAS.office_pay_years.safeParse({ ...row, amount_cents: -1 }).success).toBe(
      false,
    );
  });

  it('stage the elector contests last, keyed by their source key', () => {
    expect(isFullFile('elector_contests')).toBe(true);
    expect(CIVIC_ID_TABLE.elector_contests).toBe('elector_contests');
    expect(
      ROW_SCHEMAS.elector_contests.safeParse({ source_key: 'x', unit: 'district 2' }).success,
    ).toBe(false);
  });
});
