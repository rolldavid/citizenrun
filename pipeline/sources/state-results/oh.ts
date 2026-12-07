// Ohio's results (`oh-sos-results`): the Ohio Secretary of State's official results spreadsheets
// (PIPE-results-state, OH row). The host answered the fetcher's first request, for robots.txt, with a
// 403, so the source is `robots`: it requests nothing, and its spreadsheets wait for a hand download
// (OI-local-fetches). No file has been saved, so no layout is known and the parser refuses every
// export until one is.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['oh-sos-results'] as const;

const SOURCE_ID = 'oh-sos-results';

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'OH',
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
      new ResultsFormatError(
        SOURCE_ID,
        'no layout of the official results spreadsheets is known yet',
      ),
    );
  },
};
