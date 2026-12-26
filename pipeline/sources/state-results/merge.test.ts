import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { isStateExportRow, mergeResultRows } from './merge.ts';

const ENRS_URL = 'https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/2024_11_05/results_pct_20241105.zip';
const DATAVERSE_URL = 'https://doi.org/10.7910/DVN/FIXTURE';
const RESULTS_HOSTS: ReadonlySet<string> = new Set(['s3.amazonaws.com', 'results.vote.wa.gov']);

/** A made-up result row; only the key, certification and source differ between cases. */
function result(sourceKey: string, certified: boolean, sourceUrl: string, votes = 100): BResult {
  return {
    source_key: sourceKey,
    office_key: sourceKey.split('|')[0] ?? 'nc-fixture-office',
    election_key: null,
    election_date: '2024-11-05',
    kind: 'general',
    party: null,
    turnout_class: 'presidential_general',
    total_votes: votes,
    winner_votes: votes,
    margin_votes: null,
    contested: false,
    candidates: [{ name: 'Fixture Candidate', party: null, votes, winner: true }],
    certified,
    source_url: sourceUrl,
    checked_at: '2026-12-04T12:00:00.000Z',
    yes_votes: null,
    no_votes: null,
    retained: null,
    takes_office_on: null,
    takes_office_basis: null,
  };
}

const KEY = 'nc-fixture-office|2024-11-05|general|';

describe('mergeResultRows', () => {
  it('a certified state row wins', () => {
    const medsl = result(KEY, true, DATAVERSE_URL, 100);
    const state = result(KEY, true, ENRS_URL, 101);
    expect(mergeResultRows([medsl], [state])).toEqual([state]);
  });

  it('an uncertified state row loses to MEDSL', () => {
    const medsl = result(KEY, true, DATAVERSE_URL, 100);
    const state = result(KEY, false, ENRS_URL, 101);
    expect(mergeResultRows([medsl], [state])).toEqual([medsl]);
  });

  it('rows of one list stay', () => {
    const medsl = result('nc-b-office|2024-11-05|general|', true, DATAVERSE_URL);
    const state = result('nc-a-office|2024-11-05|general|', false, ENRS_URL);
    expect(mergeResultRows([medsl], [state])).toEqual([state, medsl]);
  });
});

describe('isStateExportRow', () => {
  it('state rows are known by host', () => {
    expect(isStateExportRow(result(KEY, true, ENRS_URL), RESULTS_HOSTS)).toBe(true);
    expect(isStateExportRow(result(KEY, true, DATAVERSE_URL), RESULTS_HOSTS)).toBe(false);
  });
});
