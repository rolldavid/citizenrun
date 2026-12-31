// Virginia's results exports (`va-results`): the Department of Elections' historical elections
// database. Its search page lists every election (an "event" per date and type); the database's
// CSV download of a search limited to a date's events holds each contest of the date by locality
// and precinct (PIPE-results-state, VA row). One page request and one download per date.
import { parse as parseCsv } from 'csv-parse/sync';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, countCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['va-results'] as const;

const SOURCE_ID = 'va-results';
export const VA_SEARCH_URL = 'https://historical.elections.virginia.gov/search';
const VA_DOWNLOAD_URL = 'https://va2.elstats.civera.com/api/download_search.csv';
export const VA_HISTORY_FROM = '2018-01-01';

/** The header of the database's search download, from the saved file. */
export const VA_RESULTS_COLUMNS: readonly string[] = [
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
];

/** The 30-column header with trailing division hierarchy columns used by newer VA search downloads. */
export const VA_RESULTS_COLUMNS_30: readonly string[] = [
  ...VA_RESULTS_COLUMNS,
  'hierarchy_division_type_1',
  'hierarchy_division_name_1',
  'hierarchy_division_type_2',
  'hierarchy_division_name_2',
];

function isKnownVaHeader(header: readonly string[]): boolean {
  const matches = (expected: readonly string[]): boolean =>
    header.length === expected.length && header.every((name, i) => name === expected[i]);
  return matches(VA_RESULTS_COLUMNS) || matches(VA_RESULTS_COLUMNS_30);
}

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

export type VaEvent = { readonly id: number; readonly date: string; readonly label: string };

const NextDataSchema = z.object({
  props: z.object({
    pageProps: z.object({
      suggestions: z.object({
        events: z.array(z.object({ id: z.int().min(1), name: z.string() })),
      }),
    }),
  }),
});

/** The database's elections from its search page: `2025 Nov 04 - General` is event 540 of 2025-11-04. */
export function vaEvents(html: string): readonly VaEvent[] {
  const $ = load(html);
  const json = $('script#__NEXT_DATA__').text();
  let data;
  try {
    data = NextDataSchema.parse(JSON.parse(json));
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the search page carries no list of elections');
  }
  const events: VaEvent[] = [];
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
export function vaDownloadUrl(eventIds: readonly number[]): string {
  const search = {
    global: { events: [...eventIds].sort((a, b) => a - b) },
    ballotQuestions: { text: '', types: [], number: '', divisions: [] },
    contests: { candidates: [], divisions: [], offices: [] },
    specialElectionsOnly: false,
    voterStats: false,
    stages: [],
  };
  return `${VA_DOWNLOAD_URL}?search=${encodeURIComponent(JSON.stringify(search))}`;
}

const eventsByRun = new WeakMap<RunContext, Promise<readonly VaEvent[] | null>>();

/** The search page's elections, read once per run. */
function runEvents(ctx: RunContext): Promise<readonly VaEvent[] | null> {
  let events = eventsByRun.get(ctx);
  if (events === undefined) {
    events = fetchPage(ctx, vaResults, VA_SEARCH_URL).then((page) =>
      page === null ? null : vaEvents(decodeText(page.bytes)),
    );
    eventsByRun.set(ctx, events);
  }
  return events;
}

type Row = Readonly<Record<string, string>>;

/** The division level a contest is summed at: its localities, else its precincts, else its one level. */
function rowsToSum(rows: readonly Row[]): readonly Row[] {
  for (const level of ['Locality', 'Precinct']) {
    const atLevel = rows.filter((row) => row['division_type'] === level);
    if (atLevel.length > 0) return atLevel;
  }
  const levels = new Set(rows.map((row) => row['division_type']));
  if (levels.size !== 1) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'a contest is reported at several levels the reader does not know',
    );
  }
  return rows;
}

function cell(row: Row, name: string): string {
  return (row[name] ?? '').trim();
}

function normalizeCandidateLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

const VA_DATA_ROW_PREFIX = /^\d+,\d+,\d{4}-\d{2}-\d{2},/u;

/** True when a final line looks like a vendor error message rather than a truncated CSV data row. */
function isTrailingVendorErrorLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === '') return false;
  if (VA_DATA_ROW_PREFIX.test(trimmed)) return false;
  return (
    /\b(?:error|exception|timeout|timed out|unavailable|internal server|bad gateway|gateway|failed|traceback|stack|fatal|proxy|upstream|limit exceeded)\b/iu.test(
      trimmed,
    ) ||
    /^<[!a-z]/iu.test(trimmed) ||
    (/^\{.*\}$/u.test(trimmed) && /error|message|status/iu.test(trimmed))
  );
}

/**
 * Namespaces a Virginia source candidate token strictly by issuer, election, contest, district,
 * and term class so a reused source `candidate_id` can never act as a cross-election person ID.
 */
export function vaScopedCandidateId(input: {
  readonly election: string;
  readonly contest: string;
  readonly district: string;
  readonly termClass: string;
  readonly candidateId: string;
}): string | null {
  const token = input.candidateId.trim();
  if (token === '') return null;
  const part = (value: string): string => value.trim().toLowerCase().replace(/\s+/gu, ' ');
  return [
    'va-elect',
    part(input.election),
    part(input.contest),
    part(input.district),
    part(input.termClass),
    token,
  ].join('|');
}

/** A scoped Virginia `candidate_id` that appeared with incompatible normalized names in one export. */
export type VaCandidateIdCollision = {
  readonly scopedId: string;
  readonly names: readonly string[];
};

/**
 * Detects incompatible candidate names sharing the same scoped Virginia candidate token.
 * Cross-election or cross-contest reuse produces distinct scoped IDs and never merges people;
 * within-scope incompatible names are returned so callers can hold them instead of merging.
 */
export function detectVaCandidateIdCollisions(
  rows: readonly {
    readonly election: string;
    readonly contest: string;
    readonly district: string;
    readonly termClass: string;
    readonly candidateId: string;
    readonly candidateName: string;
  }[],
): readonly VaCandidateIdCollision[] {
  const namesByScopedId = new Map<string, Map<string, string>>();
  for (const row of rows) {
    const scopedId = vaScopedCandidateId(row);
    if (scopedId === null) continue;
    const norm = normalizeCandidateLabel(row.candidateName);
    if (norm === '' || norm === 'write ins' || norm === 'write in') continue;
    let map = namesByScopedId.get(scopedId);
    if (map === undefined) {
      map = new Map<string, string>();
      namesByScopedId.set(scopedId, map);
    }
    if (!map.has(norm)) {
      map.set(norm, row.candidateName.trim());
    }
  }
  const collisions: VaCandidateIdCollision[] = [];
  for (const [scopedId, nameMap] of namesByScopedId) {
    if (nameMap.size > 1) {
      collisions.push({
        scopedId,
        names: [...nameMap.values()].sort(),
      });
    }
  }
  return collisions.sort((a, b) =>
    a.scopedId < b.scopedId ? -1 : a.scopedId > b.scopedId ? 1 : 0,
  );
}

/**
 * Parses one Virginia search download together with any held within-scope `candidate_id`
 * collisions. Rows whose scoped `(issuer, election, contest, district, termClass, candidate_id)`
 * maps to incompatible candidate names are held out of tallies rather than silently merged.
 */
export function parseVaTextWithDiagnostics(
  text: string,
  date: string,
  onTrailingErrorLine?: (info: { readonly date: string; readonly rowsKept: number }) => void,
): {
  readonly tallies: readonly ContestTally[];
  readonly heldCollisions: readonly VaCandidateIdCollision[];
} {
  const parseStrict = (csvText: string): string[][] =>
    parseCsv(csvText, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });

  let rows: string[][];
  try {
    rows = parseStrict(text);
  } catch {
    // Some historical exports (such as November 2022) end with a single trailing vendor error line
    // after all valid data rows. Accept that single final error line only when every preceding
    // line parses cleanly under strict CSV rules.
    const rawLines = text.split(/\r?\n/u);
    let lastNonEmpty = rawLines.length - 1;
    while (lastNonEmpty >= 0 && (rawLines[lastNonEmpty] ?? '').trim() === '') {
      lastNonEmpty -= 1;
    }
    const trailing = lastNonEmpty >= 2 ? (rawLines[lastNonEmpty] ?? '') : '';
    if (!isTrailingVendorErrorLine(trailing)) {
      throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
    }
    try {
      rows = parseStrict(rawLines.slice(0, lastNonEmpty).join('\n'));
    } catch {
      throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
    }
    const rowsKept = Math.max(0, rows.length - 1);
    if (rowsKept === 0) {
      throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
    }
    if (onTrailingErrorLine !== undefined) {
      onTrailingErrorLine({ date, rowsKept });
    } else {
      process.stderr.write(
        `${JSON.stringify({
          level: 'warn',
          event: 'va_results.trailing_error_line_ignored',
          date,
          rowsKept,
        })}\n`,
      );
    }
  }
  const [header, ...body] = rows;
  if (header === undefined || !isKnownVaHeader(header)) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const byContest = new Map<string, Row[]>();
  const scopedInputs: {
    readonly election: string;
    readonly contest: string;
    readonly district: string;
    readonly termClass: string;
    readonly candidateId: string;
    readonly candidateName: string;
  }[] = [];
  for (const values of body) {
    const row: Row = Object.fromEntries(header.map((name, i) => [name, values[i] ?? '']));
    // Ballot questions are not candidate contests, and a row of another date is not this export's.
    if (cell(row, 'question_text') !== '' || !cell(row, 'election_date').startsWith(date)) continue;
    const id = cell(row, 'contest_id');
    if (id === '' || cell(row, 'office_name') === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a candidate row names no contest or office');
    }
    const list = byContest.get(id) ?? [];
    list.push(row);
    byContest.set(id, list);
    scopedInputs.push({
      election: cell(row, 'election_id') || date,
      contest: id,
      district: cell(row, 'district_id') || cell(row, 'district_name'),
      termClass: cell(row, 'office_modifier') || cell(row, 'election_type') || 'regular',
      candidateId: cell(row, 'candidate_id'),
      candidateName: cell(row, 'candidate_name'),
    });
  }
  const heldCollisions = detectVaCandidateIdCollisions(scopedInputs);
  const collidingScopedIds = new Set(heldCollisions.map((item) => item.scopedId));

  const tallies: ContestTally[] = [];
  for (const contestRows of byContest.values()) {
    const first = contestRows[0];
    if (first === undefined) continue;
    const localities = new Set(
      contestRows
        .filter((row) => row['division_type'] === 'Locality')
        .map((row) => cell(row, 'division_name')),
    );
    const [locality] = localities;
    const jurisdiction =
      localities.size === 1 && locality !== undefined && locality !== '' ? locality : null;
    let district: string | null = cell(first, 'district_name') || null;
    if (cell(first, 'district_type') === 'State') {
      // A statewide contest's district is the Commonwealth itself.
      district = null;
    } else if (
      district !== null &&
      jurisdiction !== null &&
      district.startsWith(`${jurisdiction} - `)
    ) {
      // `Fairfax County - Braddock`: the locality is the contest's jurisdiction, the rest its district.
      district = district.slice(jurisdiction.length + 3).trim() || null;
    }
    const modifier = cell(first, 'office_modifier');
    const contest = new ContestAccumulator(
      modifier === '' ? cell(first, 'office_name') : `${cell(first, 'office_name')} ${modifier}`,
      {
        districtText: district,
        partyText: cell(first, 'primary_party') || null,
        electionLabel: cell(first, 'election_type') || null,
      },
    );
    let addedRows = 0;
    for (const row of rowsToSum(contestRows)) {
      const scopedId = vaScopedCandidateId({
        election: cell(row, 'election_id') || date,
        contest: cell(row, 'contest_id'),
        district: cell(row, 'district_id') || cell(row, 'district_name'),
        termClass: cell(row, 'office_modifier') || cell(row, 'election_type') || 'regular',
        candidateId: cell(row, 'candidate_id'),
      });
      if (scopedId !== null && collidingScopedIds.has(scopedId)) {
        continue;
      }
      contest.add({
        choice: cell(row, 'candidate_name'),
        // The database marks no named write-in candidate; its write-in line is `Write-Ins`.
        namedWriteIn: null,
        partyText: cell(row, 'candidate_party_name') || null,
        votes: countCell(SOURCE_ID, row['votes']) ?? 0,
        place: null,
        magnitude: countCell(SOURCE_ID, row['number_seats']),
      });
      addedRows += 1;
    }
    if (addedRows > 0) {
      tallies.push(contest.tally(SOURCE_ID, jurisdiction));
    }
  }
  return { tallies: sortTallies(tallies), heldCollisions };
}

/** The tallies of one date's download: each contest's candidate rows summed at one division level. */
export function parseVaText(
  text: string,
  date: string,
  onTrailingErrorLine?: (info: { readonly date: string; readonly rowsKept: number }) => void,
): readonly ContestTally[] {
  return parseVaTextWithDiagnostics(text, date, onTrailingErrorLine).tallies;
}

export const vaResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'VA',
  status: 'export',
  resolver: 'inventory',
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const events = await runEvents(ctx);
    if (events === null) return null;
    return [...new Set(events.map((event) => event.date))]
      .filter((date) => date >= VA_HISTORY_FROM)
      .sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const events = await runEvents(ctx);
    if (events === null) {
      throw new ResultsFetchError(SOURCE_ID, 'search_page_not_found');
    }
    const ids = events.filter((event) => event.date === date).map((event) => event.id);
    if (ids.length === 0) {
      return null;
    }
    return downloadExport(ctx, vaResults, {
      date,
      url: vaDownloadUrl(ids),
      fileName: 'download_search.csv',
      previous,
    });
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseVaText(decodeText(raw), date));
  },
};
