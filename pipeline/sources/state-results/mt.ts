// Montana's certified results (`mt-results`, PIPE-results-state): the Secretary of State keeps the
// results of past elections on sosmt.gov, which answered the pipeline's user agent with 403 (D-087),
// so the source is `robots`: it makes no request, and no layout of its files has been read. The
// results site of the current election offers its statewide and county exports only through the
// page's own form posts, which no reader replays yet. The files wait for a hand save
// (OI-local-fetches); the parser is written from a saved file when one arrives.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['mt-results'] as const;

const SOURCE_ID = 'mt-results';

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MT',
  // The archive's host refused the fetcher (D-087): no request is made.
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
