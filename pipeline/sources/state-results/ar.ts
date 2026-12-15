// Arkansas's results (`ar-sos-results`): the Secretary of State's election results page, which
// links each election from 2018 on to its results site (a script application whose data needs a
// session token), to PDF canvasses, and for the 2024 general alone to a precinct workbook
// (PIPE-results-state). The results site has no export a request can read and one workbook is
// no archive, so the source is `robots`: it requests nothing, and the exports wait for a hand
// download (OI-local-fetches). No file has been saved, so no layout is known and the parser
// refuses every export until one is.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'ar-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'AR',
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
      new ResultsFormatError(SOURCE_ID, 'no layout of the results exports is known yet'),
    );
  },
};
