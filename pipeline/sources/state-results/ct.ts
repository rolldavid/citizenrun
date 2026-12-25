// Connecticut's results (`ct-sots-results`, PIPE-results-state): the Secretary of the State's
// elections database, an ElectionStats site. Its search page lists every election it holds (an
// "event" per date and type: generals, primaries, municipal elections in May, November and
// December, and specials); the database's CSV download of a search limited to a date's events holds
// each contest of the date by town and polling place, municipal offices included. One page request
// per run and one download per date. Vermont's archive runs on the same software (vt.ts), so the
// reader of the database is written here once for both.
//
// Each contest is summed at its town level when it has town rows, else at its polling-place (or
// precinct) level: the polling-place rows of a town that also has town rows repeat under a second
// parent and would count twice. A candidate on two party lines (Connecticut's cross-endorsement)
// has a row per line, which are summed. The Connecticut database writes a seat count of 1 for every
// contest, boards that elect several members included, so its seat count is not read there.
import { parse as parseCsv } from 'csv-parse/sync';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, countCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type {
  ContestTally,
  ResultsSourceId,
  ResultsState,
  StateResultsSource,
  StoredExport,
} from './types.ts';

/** The header of the database's search download, the same in every saved file. */
export const CIVERA_COLUMNS: readonly string[] = [
  'contest_id',
  'election_id',
  'election_date',
  'election_type',
  'primary_party',
  'question_text',
  'question_type',
  'office_id',
  'office_name',
  'office_modifier',
  'district_id',
  'district_type',
  'district_name',
  'candidate_id',
  'candidate_name',
  'retention_candidate_id',
  'retention_candidate_name',
  'division_id',
  'division_type',
  'division_name',
  'vote_channel',
  'is_winner',
  'number_seats',
  'candidate_party_id',
  'candidate_party_name',
  'votes',
  'hierarchy_division_type_1',
  'hierarchy_division_name_1',
  'hierarchy_division_type_2',
  'hierarchy_division_name_2',
];

/** The database's line for a candidate it could not name; only ever seen with no votes. */
const UNKNOWN_CANDIDATE = 'Unknown Candidate';

/** The town level of both databases. */
const TOWN = 'City/Town';

const MONTHS: Readonly<Record<string, string>> = {
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
};

export type CiveraConfig = {
  readonly sourceId: string;
  readonly state: ResultsState;
  /** The search page whose `__NEXT_DATA__` lists the elections. */
  readonly searchUrl: string;
  /** The search download's endpoint. */
  readonly downloadUrl: string;
  /** The division level a contest is summed at when it has no town rows. */
  readonly belowTown: string;
  /** False where the database writes one seat for every contest (Connecticut). */
  readonly readsSeatCount: boolean;
  /** The oldest election date read (D-1016). */
  readonly historyFrom: string;
};

export type CiveraEvent = { readonly id: number; readonly date: string; readonly label: string };

const NextDataSchema = z.object({
  props: z.object({
    pageProps: z.object({
      suggestions: z.object({
        events: z.array(z.object({ id: z.int().min(1), name: z.string() })),
      }),
    }),
  }),
});

/** The database's elections from its search page: `2023 Nov 07 - General` is one event of 2023-11-07. */
export function civeraEvents(sourceId: string, html: string): readonly CiveraEvent[] {
  const $ = load(html);
  const json = $('script#__NEXT_DATA__').text();
  let data;
  try {
    data = NextDataSchema.parse(JSON.parse(json));
  } catch {
    throw new ResultsFormatError(sourceId, 'the search page carries no list of elections');
  }
  const events: CiveraEvent[] = [];
  for (const event of data.props.pageProps.suggestions.events) {
    const match = /^(?<y>\d{4}) (?<m>[A-Z][a-z]{2}) (?<d>\d{2}) - (?<label>.+)$/u.exec(event.name);
    const month = MONTHS[match?.groups?.['m'] ?? ''];
    if (match === null || month === undefined) continue;
    events.push({
      id: event.id,
      date: `${match.groups?.['y'] ?? ''}-${month}-${match.groups?.['d'] ?? ''}`,
      label: (match.groups?.['label'] ?? '').trim(),
    });
  }
  return events;
}

/** The search download of the given events, with the page's own empty filters beside them. */
export function civeraDownloadUrl(downloadUrl: string, eventIds: readonly number[]): string {
  const search = {
    global: { events: [...eventIds].sort((a, b) => a - b) },
    ballotQuestions: { text: '', types: [], number: '', divisions: [] },
    contests: { candidates: [], divisions: [], offices: [] },
    specialElectionsOnly: false,
    voterStats: false,
    stages: [],
  };
  return `${downloadUrl}?search=${encodeURIComponent(JSON.stringify(search))}`;
}

type Row = Readonly<Record<string, string>>;

function cell(row: Row, name: string): string {
  return (row[name] ?? '').trim();
}

/** The town a row belongs to: its own name at the town level, else its first parent's when that is a town. */
function townOf(row: Row): string | null {
  if (row['division_type'] === TOWN) return cell(row, 'division_name') || null;
  if (row['hierarchy_division_type_1'] === TOWN)
    return cell(row, 'hierarchy_division_name_1') || null;
  return null;
}

/** The rows a contest is summed over: its town rows, else its rows at the level below the town. */
function rowsToSum(config: CiveraConfig, rows: readonly Row[]): readonly Row[] {
  for (const level of [TOWN, config.belowTown]) {
    const atLevel = rows.filter((row) => row['division_type'] === level);
    if (atLevel.length > 0) return atLevel;
  }
  throw new ResultsFormatError(
    config.sourceId,
    'a contest is reported at a level the reader does not know',
  );
}

/** District kinds that span several towns; a contest of any other kind is one town's. */
const MULTI_TOWN_DISTRICTS: ReadonlySet<string> = new Set([
  'State',
  'County',
  'County District',
  'Countywide',
  'Representative in Congress District',
  'U.S. House District',
  'Congressional District',
  'State Senate District',
  'State Senatorial District',
  'Senatorial District',
  'State Representative District',
  'Representative District',
  'State House District',
  'Judge of Probate District',
  'Probate District',
  'High Bailiff District',
  'Assistant Judge District',
  'School District',
  'Union School District',
  'Unified Union School District',
]);

const ROW_KEY = [
  'division_id',
  'candidate_id',
  'candidate_name',
  'candidate_party_id',
  'vote_channel',
];

/** The rows once each: a division the database lists under two parents repeats its rows exactly. */
function distinctRows(id: string, rows: readonly Row[]): readonly Row[] {
  const seen = new Map<string, string>();
  const out: Row[] = [];
  for (const row of rows) {
    const key = ROW_KEY.map((name) => cell(row, name)).join('|');
    const votes = cell(row, 'votes');
    const known = seen.get(key);
    if (known === undefined) {
      seen.set(key, votes);
      out.push(row);
    } else if (known !== votes) {
      throw new ResultsFormatError(id, 'a division carries two different counts for one candidate');
    }
  }
  return out;
}

/** One contest's tally over the given rows; `ownVotesOnly` leaves out candidates with no votes in them. */
function tallyOf(
  config: CiveraConfig,
  first: Row,
  rows: readonly Row[],
  ownVotesOnly: boolean,
): ContestTally {
  const id = config.sourceId;
  // A statewide contest's district is the State itself.
  const district =
    cell(first, 'district_type') === 'State' ? null : cell(first, 'district_name') || null;
  const modifier = cell(first, 'office_modifier');
  const contest = new ContestAccumulator(
    modifier === '' ? cell(first, 'office_name') : `${cell(first, 'office_name')} ${modifier}`,
    {
      districtText: district,
      partyText: cell(first, 'primary_party') || null,
      electionLabel: cell(first, 'election_type') || null,
    },
  );
  const votesOf = new Map<string, number>();
  for (const row of rows) {
    const name = cell(row, 'candidate_name');
    votesOf.set(name, (votesOf.get(name) ?? 0) + (countCell(id, row['votes']) ?? 0));
  }
  for (const row of rows) {
    const name = cell(row, 'candidate_name');
    const votes = countCell(id, row['votes']) ?? 0;
    if (name === UNKNOWN_CANDIDATE) {
      if (votes !== 0) {
        throw new ResultsFormatError(
          id,
          'votes are counted for a candidate the export does not name',
        );
      }
      continue;
    }
    if (ownVotesOnly && votesOf.get(name) === 0) continue;
    contest.add({
      choice: name,
      // The database marks no named write-in candidate; its count lines (`Total Votes Cast`,
      // `Total Ballots Cast`, `Overvotes`, `Undervotes`) are no candidates and `Write-Ins` is
      // the aggregated write-in line.
      namedWriteIn: null,
      partyText: cell(row, 'candidate_party_name') || null,
      votes,
      place: townOf(row),
      magnitude: config.readsSeatCount ? countCell(id, row['number_seats']) : null,
    });
  }
  // Polling-place rows that name no parent town leave the town to the district: a town's own
  // district is named for it, and a town's subdivision is `Milford - 01`.
  if (contest.places.size === 0) return contest.tally(id, districtTown(first));
  return contest.tally(id);
}

function districtTown(row: Row): string | null {
  const name = cell(row, 'district_name');
  switch (cell(row, 'district_type')) {
    case TOWN:
      return name || null;
    case 'City/Town Subdivision':
      return /^(?<town>.+?) - /u.exec(name)?.groups?.['town'] ?? null;
    default:
      return null;
  }
}

/**
 * The tallies of one date's download: each contest's candidate rows summed at one division level,
 * the one town its rows name as its jurisdiction. Ballot questions and rows of another date are
 * left out.
 */
export function parseCiveraText(
  config: CiveraConfig,
  text: string,
  date: string,
): readonly ContestTally[] {
  const id = config.sourceId;
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(id, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== CIVERA_COLUMNS.length ||
    header.some((name, i) => name !== CIVERA_COLUMNS[i])
  ) {
    throw new ResultsFormatError(id, 'the export has a header the reader does not know');
  }
  const byContest = new Map<string, Row[]>();
  for (const values of body) {
    const row: Row = Object.fromEntries(CIVERA_COLUMNS.map((name, i) => [name, values[i] ?? '']));
    if (cell(row, 'question_text') !== '' || !cell(row, 'election_date').startsWith(date)) continue;
    // A row of no office is a ballot question whose text the database left out (a Yes and a No
    // line of a 2025 Norwalk question).
    if (cell(row, 'office_name') === '') continue;
    const contestId = cell(row, 'contest_id');
    if (contestId === '') throw new ResultsFormatError(id, 'a candidate row names no contest');
    const list = byContest.get(contestId) ?? [];
    list.push(row);
    byContest.set(contestId, list);
  }
  const tallies: ContestTally[] = [];
  for (const contestRows of byContest.values()) {
    const first = contestRows[0];
    if (first === undefined) continue;
    const summed = distinctRows(id, rowsToSum(config, contestRows));
    const towns = new Set(summed.map(townOf).filter((town): town is string => town !== null));
    // A town office the database files under one contest for several towns (the 2023 Board of
    // Aldermen districts of five cities) is one contest per town; a candidate belongs to the towns
    // where the candidate has votes.
    const perTown = towns.size > 1 && !MULTI_TOWN_DISTRICTS.has(cell(first, 'district_type'));
    const groups = perTown
      ? [...towns].map((town) => summed.filter((row) => townOf(row) === town))
      : [summed];
    for (const group of groups) tallies.push(tallyOf(config, first, group, perTown));
  }
  return sortTallies(tallies);
}

/** An ElectionStats database as a results source: one search page per run, one download per date. */
export function civeraSource(config: CiveraConfig): StateResultsSource {
  const eventsByRun = new WeakMap<RunContext, Promise<readonly CiveraEvent[] | null>>();
  const source: StateResultsSource = {
    // The id joins ResultsSourceId when the reader is registered.
    id: config.sourceId as ResultsSourceId,
    state: config.state,
    status: 'export',
    resolver: 'inventory',
    // No certified label of the database is recorded.
    certifiedLabel: null,
    // 3: keep Vermont senatorial, representative, and union school districts intact across towns.
    parserVersion: 3,

    async listDates(ctx: RunContext): Promise<readonly string[] | null> {
      const events = await runEvents(ctx);
      if (events === null) return null;
      return [...new Set(events.map((event) => event.date))]
        .filter((date) => date >= config.historyFrom)
        .sort();
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      const events = await runEvents(ctx);
      if (events === null) {
        throw new ResultsFetchError(config.sourceId, 'search_page_not_found');
      }
      const ids = events.filter((event) => event.date === date).map((event) => event.id);
      if (ids.length === 0) return null;
      return downloadExport(ctx, source, {
        date,
        url: civeraDownloadUrl(config.downloadUrl, ids),
        fileName: 'download_search.csv',
        previous,
      });
    },

    parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(() => parseCiveraText(config, decodeText(raw), date));
    },
  };

  /** The search page's elections, read once per run. */
  function runEvents(ctx: RunContext): Promise<readonly CiveraEvent[] | null> {
    let events = eventsByRun.get(ctx);
    if (events === undefined) {
      events = fetchPage(ctx, source, config.searchUrl).then((page) =>
        page === null ? null : civeraEvents(config.sourceId, decodeText(page.bytes)),
      );
      eventsByRun.set(ctx, events);
    }
    return events;
  }

  return source;
}

const SOURCE_ID: string = 'ct-sots-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const CT_CONFIG: CiveraConfig = {
  sourceId: SOURCE_ID,
  state: 'CT',
  searchUrl: 'https://electionhistory.ct.gov/search',
  downloadUrl: 'https://ct.elstats.civera.com/api/download_search.csv',
  belowTown: 'Polling Place',
  readsSeatCount: false,
  historyFrom: '2018-01-01',
};

export const ctResults: StateResultsSource = civeraSource(CT_CONFIG);

export const SOURCE: StateResultsSource = ctResults;
