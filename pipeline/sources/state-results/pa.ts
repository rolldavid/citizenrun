// Pennsylvania's results (`pa-dos-results`): the Department of State's election returns export
// (PIPE-results-state, PA row). The returns site answered the fetcher with a bot-detection page in
// place of the site, a challenge, so the source is `robots`: it requests nothing, and its export waits
// for a hand download (OI-local-fetches). No file has been saved, so no layout is known and the parser
// refuses every export until one is.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['pa-dos-results'] as const;

const SOURCE_ID = 'pa-dos-results';

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'PA',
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
      new ResultsFormatError(SOURCE_ID, 'no layout of the returns export is known yet'),
    );
  },
};
