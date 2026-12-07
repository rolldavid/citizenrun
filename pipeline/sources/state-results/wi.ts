// Wisconsin's results (`wi-wec-results`): the Wisconsin Elections Commission's canvass spreadsheets
// (PIPE-results-state, WI row). The results page answered the fetcher with a challenge, so the source
// is `robots`: it requests nothing, and its spreadsheets wait for a hand download (OI-local-fetches).
// No file has been saved, so no layout is known and the parser refuses every export until one is.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['wi-wec-results'] as const;

const SOURCE_ID = 'wi-wec-results';

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'WI',
  status: 'robots',
  resolver: 'inventory',
  // data/sources.yaml records no certified label for the host.
  certifiedLabel: null,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    // The host refused the fetcher: no request.
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    // The host refused the fetcher: no request.
    return Promise.resolve(null);
  },

  parse(): Promise<readonly ContestTally[]> {
    return Promise.reject(
      new ResultsFormatError(SOURCE_ID, 'no layout of the canvass spreadsheets is known yet'),
    );
  },
};
