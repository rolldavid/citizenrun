// The District of Columbia's certified results (`dc-boe-certified-results`, PIPE-results-state): the
// Board of Elections publishes each election's certified results on its results site, which renders
// by script and is registered for browser collection with its terms not yet read (D-1005), so the
// fetcher refuses it and the source is `terms`: it makes no request, and no layout of its files has
// been read. The files wait for the terms reading or a hand save (OI-local-fetches); the parser is
// written from a saved file when one arrives.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['dc-boe-certified-results'] as const;

const SOURCE_ID = 'dc-boe-certified-results';

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'DC',
  // The host's terms are not read, so the fetcher refuses it: no request is made.
  status: 'terms',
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
