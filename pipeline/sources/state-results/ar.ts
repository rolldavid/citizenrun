// Arkansas's official results (`ar-results`, PIPE-results-state): the Secretary of State's Election
// Results page links, for an election whose certified results it publishes as a file on its own host,
// a precinct-level workbook of every contest (county, precinct, contest, choice, party, the votes of
// each voting method and the total). Each election's workbook is listed in AR_PRECINCT_WORKBOOKS
// with the link text the page gives it; the reader sums each contest's `total votes` over its
// precincts. Elections the page links only on the election-night reporting site are not read here.
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, cleanCell, countCell, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ar-results'] as const;

const SOURCE_ID = 'ar-results';

/** data/sources.yaml `certified_label` of `ar-results`: the export control's words once the results are official. */
export const AR_CERTIFIED_LABEL = 'Download Official Results of Full Election';

/** The page that links each election's results (data/sources.yaml `ar-results` notes). */
export const AR_RESULTS_PAGE = 'https://www.sos.arkansas.gov/elections/research/election-results';

/**
 * The precinct workbooks the results page links, by election date, each with the link text it
 * carries on the page (read on 2026-12-14).
 */
export const AR_PRECINCT_WORKBOOKS: Readonly<
  Record<string, { readonly url: string; readonly linkText: string }>
> = {
  '2024-11-05': {
    url: 'https://www.sos.arkansas.gov/uploads/elections/2024_General_Election_and_Nonpartisan_Judicial_Runoff_Election_Precinct_Level_Results.xlsx',
    linkText: '2024 General Election Results by Precinct CSV',
  },
};

/** The header of the precinct workbook, from the saved file. */
export const AR_PRECINCT_COLUMNS: readonly string[] = [
  'county',
  'precinct',
  'contest',
  'choice',
  'party',
  'Election Day',
  'Early Vote',
  'Absentee',
  'Provisional',
  'total votes',
];

const COUNTY = 0;
const CONTEST = 2;
const CHOICE = 3;
const PARTY = 4;
const FIRST_METHOD = 5;
const TOTAL = 9;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The tallies of one precinct workbook's rows (header first). A contest's rows are summed by
 * county; the parts of one contest name in several counties are one contest when they carry the
 * same candidates (a district across counties), otherwise each county's part is its own contest
 * (a county office every county elects under the same name). A row whose total is not the sum of
 * its voting methods is a format error.
 */
export function parseArRows(
  rows: readonly (readonly (string | null)[])[],
  electionLabel: string | null,
): readonly ContestTally[] {
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== AR_PRECINCT_COLUMNS.length ||
    header.some((cell, i) => cleanCell(cell ?? '') !== AR_PRECINCT_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the workbook has a header the reader does not know');
  }
  const parts = new Map<string, ContestAccumulator>();
  for (const row of body) {
    const contestName = cleanCell(row[CONTEST] ?? '').replace(/\s+/gu, ' ');
    const county = cleanCell(row[COUNTY] ?? '');
    if (contestName === '' || county === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest or county');
    }
    const total = countCell(SOURCE_ID, row[TOTAL] ?? '') ?? 0;
    let methods = 0;
    for (let i = FIRST_METHOD; i < TOTAL; i += 1)
      methods += countCell(SOURCE_ID, row[i] ?? '') ?? 0;
    if (methods !== total) {
      throw new ResultsFormatError(SOURCE_ID, 'a row’s total is not the sum of its voting methods');
    }
    const key = `${contestName}\u0000${county}`;
    let part = parts.get(key);
    if (part === undefined) {
      part = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: null,
        electionLabel,
      });
      parts.set(key, part);
    }
    part.add({
      choice: row[CHOICE] ?? '',
      // The workbook marks no named write-in candidate.
      namedWriteIn: null,
      partyText: cleanCell(row[PARTY] ?? '') || null,
      votes: total,
      place: county,
      magnitude: null,
    });
  }
  const byContest = new Map<string, ContestAccumulator[]>();
  for (const [key, part] of [...parts].sort(([a], [b]) => byteOrder(a, b))) {
    const contestName = key.slice(0, key.indexOf('\u0000'));
    const joined = byContest.get(contestName) ?? [];
    const same = joined.find((other) => other.signature() === part.signature());
    if (same === undefined) joined.push(part);
    else same.absorb(part);
    byContest.set(contestName, joined);
  }
  return sortTallies([...byContest.values()].flat().map((contest) => contest.tally(SOURCE_ID)));
}

/** The tallies of one stored precinct workbook; `electionLabel` is the link text the results page gives it. */
export function parseArWorkbook(
  raw: Uint8Array,
  electionLabel: string | null,
): readonly ContestTally[] {
  let rows: (string | null)[][];
  try {
    rows = readFirstSheetSync(raw);
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable workbook');
  }
  return parseArRows(rows, electionLabel);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'AR',
  status: 'export',
  resolver: 'filing_map',
  certifiedLabel: AR_CERTIFIED_LABEL,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    // The workbooks the results page links: no request.
    return Promise.resolve(Object.keys(AR_PRECINCT_WORKBOOKS).sort());
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const workbook = AR_PRECINCT_WORKBOOKS[date];
    if (workbook === undefined) return null;
    const fileName = decodeURIComponent(
      new URL(workbook.url).pathname.split('/').at(-1) ?? 'results.xlsx',
    );
    return downloadExport(ctx, SOURCE, { date, url: workbook.url, fileName, previous });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() =>
      parseArWorkbook(raw, AR_PRECINCT_WORKBOOKS[date]?.linkText ?? null),
    );
  },
};
