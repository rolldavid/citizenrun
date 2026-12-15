// Hawaii's results (`hi-oe-results`): the Office of Elections' media file of each primary and
// general election, every contest by precinct, county offices included (PIPE-results-state). The
// files of 2024 on sit under `elections.hawaii.gov/wp-content/results/<year> <General|Primary>/`,
// linked from the results page; those of 2018 to 2022 under
// `files.hawaii.gov/elections/files/results/<year>/<general|primary>/`. The file names no county,
// and a county contest's title is often the office alone (`Mayor`), so its jurisdiction is left
// unknown. One download per date. The State of Hawaii's terms forbid automated access
// (data/sources.yaml marks the entry link only, so the fetcher refuses both hosts): the source
// ships as `terms` and makes no request until the Office of Elections permits it (OI-local-fetches).
import { SATURDAY, novemberElectionDay, nthWeekdayOfMonth, rulesFor } from '@citizenrun/rules';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'hi-oe-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

/** The first year the media files are read for (D-1016). */
export const HI_HISTORY_FROM = 2018;

const COMMON_COLUMNS = [
  'Precinct_Name',
  'Split_Name',
  'precinct_splitId',
  'Reg_voters',
  'Ballots',
  'Reporting',
  'Contest_id',
  'Contest_title',
  'Contest_party',
  'Choice_id',
  'Candidate_name',
  'Choice_party',
  'Candidate_Type',
] as const;

/** The header of each saved layout, after its leading `#` and quotes: 2018 and 2020, then 2022 on. */
export const HI_LAYOUTS: readonly (readonly string[])[] = [
  [...COMMON_COLUMNS, 'Absentee_votes', 'Early_votes', 'Election_Votes'],
  [...COMMON_COLUMNS, 'Mail votes', 'In-Person votes'],
];

/** Lines before the header, as the files of 2022 on write them. */
const PREAMBLE = [/^Format#1$/u, /^Column1(?:\tColumn\d+)*$/u, /^#FormatVersion 1$/u] as const;

/** The candidate type every saved row carries. */
const CANDIDATE = 'C';

/** The text of a media file: UTF-16 (with or without its byte order mark) from 2022 on, else UTF-8 or Latin-1. */
export function decodeMedia(raw: Uint8Array): string {
  if (raw[0] === 0xff && raw[1] === 0xfe)
    return new TextDecoder('utf-16le').decode(raw.subarray(2));
  if (raw.length > 1 && raw[0] !== 0 && raw[1] === 0)
    return new TextDecoder('utf-16le').decode(raw);
  return decodeText(raw);
}

function records(text: string, delimiter: string): string[][] {
  try {
    const rows: string[][] = parseCsv(text, {
      delimiter,
      // The files of 2022 on write the header's first cell as `#"Precinct_Name"`.
      relax_quotes: true,
      relax_column_count: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
    return rows;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the media file is not a well-formed delimited file');
  }
}

function headerName(cell: string): string {
  return cell.trim().replace(/^#/u, '').replaceAll('"', '').trim();
}

/** `(D) GREEN, Josh` / a ticket's lines: the party in parentheses, then the names without their `For …` lines. */
export function hiChoice(text: string): { readonly name: string; readonly party: string | null } {
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^For [A-Z ]+$/u.test(line));
  const first = lines[0] ?? '';
  const match = /^\((?<party>[A-Z]{1,3})\)\s*(?<rest>.*)$/u.exec(first);
  const names = [match?.groups?.['rest'] ?? first, ...lines.slice(1)].map((name) => name.trim());
  return { name: names.join(' / '), party: match?.groups?.['party'] ?? null };
}

/** `U.S. Senator - D`, the 2018 and 2020 primaries' title of a party's contest. */
const PARTY_TITLE = /^(?<title>.+) - (?<party>[A-Z])$/u;

const YES_NO: ReadonlySet<string> = new Set(['YES', 'NO']);

/**
 * The tallies of one media file: each contest's rows summed over its precincts and voting modes.
 * A ballot question (only YES and NO) is no candidate contest and is left out.
 */
export function parseHiText(text: string): readonly ContestTally[] {
  const delimiter = text.split(/\r?\n/u, 1)[0]?.includes('\t') === true ? '\t' : ',';
  const rows = records(text, delimiter);
  const at = rows.findIndex((row) => headerName(row[0] ?? '') === 'Precinct_Name');
  if (at === -1) {
    throw new ResultsFormatError(SOURCE_ID, 'the media file has no header');
  }
  for (const row of rows.slice(0, at)) {
    const line = row.join(delimiter).replace(/\t+$/u, '');
    if (!PREAMBLE.some((pattern) => pattern.test(line))) {
      throw new ResultsFormatError(
        SOURCE_ID,
        'the media file opens with a line the reader does not know',
      );
    }
  }
  const header = (rows[at] ?? []).map(headerName);
  while (header.at(-1) === '') header.pop();
  const layout = HI_LAYOUTS.find(
    (known) => known.length === header.length && known.every((name, i) => name === header[i]),
  );
  if (layout === undefined) {
    throw new ResultsFormatError(SOURCE_ID, 'the media file has a header the reader does not know');
  }
  const voteColumns = layout.slice(COMMON_COLUMNS.length).map((name) => layout.indexOf(name));
  const contests = new Map<string, ContestAccumulator>();
  const choices = new Map<string, Set<string>>();
  for (const row of rows.slice(at + 1)) {
    const extra = row.slice(layout.length);
    if (row.length < layout.length || extra.some((cell) => cell.trim() !== '')) {
      throw new ResultsFormatError(SOURCE_ID, 'a row does not have the header’s columns');
    }
    const value = (name: string): string => cleanCell(row[layout.indexOf(name)]);
    if (value('Candidate_Type') !== CANDIDATE) {
      throw new ResultsFormatError(
        SOURCE_ID,
        'a row has a candidate type the reader does not know',
      );
    }
    const id = value('Contest_id');
    const title = value('Contest_title');
    if (id === '' || title === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    let contest = contests.get(id);
    if (contest === undefined) {
      const party = value('Contest_party');
      const titled = party === '' ? PARTY_TITLE.exec(title) : null;
      contest = new ContestAccumulator(titled?.groups?.['title'] ?? title, {
        districtText: null,
        partyText: party || (titled?.groups?.['party'] ?? null),
        electionLabel: null,
      });
      contests.set(id, contest);
    }
    const choice = hiChoice(row[layout.indexOf('Candidate_name')] ?? '');
    const seen = choices.get(id) ?? new Set<string>();
    seen.add(choice.name.toUpperCase());
    choices.set(id, seen);
    let count = 0;
    for (const index of voteColumns) count += countCell(SOURCE_ID, row[index]) ?? 0;
    contest.add({
      choice: choice.name,
      namedWriteIn: null,
      partyText: value('Choice_party') || choice.party,
      votes: count,
      place: null,
      magnitude: null,
    });
  }
  const tallies: ContestTally[] = [];
  for (const [id, contest] of contests) {
    const names = choices.get(id) ?? new Set<string>();
    if ([...names].every((name) => YES_NO.has(name))) continue;
    tallies.push(contest.tally(SOURCE_ID, null));
  }
  return sortTallies(tallies);
}

/** A U.S. House seat, whose contests the rules module gives for every even year. */
const HOUSE_SEAT = {
  state: 'HI',
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  schedule: 'hi_primary_general',
  trackSet: 'hi_partisan',
  staggerGroup: null,
  termYears: 2,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
} as const;

/**
 * The statewide primary of an even year, from the state's rules module; for a year before the
 * module serves, the day HRS § 12-2 sets (the second Saturday of August), which the primaries of
 * 2018 and 2020 fell on. Null when the module gives no one date.
 */
export function hiPrimaryDate(year: number): string | null {
  let contests;
  try {
    contests = rulesFor('HI')?.contests({ office: HOUSE_SEAT, year }) ?? [];
  } catch (error) {
    if (!(error instanceof RangeError) || year < HI_HISTORY_FROM) throw error;
    return nthWeekdayOfMonth(year, 8, SATURDAY, 2);
  }
  const dates = new Set(contests.filter((c) => c.kind === 'primary').map((c) => c.date));
  const [only] = dates;
  return dates.size === 1 && only !== undefined ? only : null;
}

/** The election a date is: the general on November's election day, the primary on the primary's. */
export function hiElectionOf(date: string): 'general' | 'primary' | null {
  const year = Number(date.slice(0, 4));
  if (year % 2 !== 0 || year < HI_HISTORY_FROM) return null;
  if (date === novemberElectionDay(year)) return 'general';
  return date === hiPrimaryDate(year) ? 'primary' : null;
}

/** Where a date's media file is: the results page's folder, then the older file server's. */
export function hiMediaUrls(date: string, election: 'general' | 'primary'): readonly string[] {
  const year = date.slice(0, 4);
  const folder = election === 'general' ? 'General' : 'Primary';
  return [
    `https://elections.hawaii.gov/wp-content/results/${year}%20${folder}/media.txt`,
    `https://files.hawaii.gov/elections/files/results/${year}/${election}/media.txt`,
  ];
}

export const hiResults: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'HI',
  // The terms forbid automated access: no request is made (D-331).
  status: 'terms',
  resolver: 'inventory',
  // No certified label of the media files is recorded.
  certifiedLabel: null,
  parserVersion: 1,

  listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates: string[] = [];
    const last = Number(ctx.today.slice(0, 4));
    for (let year = HI_HISTORY_FROM; year <= last; year += 2) {
      const primary = hiPrimaryDate(year);
      if (primary !== null) dates.push(primary);
      dates.push(novemberElectionDay(year));
    }
    return Promise.resolve(dates);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const election = hiElectionOf(date);
    if (election === null) return null;
    for (const url of hiMediaUrls(date, election)) {
      const stored = await downloadExport(ctx, hiResults, {
        date,
        url,
        fileName: 'media.txt',
        previous,
      });
      if (stored !== null) return stored;
      // Not modified: the stored copy of this URL stands.
      if (previous !== null && previous.url === url) return null;
    }
    return null;
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseHiText(decodeMedia(raw)));
  },
};

export const SOURCE: StateResultsSource = hiResults;
