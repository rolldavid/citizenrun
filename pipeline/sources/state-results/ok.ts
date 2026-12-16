// Oklahoma's results (`ok-sos-results`): the State Election Board's results site, which holds
// each election from 2018 on by date, county and municipal contests included
// (PIPE-results-state). Both of its hosts answered the fetcher's first request with a challenge
// (403), results.okelections.gov again on 2026-12-16, and the Board's own pages only link the
// results site, so the source is `robots` (a refusing host, not robots.txt, D-982): it requests
// nothing, and the exports wait for a hand download (owner item ok-sos-results-exports). No file
// has been saved, so no layout is known and the parser refuses every export until one is.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'ok-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'OK',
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
