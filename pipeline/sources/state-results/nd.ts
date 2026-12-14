// North Dakota's results (`nd-sos-results`): the Secretary of State's results site, whose
// archived elections are reached by an encrypted election id from the election results page and
// whose export is a script-driven form postback that answered the fetcher's postback with an
// error page (PIPE-results-state). No code here can request an export, so the source is
// `robots`: it requests nothing, and the exports wait for a hand download (OI-local-fetches). No
// file has been saved, so no layout is known and the parser refuses every export until one is.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'nd-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'ND',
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
