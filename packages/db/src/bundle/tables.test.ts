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
    ]);
    expect(isFullFile('forms')).toBe(true);
    expect(isFullFile('filings')).toBe(false);
    expect(CIVIC_ID_TABLE.forms).toBe('forms');
    expect(ROW_SCHEMAS.forms).toBeDefined();
  });
});
