// Vermont Secretary of State election archive reader (`vt-sos-results`), built on the
// ElectionStats archive reader shared with Connecticut (`ct.ts`). It covers Vermont's primaries
// and generals from 2018 onward, summing each contest at the town level (or precinct level when
// no town rows exist) and reading the archive's seat counts.
//
// ElectionStats `is_winner` flags mark the leader within each vote channel (election day, early,
// absentee) rather than an official canvass certification, so this reader does not claim
// `certifiedStated` from `is_winner` and leaves certification to statutory certification dates.
import { civeraSource } from './ct.ts';
import type { CiveraConfig } from './ct.ts';
import type { StateResultsSource } from './types.ts';

const SOURCE_ID: string = 'vt-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const VT_CONFIG: CiveraConfig = {
  sourceId: SOURCE_ID,
  state: 'VT',
  searchUrl: 'https://electionarchive.vermont.gov/search',
  downloadUrl: 'https://vt2.elstats.civera.com/api/download_search.csv',
  belowTown: 'Precinct',
  readsSeatCount: true,
  historyFrom: '2018-01-01',
};

export const vtResults: StateResultsSource = civeraSource(VT_CONFIG);

export const SOURCE: StateResultsSource = vtResults;
