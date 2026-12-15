// Tennessee's results (`tn-sos-results`): the Secretary of State's results page lists each election's
// statewide precinct spreadsheet, kept on a separate file host (PIPE-results-state). Both the page
// and the file host answered the fetcher's first request with a 403 from their content network, so
// the source is `robots`: it requests nothing, and its spreadsheets wait for a hand download
// (OI-local-fetches). No file has been saved, so no layout is known and the parser refuses every
// export until one is.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'tn-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'TN',
  status: 'robots',
  resolver: 'inventory',
  // No certified label of the host is recorded.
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
      new ResultsFormatError(SOURCE_ID, 'no layout of the precinct spreadsheets is known yet'),
    );
  },
};
