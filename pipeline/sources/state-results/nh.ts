// New Hampshire's results (`nh-sos-results`): the Secretary of State's election results pages,
// which link each election's results by town, town meeting elections excluded (each town holds
// and publishes its own) (PIPE-results-state). The host serves the fetcher only from a local
// browser (a bot-protection gate), so the source is `robots`: it requests nothing, and the files
// wait for a hand download (OI-local-fetches). No file has been saved, so no layout is known and
// the parser refuses every export until one is.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'nh-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'NH',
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
