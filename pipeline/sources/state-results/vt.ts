// Vermont Secretary of State election archive reader (`vt-sos-results`), built on the
// ElectionStats archive reader shared with Connecticut (`ct.ts`). It covers Vermont's primaries
// and generals from 2018 onward, summing each contest at the town level (or precinct level when
// no town rows exist) and reading the archive's seat counts.
import { parse as parseCsv } from 'csv-parse/sync';
import { CIVERA_COLUMNS, civeraSource } from './ct.ts';
import type { CiveraConfig } from './ct.ts';
import { decodeText } from './read.ts';
import type { StateResultsSource, StoredExport } from './types.ts';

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

const ELECTION_DATE_COL = CIVERA_COLUMNS.indexOf('election_date');
const IS_WINNER_COL = CIVERA_COLUMNS.indexOf('is_winner');

/**
 * True when the stored Vermont ElectionStats CSV carries the expected header and records at least
 * one official winner determination (`is_winner === 'true'`) for the stored election date.
 */
function hasOfficialWinnerDeterminations(raw: Uint8Array, date: string): boolean {
  let rows: string[][];
  try {
    rows = parseCsv(decodeText(raw), {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    return false;
  }
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== CIVERA_COLUMNS.length ||
    header.some((name, i) => name !== CIVERA_COLUMNS[i])
  ) {
    return false;
  }
  return body.some(
    (values) =>
      (values[ELECTION_DATE_COL] ?? '').trim().startsWith(date) &&
      (values[IS_WINNER_COL] ?? '').trim().toLowerCase() === 'true',
  );
}

const baseVtResults = civeraSource(VT_CONFIG);

export const vtResults: StateResultsSource = {
  ...baseVtResults,
  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve(hasOfficialWinnerDeterminations(raw, stored.date));
  },
};

export const SOURCE: StateResultsSource = vtResults;
