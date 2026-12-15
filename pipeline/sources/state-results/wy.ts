// Wyoming's results (`wy-sos-results`, PIPE-results-state): the Secretary of State's election
// results page links each year's primary and general results page, and each of those one zip of
// the official precinct-by-precinct workbooks (.xlsx). Through 2020 the zip holds a workbook per
// county (`2018_Albany_County_Primary_PbP.xlsx`); from 2022 one workbook with a sheet per county
// (`2024 County General PbP - OFFICIAL.xlsx`). A sheet is a crosstab: a row of contest headers (a
// header spans the columns up to the next; `, Continued` carries it on), in a primary a row of
// party headers under it, then a row of candidate headers (`Cynthia M.\nLummis (R)`, `Write-Ins`,
// `Overvotes`, `Undervotes`), then a row per precinct and a `Total` row. The workbooks carry the
// federal, statewide, legislative and judicial contests the Secretary canvasses; county and
// municipal offices are canvassed by the county clerks and are not in them. Ballot questions and
// judges' retention (`Yes`/`No`, `For`/`Against`) are no contests. The archive has no special
// election results page from 2018 on.
import { Readable } from 'node:stream';
import { load } from 'cheerio';
import { TUESDAY, novemberElectionDay, nthWeekdayOfMonth } from '@citizenrun/rules';
import type { RunContext } from '../../lib/runner.ts';
import { readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, decodeText, fetchPage, sortTallies, withZip } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'wy-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const WY_INDEX_URL = 'https://sos.wyo.gov/Elections/ElectionResults.aspx';

/** The archive is read from 2018 on (D-1016). */
const HISTORY_FROM_YEAR = 2018;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** A choice of a ballot question or a judge's retention: such a block is no contest. */
const QUESTION_CHOICE = /^(?:yes|no|for|against)$/iu;
/** A header that is a count line, not a candidate. */
const COUNT_HEADER = /^(?:write-?ins?|over ?votes|under ?votes)$/iu;
/** The count lines that are no votes. */
const NON_VOTE_HEADER = /^(?:over ?votes|under ?votes)$/iu;
/** A party header of a primary's sheet. */
const PARTY_HEADER = /^(?:Republican|Democratic|Libertarian|Constitution|Green|Independent)$/u;

function fail(message: string): never {
  throw new ResultsFormatError(SOURCE_ID, message);
}

function text(value: XlsxValue | undefined): string {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
}

function withoutContinued(header: string): string {
  return header.replace(/,? Continued$/iu, '').trim();
}

export type WyResultsPage = {
  readonly year: number;
  readonly kind: 'primary' | 'general';
  readonly url: string;
};

/** The index's primary and general results pages: `Docs/2024/2024GeneralResults.aspx`. */
export function wyResultsPages(html: string): readonly WyResultsPage[] {
  const $ = load(html);
  const out = new Map<string, WyResultsPage>();
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    const match = /\/Docs\/(?<y>\d{4})\/\k<y>(?<kind>Primary|General)Results\.aspx$/iu.exec(href);
    if (match === null) return;
    const url = new URL(href, WY_INDEX_URL).href;
    out.set(url, {
      year: Number(match.groups?.['y']),
      kind: match.groups?.['kind']?.toLowerCase() === 'primary' ? 'primary' : 'general',
      url,
    });
  });
  return [...out.values()];
}

/** The results zip a year's page links (`2024_Wyoming_General_Results.zip`), or null. */
export function wyResultsZip(html: string, pageUrl: string): string | null {
  const $ = load(html);
  const zips = new Set<string>();
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    if (/results\.zip$/iu.test(href)) zips.add(new URL(href, pageUrl).href);
  });
  if (zips.size > 1) fail('a results page links several results zips');
  const [zip] = zips;
  return zip ?? null;
}

/**
 * The day of a year's primary or general: the third Tuesday in August, as each workbook's title
 * from 2022 on says, and the first Tuesday after the first Monday in November.
 */
export function wyElectionDate(year: number, kind: 'primary' | 'general'): string {
  return kind === 'primary' ? nthWeekdayOfMonth(year, 8, TUESDAY, 3) : novemberElectionDay(year);
}

type Rows = Map<number, readonly XlsxValue[]>;

/** The date a sheet's title names (`Wyoming Primary Election - August 16, 2022`), or null. */
function titleDate(rows: readonly (readonly XlsxValue[])[]): string | null {
  for (const row of rows) {
    for (const cell of row) {
      const match = /\b(?<m>[A-Z][a-z]+) (?<d>\d{1,2}), (?<y>\d{4})\b/u.exec(text(cell));
      const month = MONTHS.indexOf(match?.groups?.['m'] ?? '');
      if (match === null || month < 0) continue;
      const day = (match.groups?.['d'] ?? '').padStart(2, '0');
      return `${match.groups?.['y'] ?? ''}-${String(month + 1).padStart(2, '0')}-${day}`;
    }
  }
  return null;
}

function isEmpty(row: readonly XlsxValue[] | undefined): boolean {
  return (
    row === undefined ||
    row.every((cell) => cell === null || cell === '' || /^\s+$/u.test(String(cell)))
  );
}

type Column = {
  readonly index: number;
  readonly contest: string;
  readonly party: string | null;
  readonly choice: string;
  readonly candidateParty: string | null;
};

/** The columns of a sheet's header rows: each candidate or count column with its contest and party. */
function headerColumns(
  contestRow: readonly XlsxValue[],
  partyRow: readonly XlsxValue[] | null,
  candidateRow: readonly XlsxValue[],
): readonly Column[] {
  const out: Column[] = [];
  let contest: string | null = null;
  let party: string | null = null;
  const width = Math.max(contestRow.length, partyRow?.length ?? 0, candidateRow.length);
  for (let index = 1; index < width; index += 1) {
    const header = text(contestRow[index]);
    if (header !== '') {
      const name = withoutContinued(header);
      if (name !== contest || !/Continued$/iu.test(header)) party = null;
      contest = name;
    }
    if (partyRow !== null) {
      const partyHeader = withoutContinued(text(partyRow[index]));
      if (partyHeader !== '') {
        if (!PARTY_HEADER.test(partyHeader))
          fail(`a primary's sheet has an unknown party ${partyHeader}`);
        party = partyHeader;
      }
    }
    const choice = text(candidateRow[index]);
    if (choice === '') continue;
    if (contest === null) fail(`the candidate column ${String(index)} has no contest header`);
    // A footnoted column with no name (`* Withdrawn Candidate`) names nobody.
    if (choice.startsWith('*')) continue;
    const general = /^(?<name>.+?) ?\((?<party>[^()]+)\)$/u.exec(choice);
    const name = (general?.groups?.['name'] ?? choice).replace(/\*+$/u, '').trim();
    out.push({
      index,
      contest,
      party,
      choice: name,
      candidateParty: partyRow !== null ? party : (general?.groups?.['party']?.trim() ?? null),
    });
  }
  return out;
}

/** The contests of a zip as its sheets are read, and the names of those that cannot be read whole. */
type ZipContests = {
  readonly contests: Map<string, ContestAccumulator>;
  readonly unreadable: Set<string>;
};

/** A sheet's contest parts: its columns summed over its precinct rows. */
function sheetParts(rows: Rows, date: string, label: string, into: ZipContests): boolean {
  const numbers = [...rows.keys()].sort((a, b) => a - b);
  const candidateAt = numbers.find((n) =>
    (rows.get(n) ?? []).some((cell) => COUNT_HEADER.test(text(cell))),
  );
  // A sheet with no candidate header row (an empty second sheet) holds no results, and nor does
  // one whose first column is a candidate's, not the precinct's (an earlier election's leftover
  // sheet with no precinct names).
  if (candidateAt === undefined) return false;
  if (!/^(?:precinct)?$/iu.test(text(rows.get(candidateAt)?.[0]))) return false;
  const totalAt = numbers.find((n) => n > candidateAt && /^total$/iu.test(text(rows.get(n)?.[0])));
  // A precinct row names its precinct in the first column; notes under the table
  // (`*Candidate withdrew ...`) start in the second.
  const precincts = numbers.filter((n) => {
    const first = rows.get(n)?.[0];
    if (n <= candidateAt || (totalAt !== undefined && n >= totalAt)) return false;
    return first !== null && first !== undefined;
  });
  // Header rows with no precinct under them (an earlier election's leftover sheet) hold no results.
  if (precincts.length === 0) return false;
  const above: (readonly XlsxValue[])[] = [];
  for (let n = candidateAt - 1; n >= 1 && !isEmpty(rows.get(n)); n -= 1) {
    above.unshift(rows.get(n) ?? []);
  }
  const titled = titleDate(numbers.filter((n) => n < candidateAt).map((n) => rows.get(n) ?? []));
  if (titled !== null && titled !== date) fail(`a workbook's title names ${titled}`);
  const [contestRow, partyRow] = above;
  if (contestRow === undefined || above.length > 2) fail('a sheet has no contest header row');
  const columns = headerColumns(contestRow, partyRow ?? null, rows.get(candidateAt) ?? []);
  const sums = new Map<number, number>();
  for (const n of precincts) {
    const row = rows.get(n) ?? [];
    for (const column of columns) {
      // Over- and undervotes are never counted, so their cells are not read.
      if (NON_VOTE_HEADER.test(column.choice)) continue;
      const cell = row[column.index];
      // `-` (and a stray `.` among them): the contest is not on the precinct's ballot.
      if (
        cell === null ||
        cell === undefined ||
        (typeof cell === 'string' && /^\s*[-.]?\s*$/u.test(cell))
      ) {
        continue;
      }
      if (typeof cell !== 'number' || !Number.isInteger(cell) || cell < 0) {
        fail(`row ${String(n)}, column ${String(column.index)} holds ${String(cell)}`);
      }
      sums.set(column.index, (sums.get(column.index) ?? 0) + cell);
    }
  }
  const byContest = new Map<string, Column[]>();
  for (const column of columns) {
    // A primary's block with no party header (2020's Uinta County sheet leaves out the Republican
    // header of House District 49) is no party's: the contest is not read, in no party.
    if (partyRow !== undefined && column.party === null) {
      into.unreadable.add(column.contest);
      continue;
    }
    const key = `${column.contest}\n${column.party ?? ''}`;
    byContest.set(key, [...(byContest.get(key) ?? []), column]);
  }
  for (const [key, list] of byContest) {
    const named = list.filter((c) => !COUNT_HEADER.test(c.choice));
    if (named.length > 0 && named.every((c) => QUESTION_CHOICE.test(c.choice))) continue;
    const [first] = list;
    if (first === undefined) continue;
    let contest = into.contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(first.contest, {
        districtText: null,
        partyText: first.party,
        electionLabel: label,
      });
      into.contests.set(key, contest);
    }
    for (const column of list) {
      contest.add({
        choice: column.choice,
        namedWriteIn: null,
        partyText: column.candidateParty,
        votes: sums.get(column.index) ?? 0,
        place: null,
        magnitude: null,
      });
    }
  }
  return true;
}

/** Every county's workbook or sheet of a results zip, summed into the state's contests. */
async function readZip(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
  return withZip(SOURCE_ID, raw, async (zip) => {
    const entries = zip.names.filter(
      (name) =>
        /\.xlsx$/iu.test(name) &&
        /pbp/iu.test(name) &&
        !/tbc|total ballots/iu.test(name) &&
        !name.startsWith('__MACOSX'),
    );
    if (entries.length === 0) fail('the zip holds no precinct-by-precinct workbook');
    const into: ZipContests = { contests: new Map(), unreadable: new Set() };
    for (const entry of entries) {
      const label = /primary/iu.test(entry) ? 'Primary Election' : 'General Election';
      const sheets = new Map<string, Rows>();
      const body = Readable.from([Buffer.from(await zip.read(entry))]);
      for await (const row of readXlsxSheets(body, {})) {
        const rows = sheets.get(row.sheet) ?? new Map<number, readonly XlsxValue[]>();
        rows.set(row.rowNumber, row.values);
        sheets.set(row.sheet, rows);
      }
      let read = 0;
      for (const [sheet, rows] of sheets) {
        try {
          if (sheetParts(rows, date, label, into)) read += 1;
        } catch (error) {
          if (error instanceof ResultsFormatError) fail(`${entry}, ${sheet}: ${error.message}`);
          throw error;
        }
      }
      if (read === 0) fail(`the workbook ${entry} has no results sheet`);
    }
    return sortTallies(
      [...into.contests.values()]
        .filter((c) => !into.unreadable.has(c.contestName))
        .map((c) => c.tally(SOURCE_ID)),
    );
  });
}

type WyElection = { readonly date: string; readonly url: string };

const electionsByRun = new WeakMap<RunContext, Promise<readonly WyElection[] | null>>();

/** The index's results pages from 2018 on, each with the zip it links and its election's date. */
function runElections(ctx: RunContext): Promise<readonly WyElection[] | null> {
  let elections = electionsByRun.get(ctx);
  if (elections === undefined) {
    elections = (async () => {
      const index = await fetchPage(ctx, SOURCE, WY_INDEX_URL);
      if (index === null) return null;
      const pages = wyResultsPages(decodeText(index.bytes)).filter(
        (p) => p.year >= HISTORY_FROM_YEAR,
      );
      const out: WyElection[] = [];
      for (const page of pages) {
        const html = await fetchPage(ctx, SOURCE, page.url);
        // A page not yet posted, or with no zip yet, lists no election.
        const zip = html === null ? null : wyResultsZip(decodeText(html.bytes), page.url);
        if (zip !== null) out.push({ date: wyElectionDate(page.year, page.kind), url: zip });
      }
      return out;
    })();
    electionsByRun.set(ctx, elections);
  }
  return elections;
}

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'WY',
  status: 'export',
  resolver: 'inventory',
  // The workbooks are the official canvass (`OFFICIAL` in the file names from 2024 on); no label
  // of the Secretary is recorded.
  certifiedLabel: null,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await runElections(ctx);
    if (elections === null) return null;
    return [...new Set(elections.map((e) => e.date))].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    if (elections === null) throw new ResultsFetchError(SOURCE_ID, 'index_not_found');
    const election = elections.find((e) => e.date === date);
    if (election === undefined) return null;
    const fileName = decodeURIComponent(election.url.slice(election.url.lastIndexOf('/') + 1));
    return downloadExport(ctx, SOURCE, { date, url: election.url, fileName, previous });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return readZip(raw, date);
  },
};

export const wyResults: StateResultsSource = SOURCE;
