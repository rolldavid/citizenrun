// Vermont's results (`vt-sos-results`, PIPE-results-state): the Secretary of State's election
// archive, an ElectionStats site read by the reader written for Connecticut's (ct.ts). It holds the
// state's primaries (August, and the presidential primary in March) and generals, every contest by
// town, with the precincts of the towns that have several; county offices (sheriff, state's
// attorney, probate and assistant judges, high bailiff) are among them.
// Town meeting elections are held and published by each town, not here. Each contest is summed at
// its town rows, which carry every town's whole count; the precinct rows of a divided town repeat
// part of it. The archive's seat count is read.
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
