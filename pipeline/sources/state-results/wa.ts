// Washington's results exports (`wa-results`): each election's export page links an "All Counties"
// CSV with every county's races, local contests included (PIPE-results-state, WA row).
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, countCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['wa-results'] as const;

const SOURCE_ID = 'wa-results';
const HOST_URL = 'https://results.vote.wa.gov';

/** The header of the "All Counties" CSV, from the saved file. */
export const WA_RESULTS_COLUMNS: readonly string[] = [
  'County',
  'Race',
  'Candidate',
  'Party',
  'Votes',
  'PercentageOfTotalVotes',
  'JurisdictionName',
];

export function waExportPageUrl(date: string): string {
  return `${HOST_URL}/results/${date.replaceAll('-', '')}/export.html`;
}

/** The "All Counties" CSV link of an export page, resolved against the page's URL; null when the page has none. */
export function allCountiesCsvUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('tr').each((_, row) => {
    if (found !== null) return;
    const cells = $(row).children('td');
    if (cells.first().text().trim() !== 'All Counties') return;
    cells.find('a[href]').each((__, anchor) => {
      const href = $(anchor).attr('href') ?? '';
      if (found === null && /\.csv$/iu.test(href.replace(/[?#].*$/u, ''))) {
        found = new URL(href, pageUrl).toString();
      }
    });
  });
  return found;
}

/** `(Prefers Democratic Party)` as written, without its one pair of parentheses; a blank cell is null. */
function partyCell(value: string | undefined): string | null {
  const text = (value ?? '')
    .trim()
    .replace(/^\((.*)\)$/u, '$1')
    .trim();
  return text === '' ? null : text;
}

/** The tallies of one "All Counties" CSV: each race summed over its counties. */
export function parseWaText(text: string): readonly ContestTally[] {
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== WA_RESULTS_COLUMNS.length ||
    header.some((cell, i) => cell !== WA_RESULTS_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const contests = new Map<string, ContestAccumulator>();
  for (const [county, race, candidate, party, votes] of body) {
    const contestName = (race ?? '').trim();
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no race');
    }
    let contest = contests.get(contestName);
    if (contest === undefined) {
      contest = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: null,
        electionLabel: null,
      });
      contests.set(contestName, contest);
    }
    contest.add({
      choice: candidate ?? '',
      // The export marks no named write-in candidate; its write-in line is `WRITE-IN`.
      namedWriteIn: null,
      partyText: partyCell(party),
      votes: countCell(SOURCE_ID, votes) ?? 0,
      place: (county ?? '').trim() || null,
      magnitude: null,
    });
  }
  return sortTallies([...contests.values()].map((contest) => contest.tally(SOURCE_ID)));
}

export const waResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'WA',
  status: 'export',
  resolver: 'inventory',
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    // The host lists no elections; the dates come from the state's elections.
    return Promise.resolve(null);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const page = await fetchPage(ctx, waResults, waExportPageUrl(date));
    if (page === null) {
      return null;
    }
    const url = allCountiesCsvUrl(decodeText(page.bytes), page.finalUrl);
    if (url === null) {
      throw new ResultsFetchError(SOURCE_ID, 'no_all_counties_link');
    }
    const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'export.csv');
    return downloadExport(ctx, waResults, { date, url, fileName, previous });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseWaText(decodeText(raw)));
  },
};
