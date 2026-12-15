// Maryland's official results data files (`md-results`, PIPE-results-state): each general
// election's data page in the State Board of Elections' archive links a statewide all-precinct CSV
// ("Precinct Results", "General"), one row per precinct, office, district and candidate with its
// votes by voting method. Contests are read county by county and joined across counties when their
// candidates are the same; a judge's retention question (votes for and against one name) is not a
// choice among candidates and is left out.
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import type { HistorySource } from './history.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, countCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StoredExport } from './types.ts';

export const SOURCE_IDS = ['md-results'] as const;

// The id is widened through `string` until ResultsSourceId names it, where the readers are registered.
const SOURCE_ID = SOURCE_IDS[0] as string as ResultsSourceId;
const HOST_URL = 'https://elections.maryland.gov';

/** data/sources.yaml `certified_label` of `md-results`: the archive page's link to the canvass. */
export const MD_CERTIFIED_LABEL = 'Official 2022 General Election Results';

/** The general elections whose data page links an all-precinct file of this layout. */
export const MD_RESULTS_DATES: readonly string[] = ['2022-11-08', '2024-11-05'];

/** The header of the all-precinct CSV (2022 and 2024), from the saved file; cells compared trimmed. */
export const MD_RESULTS_COLUMNS: readonly string[] = [
  'County',
  'County Name',
  'Election District - Precinct',
  'Congressional',
  'Legislative',
  'Office Name',
  'Office District',
  'Candidate Name',
  'Party',
  'Winner',
  'Write-In?',
  'Early Votes',
  'Early Votes Against',
  'Election Night Votes',
  'Election Night Votes Against',
  'Mail-In Ballot 1 Votes',
  'Mail-In Ballot 1 Votes Against',
  'Provisional Votes',
  'Provisional Votes Against',
  'Mail-In Ballot 2 Votes',
  'Mail-In Ballot 2 Votes Against',
];

const COL = {
  countyName: 1,
  office: 5,
  district: 6,
  candidate: 7,
  party: 8,
  writeIn: 10,
} as const;
/** The vote columns of each voting method, and their "against" columns. */
const VOTES = [11, 13, 15, 17, 19] as const;
const AGAINST = [12, 14, 16, 18, 20] as const;

/** The file's own line for write-in votes cast for no listed name: never a candidate. */
const OTHER_WRITE_INS = /^other write-ins?$/iu;

/** The archive page of an election's year, which carries the certified label. */
export function mdArchiveUrl(date: string): string {
  return `${HOST_URL}/elections/archive/${date.slice(0, 4)}/index.html`;
}

/** The data files page of an election's year. */
export function mdDataPageUrl(date: string): string {
  return `${HOST_URL}/elections/archive/${date.slice(0, 4)}/election_data/index.html`;
}

/** True for the November general of an even year: the elections whose all-precinct file is read. */
export function isMdGeneral(date: string): boolean {
  const year = Number(date.slice(0, 4));
  return year % 2 === 0 && novemberElectionDay(year) === date;
}

/**
 * The statewide all-precinct general file a data page links (`GG22_AllPrecincts.csv`, link text
 * `General`), resolved against the page's URL; null when the page links none.
 */
export function allPrecinctsCsvUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('a[href]').each((_, anchor) => {
    if (found !== null) return;
    const href = ($(anchor).attr('href') ?? '').trim();
    const file =
      href
        .replace(/[?#].*$/u, '')
        .split('/')
        .at(-1) ?? '';
    if ($(anchor).text().trim() === 'General' && /^[A-Z]{2}\d{2}_AllPrecincts\.csv$/iu.test(file)) {
      found = new URL(href, pageUrl).toString();
    }
  });
  return found;
}

function sumOf(record: readonly string[], columns: readonly number[]): number {
  return columns.reduce((sum, i) => sum + (countCell(SOURCE_ID, record[i]) ?? 0), 0);
}

/**
 * The tallies of one all-precinct CSV. A contest is an office and district in a county; parts in
 * several counties with the same candidates (write-ins aside) are one contest, the others the
 * contests of their own counties. A part with any vote against is a retention question and is left
 * out. Votes are each row's sum over the voting methods.
 */
export function parseMdText(text: string): readonly ContestTally[] {
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      rtrim: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== MD_RESULTS_COLUMNS.length ||
    header.some((cell, i) => cell.trim() !== MD_RESULTS_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const parts = new Map<string, ContestAccumulator>();
  const against = new Map<string, number>();
  for (const record of body) {
    const office = (record[COL.office] ?? '').trim().replace(/\s+/gu, ' ');
    if (office === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no office');
    }
    const district = (record[COL.district] ?? '').trim();
    const county = (record[COL.countyName] ?? '').trim();
    const key = `${office}\u0000${district}\u0000${county}`;
    let part = parts.get(key);
    if (part === undefined) {
      part = new ContestAccumulator(office, {
        districtText: district === '' ? null : district,
        partyText: null,
        // The data page links the file as its general election's.
        electionLabel: 'General',
      });
      parts.set(key, part);
    }
    against.set(key, (against.get(key) ?? 0) + sumOf(record, AGAINST));
    const name = (record[COL.candidate] ?? '').trim().replace(/\s+/gu, ' ');
    const writeIn = (record[COL.writeIn] ?? '').trim().toUpperCase() === 'Y';
    const aggregate = writeIn && OTHER_WRITE_INS.test(name);
    part.add({
      choice: aggregate ? 'WRITE-IN' : name,
      namedWriteIn: writeIn && !aggregate ? name : null,
      partyText: (record[COL.party] ?? '').trim() || null,
      votes: sumOf(record, VOTES),
      place: county === '' ? null : county,
      magnitude: null,
    });
  }
  const byContest = new Map<string, ContestAccumulator[]>();
  for (const [key, part] of parts) {
    if ((against.get(key) ?? 0) > 0) continue;
    const contestKey = key.slice(0, key.lastIndexOf('\u0000'));
    const joined = byContest.get(contestKey) ?? [];
    const same = joined.find((other) => other.signature() === part.signature());
    if (same === undefined) {
      joined.push(part);
    } else {
      same.absorb(part);
    }
    byContest.set(contestKey, joined);
  }
  return sortTallies([...byContest.values()].flat().map((contest) => contest.tally(SOURCE_ID)));
}

export const mdResults: HistorySource = {
  id: SOURCE_ID,
  state: 'MD',
  status: 'export',
  certifiedLabel: MD_CERTIFIED_LABEL,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    // The archive lists its years on pages, not as data: the general elections read, no request.
    return Promise.resolve(MD_RESULTS_DATES);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    // Only a general's all-precinct file has this layout; a primary's files are per party.
    if (!isMdGeneral(date)) return null;
    const pageUrl = mdDataPageUrl(date);
    const page = await fetchPage(ctx, mdResults, pageUrl);
    if (page === null) return null;
    const url = allPrecinctsCsvUrl(decodeText(page.bytes), page.finalUrl);
    if (url === null) return null;
    const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'export.csv');
    return downloadExport(ctx, mdResults, { date, url, fileName, previous });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseMdText(decodeText(raw)));
  },

  certifiedLabelUrl(stored: StoredExport): string {
    return mdArchiveUrl(stored.date);
  },
};
