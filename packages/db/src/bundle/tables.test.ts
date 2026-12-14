import { LOADER_SCHEMA_REVISION } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  CIVIC_ID_TABLE,
  FULL_FILES,
  ROW_SCHEMAS,
  STAGED_FILES_REVISION,
  isFullFile,
} from './tables.ts';

describe('the staged files', () => {
  it('stage forms after search_synonyms, one revision before the writer may emit them', () => {
    expect(STAGED_FILES_REVISION).toBe(Math.max(LOADER_SCHEMA_REVISION, 2));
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
      'parties',
      'elector_contests',
      'finance_report_deadlines',
      'campaign_links',
      'legislative_committees',
      'committee_memberships',
    ]);
    expect(isFullFile('forms')).toBe(true);
    expect(isFullFile('filings')).toBe(false);
    expect(CIVIC_ID_TABLE.forms).toBe('forms');
    expect(ROW_SCHEMAS.forms).toBeDefined();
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

  it('stage the elector contests last, keyed by their source key', () => {
    expect(isFullFile('elector_contests')).toBe(true);
    expect(CIVIC_ID_TABLE.elector_contests).toBe('elector_contests');
    expect(
      ROW_SCHEMAS.elector_contests.safeParse({ source_key: 'x', unit: 'district 2' }).success,
    ).toBe(false);
  });
});
