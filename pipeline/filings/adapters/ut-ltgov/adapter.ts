// The Utah Lieutenant Governor's adapter: the year's "Candidate Filings" page links one spreadsheet,
// "Download Spreadsheet", that lists the federal, legislative, State School Board and judicial
// retention candidates who filed with the Lieutenant Governor. County and local candidates file with
// county and municipal clerks, so the adapter is `fragmented` and covers no local office (D-325).
//
// The sheet is one list in sections: a title row per section ("Federal Offices", "State Senate", ...),
// then a header row and its rows. Candidate sections have the columns Candidate, Office, Party and
// Status; the retention section has Judicial Retention (the ballot question, which names the judge
// and the office) and Status. No column carries an address, a phone or an email.
//
// The list names no election date. The page names its year (`/2026-candidate-filings/`), and each
// row's status says which of that year's elections the row belongs to (status-map.ts); the date is
// the state's contest of that kind in the parse context.
import { load } from 'cheerio';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { XlsxFormatError } from '../../../lib/xlsx.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { recordRawSnapshot } from '../../raw-snapshot.ts';
import { mapStatus } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  ContestElection,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { resolveOffice, utDistrictText } from './contest-map.ts';
import { UT_LTGOV_STAGE, UT_LTGOV_STATUS, utParty } from './status-map.ts';
import type { UtStage } from './status-map.ts';
import { readFirstSheetSync } from '../../../lib/xlsx-sync.ts';

export const UT_LTGOV_SOURCE_ID = 'ut-ltgov';
export const UT_STATE = 'UT';

/** The page that links the year's spreadsheet; the snapshot entry's `page`. Its path names the year. */
export const UT_LIST_PAGE = 'https://vote.utah.gov/2026-candidate-filings/';
/** The year the page names: the regular general election year whose filings the list holds. */
export const UT_LIST_YEAR = 2026;

/** The spreadsheet link of the page, as the snapshot entry's `link_pattern` writes it. */
export const UT_LIST_LINK = /\/wp-content\/uploads\/\d{4}\/\d{2}\/Candidate-Filing-\d{4}\.xlsx$/u;

/** A candidate section's header, in order. */
export const UT_LTGOV_COLUMNS: readonly string[] = ['Candidate', 'Office', 'Party', 'Status'];
/** The retention section's header, in order. */
export const UT_LTGOV_RETENTION_COLUMNS: readonly string[] = ['Judicial Retention', 'Status'];
/** The list's columns that carry contact data: none. */
export const UT_LTGOV_CONTACT_COLUMNS: readonly string[] = [];

/** The Candidate cell is written first name first (`FIRST M. LAST`). */
export const UT_LTGOV_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** Every row is a filing for an office in Utah. */
const JURISDICTION = 'Utah';

/** A retention question: `Shall <judge> be retained in the office of <office>?`. */
const RETENTION_QUESTION = /^Shall (?<name>.+?) be retained in the office of (?<office>.+?)\s*\?$/u;

const COLUMN = { name: 0, office: 1, party: 2, status: 3 } as const;
const RETENTION_COLUMN = { question: 0, status: 1 } as const;

type Section = 'candidates' | 'retention';

/** The fields of one row `parse` keeps. */
type Read = {
  readonly name: string;
  readonly officeText: string;
  readonly partyLabel: string | null;
  readonly statusLabel: string;
};

function cell(record: readonly (string | null)[], index: number): string | null {
  const value = record[index];
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.replace(/\s+/gu, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

/** The record's cells trimmed, trailing empty cells dropped. */
function written(record: readonly (string | null)[]): (string | null)[] {
  const cells = record.map((_, index) => cell(record, index));
  while (cells.length > 0 && cells[cells.length - 1] === null) {
    cells.pop();
  }
  return cells;
}

function sameHeader(cells: readonly (string | null)[], header: readonly string[]): boolean {
  return cells.length === header.length && cells.every((value, index) => value === header[index]);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The date most of `elections` share (the earliest of a tie); null with none. */
function commonDate(elections: readonly ContestElection[]): string | null {
  const counts = new Map<string, number>();
  for (const election of elections) {
    counts.set(election.date, (counts.get(election.date) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [date, count] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
    if (best === null || count > (counts.get(best) ?? 0)) {
      best = date;
    }
  }
  return best;
}

/**
 * The election of a row in the list's year: the placed office's general (or party primary) election,
 * else the date most of the state's elections of that kind (and party) have that year. `by_party` is
 * the party's primary when the party holds one (for the placed office, or anywhere in the state when
 * the row is not placed), else the general. Null when the context has no such election that year.
 */
export function utElection(
  input: { stage: UtStage; party: string | null; officeSlug: string | null },
  parse: ParseContext,
): { date: string; kind: ElectionKind } | null {
  const year = parse.elections.filter((election) =>
    election.date.startsWith(`${String(UT_LIST_YEAR)}-`),
  );
  const ofOffice =
    input.officeSlug === null
      ? []
      : year.filter((election) => election.officeSlug === input.officeSlug);
  const pick = (
    kind: ElectionKind,
    party: string | null,
  ): { date: string; kind: ElectionKind } | null => {
    const own = ofOffice.find((election) => election.kind === kind && election.party === party);
    if (own !== undefined) {
      return { date: own.date, kind };
    }
    const date = commonDate(
      year.filter((election) => election.kind === kind && election.party === party),
    );
    return date === null ? null : { date, kind };
  };
  switch (input.stage) {
    case 'general':
      return pick('general', null);
    case 'primary':
      return pick('primary', input.party);
    case 'by_party': {
      const holdsPrimary =
        input.party !== null &&
        (input.officeSlug === null ? year : ofOffice).some(
          (election) => election.kind === 'primary' && election.party === input.party,
        );
      return holdsPrimary ? pick('primary', input.party) : pick('general', null);
    }
  }
}

/** One data row of a section to its kept fields, or null when a required cell is empty or a question does not read. */
function readRecord(record: readonly (string | null)[], section: Section): Read | null {
  if (section === 'retention') {
    const question = cell(record, RETENTION_COLUMN.question);
    const statusLabel = cell(record, RETENTION_COLUMN.status);
    const match = question === null ? null : RETENTION_QUESTION.exec(question);
    const name = match?.groups?.['name']?.trim() ?? '';
    const officeText = match?.groups?.['office']?.trim() ?? '';
    if (statusLabel === null || name === '' || officeText === '') {
      return null;
    }
    return { name, officeText, partyLabel: null, statusLabel };
  }
  const name = cell(record, COLUMN.name);
  const officeText = cell(record, COLUMN.office);
  const statusLabel = cell(record, COLUMN.status);
  if (name === null || officeText === null || statusLabel === null) {
    return null;
  }
  return { name, officeText, partyLabel: cell(record, COLUMN.party), statusLabel };
}

/** Pure: the bytes of the Candidate-Filing-<year>.xlsx spreadsheet to allow-listed rows. */
function parseUtList(raw: Uint8Array, parse: ParseContext): ParseResult {
  let records: (string | null)[][];
  try {
    records = readFirstSheetSync(raw);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      throw new FilingFormatError('the body is not the candidate spreadsheet');
    }
    throw error;
  }
  let section: Section | null = null;
  let headers = 0;
  let errors = 0;
  const reads: Read[] = [];
  for (const record of records) {
    const cells = written(record);
    const first = cells[0] ?? null;
    if (first === UT_LTGOV_COLUMNS[0] || first === UT_LTGOV_RETENTION_COLUMNS[0]) {
      const retention = first === UT_LTGOV_RETENTION_COLUMNS[0];
      if (!sameHeader(cells, retention ? UT_LTGOV_RETENTION_COLUMNS : UT_LTGOV_COLUMNS)) {
        throw new FilingFormatError('a header is not the layout of the candidate spreadsheet');
      }
      section = retention ? 'retention' : 'candidates';
      headers += 1;
      continue;
    }
    if (cells.length <= 1) {
      // A section title (`Federal Offices`, `State Senate`) or the list's own heading line.
      continue;
    }
    if (section === null) {
      throw new FilingFormatError('a row stands before the header of the candidate spreadsheet');
    }
    const read = readRecord(record, section);
    if (read === null) {
      errors += 1;
      continue;
    }
    reads.push(read);
  }
  if (headers === 0) {
    throw new FilingFormatError('the spreadsheet has no candidate header');
  }

  const rows: ParsedFiling[] = [];
  const seen = new Map<string, string>();
  for (const read of reads) {
    const status = mapStatus(UT_LTGOV_STATUS, read.statusLabel);
    const stage = UT_LTGOV_STAGE.get(read.statusLabel.toLowerCase());
    const party = utParty(read.partyLabel);
    const base: Omit<AllowedFilingRow, 'election_date'> = {
      name: read.name,
      ...nameParts(read.name, UT_LTGOV_NAME_FORMAT),
      office_text: read.officeText,
      district_text: utDistrictText(read.officeText),
      jurisdiction_text: JURISDICTION,
      party,
      filed_on: null,
      status,
      source_url: UT_LIST_PAGE,
    };
    // The office is placed before its election is known (a date no election has, so a tie of
    // several offices stays unplaced here); the election is then the placed office's own.
    const placed = resolveOffice(
      { ...base, election_date: `${String(UT_LIST_YEAR)}-01-01` },
      parse,
    );
    const election =
      stage === undefined ? null : utElection({ stage, party, officeSlug: placed }, parse);
    if (election === null) {
      errors += 1;
      continue;
    }
    const row: AllowedFilingRow = { ...base, election_date: election.date };
    const key = filingKey({
      state: UT_STATE,
      source: UT_LTGOV_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const text = JSON.stringify(row);
    const before = seen.get(key);
    if (before !== undefined) {
      // The same filing listed twice is one filing; two rows that disagree under one key are an error.
      if (before !== text) {
        errors += 1;
      }
      continue;
    }
    seen.set(key, text);
    rows.push({
      row,
      electionKind: election.kind,
      officeHint: resolveOffice(row, parse),
      facts: [],
    });
  }
  const distinct = (values: readonly (string | null)[]): string[] =>
    [...new Set(values.filter((value): value is string => value !== null))].sort(byteOrder);
  return {
    rows,
    errors,
    partyLabels: distinct(reads.map((read) => read.partyLabel)),
    statusLabels: distinct(reads.map((read) => read.statusLabel)),
  };
}

/** The FilingFetchError of a refused or failed request. */
function fetchError(result: Exclude<FetchResult, { kind: 'ok' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

/** The https URL of the spreadsheet the page links (the greatest when several match), or null. */
export function spreadsheetLink(html: string, pageUrl: string): string | null {
  const $ = load(html);
  let best: string | null = null;
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href');
    if (href === undefined) {
      continue;
    }
    let url: URL;
    try {
      url = new URL(href.trim(), pageUrl);
    } catch {
      continue;
    }
    // https only (crawl policy rule 9): an http link is never taken, nor upgraded here.
    if (url.protocol === 'https:' && UT_LIST_LINK.test(url.pathname)) {
      if (best === null || byteOrder(url.href, best) > 0) {
        best = url.href;
      }
    }
  }
  return best;
}

/** The raw key of a spreadsheet body fetched at `now`: `raw/filings/UT/<day>/ut-ltgov/<HHMMSS>Z.xlsx`. */
export function utRawKey(now: Date): string {
  const instant = now.toISOString();
  return bucketKeys.rawFilings(
    UT_STATE,
    instant.slice(0, 10),
    UT_LTGOV_SOURCE_ID,
    instant.slice(11, 19).replaceAll(':', ''),
    'xlsx',
  );
}

/** The adapter's fetch: the spreadsheet the page links, downloaded into raw/filings/ with conditional headers for the same URL. */
export async function fetchUtList(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const page = await fetcher.fetch({ url: UT_LIST_PAGE, class: 'adapter', state: UT_STATE });
  if (page.kind !== 'ok') {
    throw fetchError(page);
  }
  const html = await ctx.run.bucket.getBytes(page.cacheKey);
  if (html === null) {
    throw new FilingFetchError('fetch_failed', 'the list page is not in the cache');
  }
  const url = spreadsheetLink(Buffer.from(html).toString('utf8'), page.finalUrl);
  if (url === null) {
    throw new FilingFetchError('fetch_failed', 'the list page links no spreadsheet');
  }
  // Validators are sent only for the file they came from: a new upload is fetched whole.
  const previous = ctx.previous;
  const conditional =
    previous !== null && previous.url === url
      ? { etag: previous.etag, lastModified: previous.lastModified }
      : undefined;
  const bodyKey = utRawKey(ctx.run.now);
  const result = await fetcher.download(
    {
      url,
      class: 'adapter',
      state: UT_STATE,
      purpose: `snapshot:${UT_LTGOV_SOURCE_ID}`,
      ...(conditional === undefined ? {} : { conditional }),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified') {
    return null;
  }
  if (result.kind !== 'ok') {
    throw fetchError(result);
  }
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

/** The adapter with its own fetcher, or the run's when `fetcher` is null. */
export function createUtLtgov(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: UT_LTGOV_SOURCE_ID,
    state: UT_STATE,
    class: 'fragmented',
    conditional: true,
    coversLocalOffices: false,
    fetch: (ctx) => fetchUtList(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseUtList,
  };
}

/** The Utah adapter; its fetch uses the run's fetcher. */
export const utLtgov: FilingAdapter = createUtLtgov({ fetcher: null });
