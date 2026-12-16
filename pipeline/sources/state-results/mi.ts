// Michigan's results (`mi-sos-results`): the Bureau of Elections publishes each election's
// official results on the state portal and its archive of results files on the campaign finance
// host (PIPE-results-state). The fetcher refused the portal (its terms are not yet recorded), the
// archive host answered its first request with a challenge (403) and the results site
// mielections.us took no connection, so the source is `robots` (a refusing host, not robots.txt,
// D-982): it requests nothing, and the files wait for a hand download (owner item
// mi-sos-results-files). No file has been saved, so no layout is known and the parser refuses every
// export until one is.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'mi-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'MI',
  status: 'robots',
  resolver: 'inventory',
  // No certified label of the host is recorded.
  certifiedLabel: null,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    // The host cannot be read by the fetcher: no request.
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    // The host cannot be read by the fetcher: no request.
    return Promise.resolve(null);
  },

  parse(): Promise<readonly ContestTally[]> {
    return Promise.reject(
      new ResultsFormatError(SOURCE_ID, 'no layout of the results files is known yet'),
    );
  },
};
