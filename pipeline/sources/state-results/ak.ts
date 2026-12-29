// Alaska's results (`ak-doe-results`, PIPE-results-state): the Division of Elections' results page
// lists each election from 2022 on in a table (`2024 General Election`, `November 5, 2024`) with a
// link to the election's page, and from 2024 on that page links a precinct export of the election
// management system (`ENRbyPrecinct.csv`, `GA_ENR_Precinct_State_of_Alaska.csv`): a row per
// precinct and choice with `Contest_title`, `candidate_name`, `Party_Code` and `total_votes`. The
// 2022 elections publish only report text and XML exports, the regional school board (REAA)
// elections only summary reports, and the elections before 2022 sit behind the page's search form,
// so those are not read. The export has no write-in line, so a contest's write-in total is 0.
// Ballot measures and judges' retention (`YES`/`NO`) are no contests. A general election from 2022
// on is ranked-choice: the export holds first choices only, so a contest is kept only when its
// leader holds more than half of the contest's ballots less under- and overvotes (no further round
// can then change the result); the others' final rounds are published only as PDF reports. A
// primary from 2022 on is the open top-four primary, so its contests carry a seat count of 4.
// Contests resolve through the contest inventory (PIPE-contest-inventory), and the contests it does
// not place, every contest of these exports, through the Alaska results contest map
// (contest-maps/ak.ts).
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
} from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'ak-doe-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const AK_RESULTS_URL = 'https://www.elections.alaska.gov/election-results/';

/**
 * Whole status phrase printed on Alaska Division of Elections election pages once results are
 * official (`<p><em>Results Status: <span>Official</span></em>`). Never match bare "Official" or
 * "certified" because every page prints "certified results" in navigation/footer copy.
 */
export const AK_CERTIFIED_LABEL = 'Results Status: Official';

/** Header phrase printed on page 1 of official regional educational attendance area (REAA) summary PDFs. */
export const AK_REAA_CERTIFIED_LABEL = 'OFFICIAL Results';

/** The archive is read from 2018 on (D-1016); the results page itself lists 2022 on. */
const HISTORY_FROM = '2018-01-01';
/**
 * Ranked-choice general elections and the open top-four primary (in August; four candidates
 * advance from each contest) start in 2022 (Ballot Measure 2, 2020).
 */
const RANKED_CHOICE_FROM = '2022-01-01';
const TOP_FOUR = 4;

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

/** The columns the reader needs, by name. */
const COLUMNS = [
  'Precinct_name',
  'Contest_title',
  'Contest_party_name',
  'candidate_name',
  'Party_Code',
  'total_ballots',
  'total_votes',
  'total_under_votes',
  'total_over_votes',
] as const;

/** A choice of a ballot measure or a judge's retention: such a contest is no contest. */
const QUESTION_CHOICE = /^(?:yes|no)$/iu;
/** A precinct export's file name. */
const PRECINCT_EXPORT = /(?:ENRbyPrecinct|GA_ENR_Precinct_[A-Za-z_]+)\.csv$/u;

function fail(message: string): never {
  throw new ResultsFormatError(SOURCE_ID, message);
}

export type AkElection = { readonly name: string; readonly date: string; readonly url: string };

/** The results page's table: each election's name, date and page. */
export function akElections(html: string): readonly AkElection[] {
  const $ = load(html);
  const out: AkElection[] = [];
  $('tr').each((_, tr) => {
    const cells = $(tr).find('td');
    if (cells.length < 2) return;
    const name = $(cells[0]).text().replace(/\s+/gu, ' ').trim();
    const when = /^(?<m>[A-Z][a-z]+) (?<d>\d{1,2}), (?<y>\d{4})$/u.exec(
      $(cells[1]).text().replace(/\s+/gu, ' ').trim(),
    );
    const month = MONTHS.indexOf(when?.groups?.['m'] ?? '');
    const href = $(tr).find('a[href*="/election-results/e/"]').attr('href');
    if (when === null || month < 0 || href === undefined) return;
    const day = (when.groups?.['d'] ?? '').padStart(2, '0');
    out.push({
      name,
      date: `${when.groups?.['y'] ?? ''}-${String(month + 1).padStart(2, '0')}-${day}`,
      url: new URL(href, AK_RESULTS_URL).href,
    });
  });
  return out;
}

/** The precinct export an election's page links, or null. */
export function akPrecinctExport(html: string, pageUrl: string): string | null {
  const $ = load(html);
  const found = new Set<string>();
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    if (PRECINCT_EXPORT.test(href)) found.add(new URL(href, pageUrl).href);
  });
  if (found.size > 1) fail('an election page links several precinct exports');
  const [url] = found;
  return url ?? null;
}

type Contest = {
  readonly accumulator: ContestAccumulator;
  /** The contest's ballots less under- and overvotes, over its precincts. */
  counted: number;
  readonly precincts: Set<string>;
};

/** The export's contests summed over its precincts. */
export function parseAkExport(text: string, date: string): readonly ContestTally[] {
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    fail('the export is not a well-formed CSV file');
  }
  const [header, ...rows] = records;
  if (header === undefined) fail('the export is empty');
  const at = new Map(header.map((name, index) => [name.trim(), index]));
  for (const column of COLUMNS) {
    if (!at.has(column)) fail(`the export has no column ${column}`);
  }
  const cell = (row: readonly string[], column: (typeof COLUMNS)[number]): string =>
    cleanCell(row[at.get(column) ?? -1]);
  const count = (row: readonly string[], column: (typeof COLUMNS)[number]): number => {
    const value = countCell(SOURCE_ID, row[at.get(column) ?? -1]);
    if (value === null) fail(`a row has no ${column}`);
    return value;
  };
  const ballotMeasure2 = date >= RANKED_CHOICE_FROM;
  const rankedChoice = ballotMeasure2 && date.slice(5, 7) === '11';
  const magnitude = ballotMeasure2 && date.slice(5, 7) === '08' ? TOP_FOUR : null;
  const contests = new Map<string, Contest>();
  const choices = new Map<string, string[]>();
  for (const row of rows) {
    const title = cell(row, 'Contest_title');
    if (title === '') fail('a row has no contest title');
    const party = cell(row, 'Contest_party_name');
    const key = `${title}\n${party}`;
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = {
        accumulator: new ContestAccumulator(title, {
          districtText: null,
          partyText: party === '' ? null : party,
          electionLabel: null,
        }),
        counted: 0,
        precincts: new Set(),
      };
      contests.set(key, contest);
    }
    const precinct = cell(row, 'Precinct_name');
    if (!contest.precincts.has(precinct)) {
      // Each row repeats its precinct's ballot counts for the contest.
      contest.precincts.add(precinct);
      contest.counted +=
        count(row, 'total_ballots') -
        count(row, 'total_under_votes') -
        count(row, 'total_over_votes');
    }
    const choice = cell(row, 'candidate_name');
    choices.set(key, [...(choices.get(key) ?? []), choice]);
    const partyCode = cell(row, 'Party_Code');
    contest.accumulator.add({
      choice,
      namedWriteIn: null,
      partyText: partyCode === '' ? null : partyCode,
      votes: count(row, 'total_votes'),
      place: null,
      magnitude,
    });
  }
  const tallies: ContestTally[] = [];
  for (const [key, contest] of contests) {
    if ((choices.get(key) ?? []).every((choice) => QUESTION_CHOICE.test(choice))) continue;
    const tally = contest.accumulator.tally(SOURCE_ID);
    if (rankedChoice) {
      const lead = Math.max(0, ...tally.candidates.map((c) => c.votes));
      // A leader short of a majority of first choices goes to further rounds the export lacks.
      if (lead * 2 <= contest.counted) continue;
    }
    tallies.push(tally);
  }
  return sortTallies(tallies);
}

type Listed = { readonly date: string; readonly url: string; readonly pageUrl: string };

const electionsByRun = new WeakMap<RunContext, Promise<readonly Listed[] | null>>();
/** Election page URL remembered for each precinct export URL seen in `runElections`. */
const electionPageByExportUrl = new Map<string, string>();

/**
 * The Division of Elections election page carrying `Results Status: Official` for a stored
 * precinct export URL, or null for an unrecognized URL.
 */
export function akElectionPageUrl(exportUrl: string): string | null {
  const remembered = electionPageByExportUrl.get(exportUrl);
  if (remembered !== undefined) return remembered;
  let parsed: URL;
  try {
    parsed = new URL(exportUrl);
  } catch {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== 'www.elections.alaska.gov') return null;
  const match = /^\/(?:results|enr)\/([A-Za-z0-9_-]+)\//u.exec(parsed.pathname);
  if (match?.[1] === undefined) return null;
  return `https://www.elections.alaska.gov/election-results/e/?id=${match[1].toLowerCase()}`;
}

/** True when `exportUrl` is a regional school (REAA) summary PDF whose page 1 carries `OFFICIAL Results`. */
export function isAkReaaSummaryPdf(exportUrl: string): boolean {
  return /\/results\/\d{2}reaa\/[^/]+\.pdf$/iu.test(exportUrl);
}

/** The listed elections from 2018 on whose page links a precinct export. */
function runElections(ctx: RunContext): Promise<readonly Listed[] | null> {
  let elections = electionsByRun.get(ctx);
  if (elections === undefined) {
    elections = (async () => {
      const page = await fetchPage(ctx, SOURCE, AK_RESULTS_URL);
      if (page === null) return null;
      const out: Listed[] = [];
      for (const election of akElections(decodeText(page.bytes))) {
        if (election.date < HISTORY_FROM) continue;
        const detail = await fetchPage(ctx, SOURCE, election.url);
        const url =
          detail === null ? null : akPrecinctExport(decodeText(detail.bytes), election.url);
        if (url !== null) {
          electionPageByExportUrl.set(url, election.url);
          out.push({ date: election.date, url, pageUrl: election.url });
        }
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
  state: 'AK',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: AK_CERTIFIED_LABEL,
  parserVersion: 1,

  certifiedLabelFor(stored: StoredExport): string | null {
    return isAkReaaSummaryPdf(stored.url) ? AK_REAA_CERTIFIED_LABEL : AK_CERTIFIED_LABEL;
  },

  certifiedLabelUrl(stored: StoredExport): string | null {
    return isAkReaaSummaryPdf(stored.url) ? null : akElectionPageUrl(stored.url);
  },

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
    if (elections === null) throw new ResultsFetchError(SOURCE_ID, 'results_page_not_found');
    const onDate = elections.filter((e) => e.date === date);
    const [election] = onDate;
    if (election === undefined) return null;
    if (onDate.length > 1) throw new ResultsFetchError(SOURCE_ID, 'two_elections_one_date');
    const fileName = election.url.slice(election.url.lastIndexOf('/') + 1);
    return downloadExport(ctx, SOURCE, { date, url: election.url, fileName, previous });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseAkExport(decodeText(raw), date));
  },
};

export const akResults: StateResultsSource = SOURCE;
