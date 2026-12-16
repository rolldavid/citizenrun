// Maine's certified results (`me-sos-results`, PIPE-results-state): the Secretary of State
// publishes each election's tabulations, town by town, on www.maine.gov. The host answers the
// pipeline's plain client with 403 and is registered for browser collection (D-1005), so the source
// is `robots`: it makes no request, and no layout of its files has been read. The files wait for a
// hand save (OI-local-fetches); the parser is written from a saved file when one arrives.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['me-sos-results'] as const;

const SOURCE_ID = 'me-sos-results';

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'ME',
  // The host refused the fetcher (D-087): no request is made.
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
