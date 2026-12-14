// New York's certified results (`ny-sboe-results`, PIPE-results-state): the State Board of
// Elections publishes each election's certified results on elections.ny.gov. The host answered the
// pipeline's user agent with a challenge page on its robots.txt (D-087), so the source is `robots`:
// it makes no request, and no layout of its files has been read. The files wait for a hand save
// (OI-local-fetches); the parser is written from a saved file when one arrives. County and city
// contests are canvassed by the county boards of elections.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ny-sboe-results'] as const;

const SOURCE_ID = 'ny-sboe-results';

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NY',
  // The host challenged the fetcher (D-087): no request is made.
  status: 'robots',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  parse(): Promise<readonly ContestTally[]> {
    return Promise.reject(
      new ResultsFormatError(SOURCE_ID, 'no layout of this source has been read yet'),
    );
  },
};
