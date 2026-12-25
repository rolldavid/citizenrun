// California's certified results (`ca-sos-results`, PIPE-results-state): the Secretary of State's
// Statement of Vote. The prior elections page lists every statewide election with its Statement of
// Vote page; each page links the candidates file ("CSV Files - ... Candidates" or "... Voter
// Nominated"), one row per county, contest and candidate, as a workbook (from the 2020 general) or
// a CSV file (the 2021 recall). The Statement of Vote is the certified canvass, so every row of it
// is certified. It carries federal, statewide, legislative and state judicial contests only;
// county and city contests are in the counties' own canvasses. The 2018 elections and the 2020
// primary publish the file as a legacy binary workbook (.xls), which no installed reader opens:
// such a file is refused as a format error and waits for a reader. Contests resolve through the
// contest inventory (PIPE-contest-inventory).
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ca-sos-results'] as const;

const SOURCE_ID = 'ca-sos-results';

/** The page that lists every statewide election with a link to its Statement of Vote. */
export const CA_ELECTIONS_URL =
  'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results';

/** The header of the candidates file, from the saved files (workbook and CSV alike). */
export const CA_RESULTS_COLUMNS: readonly string[] = [
  'Election Date',
  'Election Name',
  'County Id',
  'County Name',
  'Contest ID',
  'Contest Name',
  'Candidate ID',
  'Candidate Name',
  'Incumbent Flag',
  'Write-in Flag',
  'Party ID',
  'Party Name',
  'Vote Total',
];

const MONTHS: readonly string[] = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/**
 * The date a link's text ends with (`General Election - November 5, 2024`, `... - Nov 4, 2025`)
 * as an ISO date; null when it ends with none.
 */
export function dateOfLabel(label: string): string | null {
  const text = label.replace(/\s+/gu, ' ').trim();
  const match = /\b([A-Za-z]{3,9})\.? (\d{1,2}), ?(\d{4})$/u.exec(text);
  if (match === null) return null;
  const [, monthText = '', day = '', year = ''] = match;
  const lower = monthText.toLowerCase();
  const index = MONTHS.findIndex((month) => month === lower || month.slice(0, 3) === lower);
  if (index === -1) return null;
  return `${year}-${String(index + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/**
 * The elections page's Statement of Vote links by election date, from the link text that names
 * the date. A date named twice keeps its first link.
 */
export function caStatementPages(html: string, pageUrl: string): ReadonlyMap<string, string> {
  const $ = load(html);
  const pages = new Map<string, string>();
  $('a[href]').each((_, anchor) => {
    let url: URL;
    try {
      url = new URL($(anchor).attr('href') ?? '', pageUrl);
    } catch {
      return;
    }
    if (!/\/statewide-election-results\/[^/]+\/statement-vote\/?$/u.test(url.pathname)) return;
    const date = dateOfLabel($(anchor).text());
    if (date !== null && !pages.has(date)) pages.set(date, url.toString());
  });
  return pages;
}

/**
 * The candidates file of a Statement of Vote page: the first link whose text starts `CSV Files`
 * and names candidates or voter-nominated contests, never ballot measures, the recall question or
 * the presidential primary's own file. Null when the page has none.
 */
export function caCandidatesFileUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  for (const anchor of $('a[href]').toArray()) {
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    if (!/^CSV Files\b/iu.test(text)) continue;
    if (!/\b(?:candidates|voter nominated)\b/iu.test(text)) continue;
    if (/\b(?:ballot measures?|recall question|presidential)\b/iu.test(text)) continue;
    try {
      return new URL($(anchor).attr('href') ?? '', pageUrl).toString();
    } catch {
      continue;
    }
  }
  return null;
}

/** `11/05/2024` or `9/14/2021` as an ISO date; null for anything else. */
function isoOfUsDate(value: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(value);
  if (match === null) return null;
  const [, month = '', day = '', year = ''] = match;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/** A vote total as the file writes it: `4,751` in the CSV, `4751` or `2.280413e6` in the workbook. */
function votesCell(value: string | null | undefined): number {
  const cleaned = cleanCell(value ?? undefined).replaceAll(',', '');
  const sci = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/u.exec(cleaned);
  if (sci !== null) {
    const [, sign = '', whole = '', frac = '', expText = '0'] = sci;
    const exp = Number(expText);
    const digits = `${whole}${frac}`;
    const shift = exp - frac.length;
    if (shift >= 0 && shift <= 12) {
      return countCell(SOURCE_ID, `${sign}${digits}${'0'.repeat(shift)}`) ?? 0;
    }
    if (shift < 0) {
      const cut = digits.length + shift;
      if (cut <= 0) {
        if (/^0+$/u.test(digits)) return 0;
      } else if (/^0+$/u.test(digits.slice(cut))) {
        return countCell(SOURCE_ID, `${sign}${digits.slice(0, cut)}`) ?? 0;
      }
    }
  }
  return countCell(SOURCE_ID, cleaned) ?? 0;
}

/** The rows of a candidates file: a workbook's first sheet, or a CSV file's records. */
export function caRows(raw: Uint8Array): (string | null)[][] {
  if (raw[0] === 0xd0 && raw[1] === 0xcf && raw[2] === 0x11 && raw[3] === 0xe0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the export is a legacy binary workbook, which no installed reader opens',
    );
  }
  if (raw[0] === 0x50 && raw[1] === 0x4b) {
    try {
      return readFirstSheetSync(raw);
    } catch {
      throw new ResultsFormatError(SOURCE_ID, 'the workbook cannot be read');
    }
  }
  try {
    const rows: string[][] = parseCsv(decodeText(raw), {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
    return rows;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
}

/** The one party every row of a contest names, when the contest's name holds it as words; else null. */
function partyOfContest(contestName: string, parties: ReadonlySet<string>): string | null {
  const [only] = parties;
  if (parties.size !== 1 || only === undefined || only === '') return null;
  const words = (text: string): string[] =>
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/u)
      .filter((word) => word !== '');
  const name = words(contestName);
  const party = words(only);
  for (let i = 0; i + party.length <= name.length; i += 1) {
    if (party.every((word, j) => name[i + j] === word)) return only;
  }
  return null;
}

type Row = Parameters<ContestAccumulator['add']>[0];

/**
 * The tallies of one candidates file: each contest summed over its counties, the county as its
 * place. A party's own contest (the presidential primary's `President Democratic`) carries the
 * party every row of it names when the contest's name holds that party's name. Every row must be of
 * `date`, so a file of another election is refused.
 */
export function parseCaRows(
  rows: readonly (readonly (string | null)[])[],
  date: string,
): readonly ContestTally[] {
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== CA_RESULTS_COLUMNS.length ||
    header.some((cell, i) => cleanCell(cell ?? undefined) !== CA_RESULTS_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const contests = new Map<string, { rows: Row[]; parties: Set<string>; label: string | null }>();
  for (const row of body) {
    const cell = (i: number): string => cleanCell(row[i] ?? undefined);
    if (isoOfUsDate(cell(0)) !== date) {
      throw new ResultsFormatError(SOURCE_ID, 'a row is of another election date');
    }
    const contestName = cell(5);
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    let entry = contests.get(contestName);
    if (entry === undefined) {
      entry = { rows: [], parties: new Set(), label: cell(1) || null };
      contests.set(contestName, entry);
    }
    const party = cell(11);
    entry.parties.add(party);
    entry.rows.push({
      choice: cell(7),
      namedWriteIn: cell(9).toUpperCase() === 'Y' ? cell(7) : null,
      partyText: party || null,
      votes: votesCell(row[12]),
      place: cell(3) || null,
      magnitude: null,
    });
  }
  const tallies: ContestTally[] = [];
  for (const [contestName, entry] of contests) {
    const contest = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: partyOfContest(contestName, entry.parties),
      electionLabel: entry.label,
    });
    for (const row of entry.rows) contest.add(row);
    tallies.push(contest.tally(SOURCE_ID));
  }
  return sortTallies(tallies);
}

/** The elections page's Statement of Vote pages by date; null when the page is not there. */
async function statementPages(ctx: RunContext): Promise<ReadonlyMap<string, string> | null> {
  const page = await fetchPage(ctx, SOURCE, CA_ELECTIONS_URL);
  if (page === null) return null;
  return caStatementPages(decodeText(page.bytes), page.finalUrl);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'CA',
  status: 'export',
  resolver: 'inventory',
  // The text that names the certified canvass (data/sources.yaml `certified_label`).
  certifiedLabel: 'Statement of Vote',
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    // One request; a refused or failed listing leaves the state's own dates to serve this run.
    try {
      const pages = await statementPages(ctx);
      return pages === null ? null : [...pages.keys()].sort();
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_export.listing_failed', {
        state: 'CA',
        source: SOURCE_ID,
        error: error.name,
      });
      return null;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    // No Statement of Vote for the date: no statewide election then, or none certified yet.
    const pageUrl = (await statementPages(ctx))?.get(date);
    if (pageUrl === undefined) return null;
    const page = await fetchPage(ctx, SOURCE, pageUrl);
    if (page === null) return null;
    const url = caCandidatesFileUrl(decodeText(page.bytes), page.finalUrl);
    if (url === null) {
      throw new ResultsFetchError(SOURCE_ID, 'no_candidates_file');
    }
    const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'candidates');
    return downloadExport(ctx, SOURCE, { date, url, fileName, previous });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseCaRows(caRows(raw), date));
  },
};
