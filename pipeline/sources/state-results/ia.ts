// Iowa's certified results (`ia-sos-results`, PIPE-results-state): the Secretary of State publishes
// each election's official canvass on sos.iowa.gov. The host answered the pipeline's user agent with
// a challenge page (D-087), so the source is `robots`: it makes no request, and no layout of its
// files has been read. The files wait for a hand save (OI-local-fetches); the parser is written
// from a saved file when one arrives. Election-night returns on the Clarity sites are read by the
// Clarity reader, not here.
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ia-sos-results'] as const;

const SOURCE_ID = 'ia-sos-results';

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IA',
  // The host challenged the fetcher (D-087): no request is made.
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
