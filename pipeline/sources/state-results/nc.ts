// North Carolina's results exports (`nc-enrs`): the State Board's ENRS bucket lists one folder per
// election date, each with a precinct-level `results_pct_<YYYYMMDD>.zip` (PIPE-results-state, NC
// row). History back to 2010 is kept (D-322).
import { parse as parseCsv } from 'csv-parse/sync';
import { ncDistrictText } from '../../filings/adapters/nc-sbe/contest-map.ts';
import { parseXml } from '../../lib/xml.ts';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import {
  ContestAccumulator,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
  withZip,
} from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['nc-enrs'] as const;

const SOURCE_ID = 'nc-enrs';
const BUCKET_URL = 'https://s3.amazonaws.com/dl.ncsbe.gov';
/** The oldest election date kept (D-322: back to 2010 where the bucket has it). */
export const NC_HISTORY_FROM = '2010-01-01';
/** A listing longer than this many pages is not followed further. */
const MAX_LISTING_PAGES = 20;

/** The S3 listing of `prefix` with the delimiter `/`, in the form data/sources.yaml records for `ENRS/`. */
export function enrsListingUrl(
  prefix: string,
  marker: { marker?: string; token?: string } = {},
): string {
  let url = `${BUCKET_URL}?delimiter=/&prefix=${prefix}`;
  if (marker.token !== undefined) {
    url += `&list-type=2&continuation-token=${encodeURIComponent(marker.token)}`;
  } else if (marker.marker !== undefined) {
    url += `&marker=${encodeURIComponent(marker.marker)}`;
  }
  return url;
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null || value === '') return [];
  return Array.isArray(value) ? (value as unknown[]) : [value];
}

function field(node: unknown, name: string): string | null {
  if (typeof node !== 'object' || node === null) return null;
  const value = (node as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : null;
}

/** One page of an S3 bucket listing: its folder prefixes, its object keys and the next page's marker. */
export function parseS3Listing(xml: string): {
  readonly prefixes: readonly string[];
  readonly keys: readonly string[];
  readonly next: { marker?: string; token?: string } | null;
} {
  const doc = parseXml(xml);
  const result =
    typeof doc === 'object' && doc !== null
      ? (doc as Record<string, unknown>)['ListBucketResult']
      : undefined;
  if (typeof result !== 'object' || result === null) {
    throw new ResultsFormatError(SOURCE_ID, 'the listing is not an S3 bucket listing');
  }
  const prefixes = asArray((result as Record<string, unknown>)['CommonPrefixes'])
    .map((entry) => field(entry, 'Prefix'))
    .filter((value): value is string => value !== null);
  const keys = asArray((result as Record<string, unknown>)['Contents'])
    .map((entry) => field(entry, 'Key'))
    .filter((value): value is string => value !== null);
  const truncated = field(result, 'IsTruncated') === 'true';
  if (!truncated) {
    return { prefixes, keys, next: null };
  }
  const token = field(result, 'NextContinuationToken');
  if (token !== null) {
    return { prefixes, keys, next: { token } };
  }
  // A version 1 listing names its next marker, or the last key or prefix stands for it.
  const marker = field(result, 'NextMarker') ?? keys.at(-1) ?? prefixes.at(-1) ?? null;
  if (marker === null) {
    throw new ResultsFormatError(SOURCE_ID, 'a truncated listing names no next page');
  }
  return { prefixes, keys, next: { marker } };
}

const DATE_FOLDER = /^ENRS\/(\d{4})_(\d{2})_(\d{2})\/$/u;

/** The election dates of `ENRS/` date folders from 2010 on, ISO, ascending. */
export function enrsDates(prefixes: readonly string[]): readonly string[] {
  const dates = new Set<string>();
  for (const prefix of prefixes) {
    const match = DATE_FOLDER.exec(prefix);
    if (match === null) continue;
    const date = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
    if (date >= NC_HISTORY_FROM) dates.add(date);
  }
  return [...dates].sort();
}

/** Every page of a listing of `prefix`, followed sequentially. */
async function listAll(
  ctx: RunContext,
  prefix: string,
): Promise<{ prefixes: string[]; keys: string[] } | null> {
  const prefixes: string[] = [];
  const keys: string[] = [];
  let next: { marker?: string; token?: string } = {};
  for (let page = 0; page < MAX_LISTING_PAGES; page += 1) {
    const fetched = await fetchPage(ctx, ncEnrs, enrsListingUrl(prefix, next));
    if (fetched === null) return null;
    const listing = parseS3Listing(decodeText(fetched.bytes));
    prefixes.push(...listing.prefixes);
    keys.push(...listing.keys);
    if (listing.next === null) return { prefixes, keys };
    next = listing.next;
  }
  throw new ResultsFetchError(SOURCE_ID, 'listing_too_long');
}

function folderOf(date: string): string {
  return date.replaceAll('-', '_');
}

/** One header layout of the precinct file and the columns read from it. */
type NcLayout = {
  readonly delimiter: '\t' | ',';
  readonly quoted: boolean;
  readonly header: readonly string[];
  readonly contest: string;
  readonly county: string;
  readonly choice: string;
  readonly party: string;
  readonly voteFor: string | null;
  readonly total: string;
  /** The contest group column, which tells apart contests of one name in several counties; null when the layout has none. */
  readonly group: string | null;
  /** The contest type column (`C` a county contest). */
  readonly contestType: string;
  /** The layout's mark of a named write-in candidate, with the person's name in group 1; null when it has none. */
  readonly namedWriteIn: RegExp | null;
};

const NAMED_WRITE_IN = /^(.+?)\s*\(Write-In\)$/iu;

/** The tab-separated header from 2014 on: `One Stop` became `Early Voting` in 2024, `Real Precinct` came in 2018. */
function tabHeader(early: 'One Stop' | 'Early Voting', tail: readonly string[]): readonly string[] {
  return [
    'County',
    'Election Date',
    'Precinct',
    'Contest Group ID',
    'Contest Type',
    'Contest Name',
    'Choice',
    'Choice Party',
    'Vote For',
    'Election Day',
    early,
    'Absentee by Mail',
    'Provisional',
    'Total Votes',
    ...tail,
  ];
}

function tabLayout(early: 'One Stop' | 'Early Voting', tail: readonly string[]): NcLayout {
  return {
    delimiter: '\t',
    quoted: false,
    header: tabHeader(early, tail),
    contest: 'Contest Name',
    county: 'County',
    choice: 'Choice',
    party: 'Choice Party',
    voteFor: 'Vote For',
    total: 'Total Votes',
    group: 'Contest Group ID',
    contestType: 'Contest Type',
    namedWriteIn: NAMED_WRITE_IN,
  };
}

/**
 * The header layouts found in the saved files, each as written (a trailing empty column is a
 * trailing tab): 2010 to 2013 (quoted, comma), 2014 to 2016, November 2016, 2018 to 2023 with and
 * without the trailing tab, 2024 and March 2026 with it, and 2025 to November 2026 without it.
 */
const NC_LAYOUT_DEFS: readonly NcLayout[] = [
  tabLayout('Early Voting', ['Real Precinct']),
  tabLayout('Early Voting', ['Real Precinct', '']),
  tabLayout('One Stop', ['Real Precinct']),
  tabLayout('One Stop', ['Real Precinct', '']),
  tabLayout('One Stop', []),
  tabLayout('One Stop', ['']),
  {
    delimiter: ',',
    quoted: true,
    header: [
      'county',
      'precinct',
      'contest_type',
      'runoff_status ',
      'recount_status',
      'contest',
      'choice',
      'winner_status',
      'party',
      'Election Day',
      'One Stop',
      'Absentee by Mail',
      'Provisional',
      'total votes',
      'district',
    ],
    contest: 'contest',
    county: 'county',
    choice: 'choice',
    party: 'party',
    voteFor: null,
    total: 'total votes',
    group: null,
    contestType: 'contest_type',
    namedWriteIn: null,
  },
];

/** The header of each known layout of the precinct file. */
export const NC_RESULTS_LAYOUTS: readonly (readonly string[])[] = NC_LAYOUT_DEFS.map(
  (layout) => layout.header,
);

function records(text: string, layout: NcLayout, fromLine: number): string[][] {
  try {
    const out: string[][] = parseCsv(text, {
      delimiter: layout.delimiter,
      quote: layout.quoted ? '"' : false,
      relax_column_count: true,
      skip_empty_lines: true,
      from_line: fromLine,
      record_delimiter: ['\r\n', '\n'],
    });
    return out;
  } catch {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the precinct file is not a delimited file of its layout',
    );
  }
}

function layoutOf(text: string): NcLayout {
  const end = text.search(/\r?\n/u);
  const firstLine = end === -1 ? text : text.slice(0, end);
  for (const layout of NC_LAYOUT_DEFS) {
    let header: string[] | undefined;
    try {
      header = records(firstLine, layout, 1)[0];
    } catch {
      continue;
    }
    if (
      header !== undefined &&
      header.length === layout.header.length &&
      header.every((cell, i) => cell === layout.header[i])
    ) {
      return layout;
    }
  }
  throw new ResultsFormatError(SOURCE_ID, 'the precinct file has a header no known layout has');
}

/** A party primary's contest names its party: `CITY OF CHARLOTTE MAYOR (DEM)`, or `SHERIFF - DEM` before 2014. */
const PARTY_MARKER = /\((?<party>[A-Z]{3})\)|\s-\s(?<suffix>[A-Z]{3})$/gu;

function partyMarker(contestName: string): string | null {
  const found = [...contestName.trim().matchAll(PARTY_MARKER)].at(-1);
  return found?.groups?.['party'] ?? found?.groups?.['suffix'] ?? null;
}

/** The tallies of one precinct file's text: every county and precinct row summed by contest, the total column only. */
export function parseNcText(text: string): readonly ContestTally[] {
  const layout = layoutOf(text);
  const column = (name: string): number => layout.header.indexOf(name);
  const cols = {
    contest: column(layout.contest),
    county: column(layout.county),
    choice: column(layout.choice),
    party: column(layout.party),
    voteFor: layout.voteFor === null ? -1 : column(layout.voteFor),
    total: column(layout.total),
    group: layout.group === null ? -1 : column(layout.group),
    contestType: column(layout.contestType),
  };
  const contests = new Map<string, ContestAccumulator>();
  for (const record of records(text, layout, 2)) {
    if (record.length > layout.header.length) {
      throw new ResultsFormatError(SOURCE_ID, 'a row has more fields than the header');
    }
    const contestName = (record[cols.contest] ?? '').trim();
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    const county = (record[cols.county] ?? '').trim();
    const group = cols.group === -1 ? '' : (record[cols.group] ?? '').trim();
    const local = (record[cols.contestType] ?? '').trim() === 'C';
    // A county contest (`C`) is read county by county: one name and group can be several counties'
    // contests (`COUNTY COMMISSIONER DISTRICT 1 (DEM)` in a primary), joined again below.
    const key = `${group}\u0000${contestName}\u0000${local ? county : ''}`;
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(contestName, {
        districtText: ncDistrictText(contestName),
        partyText: partyMarker(contestName),
        electionLabel: null,
      });
      contests.set(key, contest);
    }
    const choice = record[cols.choice] ?? '';
    const named = layout.namedWriteIn?.exec(choice.trim()) ?? null;
    contest.add({
      choice,
      namedWriteIn: named === null ? null : (named[1] ?? null),
      partyText: (record[cols.party] ?? '').trim() || null,
      // A precinct row the file leaves without counts (a named write-in it does not count there) adds no votes.
      votes: countCell(SOURCE_ID, record[cols.total]) ?? 0,
      place: county || null,
      magnitude: cols.voteFor === -1 ? null : countCell(SOURCE_ID, record[cols.voteFor]),
    });
  }
  return sortTallies(joinCountyParts(contests).map((contest) => contest.tally(SOURCE_ID)));
}

/**
 * The county parts of one contest group and name joined: parts whose candidates (write-ins aside)
 * are the same are one contest held in several counties (a town in two counties); parts with other
 * candidates are other counties' contests of the same name.
 */
function joinCountyParts(parts: ReadonlyMap<string, ContestAccumulator>): ContestAccumulator[] {
  const byContest = new Map<string, ContestAccumulator[]>();
  for (const [key, part] of parts) {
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
  return [...byContest.values()].flat();
}

export const ncEnrs: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NC',
  status: 'export',
  resolver: 'inventory',
  parserVersion: 3,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const listing = await listAll(ctx, 'ENRS/');
    if (listing === null) {
      throw new ResultsFetchError(SOURCE_ID, 'listing_not_found');
    }
    return enrsDates(listing.prefixes);
  },

  fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    // The file's key follows the recorded template, so no folder listing is needed; a folder with
    // no results file answers 404 (or 403 from a bucket that hides missing keys).
    const fileName = `results_pct_${date.replaceAll('-', '')}.zip`;
    return downloadExport(ctx, ncEnrs, {
      date,
      url: `${BUCKET_URL}/ENRS/${folderOf(date)}/${fileName}`,
      fileName,
      previous,
      notPublished: [403, 404],
    });
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return withZip(SOURCE_ID, raw, async (zip) => {
      const entries = zip.names.filter((name) => !name.endsWith('/'));
      // The board leaves a `Readme.txt` reading "Data Unavailable" where a date has no results file.
      if (entries.length > 0 && entries.every((name) => /^readme\.txt$/iu.test(name))) {
        return [];
      }
      const [only] = entries;
      if (entries.length !== 1 || only === undefined || !/\.txt$/iu.test(only)) {
        throw new ResultsFormatError(SOURCE_ID, 'the export does not hold one text file');
      }
      return parseNcText(decodeText(await zip.read(only)));
    });
  },
};
