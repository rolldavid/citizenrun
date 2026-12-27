import type { BundleManifest } from '../bundle/manifest.ts';

/**
 * What the manifest says of a list whose edition left one of its three rows out (D-1147). The pipeline's
 * test expects its writer to write this, and the worker's test loads it: neither imports the other.
 */
export const CUT_LIST_READ: Pick<BundleManifest, 'filing_sources' | 'checks'> = {
  filing_sources: [
    {
      source: 'zz-list',
      state: 'ZZ',
      snapshot: 'none',
      fetched_at: '2027-01-16T05:00:00.000Z',
      rows: 2,
    },
  ],
  checks: [
    {
      name: 'filings_incomplete:zz-list:ZZ',
      passed: true,
      detail: '{"since":"2027-01-16T00:00:00.000Z","bad_rows":1}',
    },
  ],
};
