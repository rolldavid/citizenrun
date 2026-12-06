// Florida's results files (`fl-dos-results`, PIPE-results-state). The Department of State's terms
// forbid automated reading and reuse (data/sources.yaml), so the source ships as `terms`: it makes
// no request, and no layout of its files has been read. The files wait for OI-local-fetches; the
// parser is written from a saved file when it arrives.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['fl-dos-results'] as const;

const SOURCE_ID = 'fl-dos-results';

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'FL',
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
