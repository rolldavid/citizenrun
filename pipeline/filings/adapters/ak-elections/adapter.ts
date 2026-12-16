// The Alaska Division of Elections adapter: the "Candidates" page links the current election's list
// (`/candidates/?election=26genr`), one page per election that the site's view splits into
// numbered pages (`&frm-page-407=2`). Each page heads the list with the election's name and date,
// then one section per contest: a heading (`GOVERNOR / LIEUTENANT GOVERNOR`, `SENATE DISTRICT A`,
// `HOUSE DISTRICT 01`, `SUPREME COURT`, `STATE SUPERIOR COURT 03`) and a table whose first cell per
// candidate holds the name on the ballot, the candidate's registration and status in parentheses,
// and a `Certified Write-In` heading for a write-in candidate. The fetch downloads the list and
// each of its pages as parts, and stores one combined body (D-325 class a, a plain GET per page).
//
// The list holds the state, federal and judicial retention contests the Division runs. Borough,
// city and school candidates file with the municipal clerks (AS 29.26.020), so the adapter is
// `fragmented` and covers no local office.
//
// Every table carries each candidate's campaign address, phone and email (D-084): the pages are
// downloaded straight into raw/filings/ and never through the fetch cache, `combineParts` copies
// only the name cell's name, labels and write-in heading into the stored body, and `parse` reads
// that body by the indexes of its columns.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { decodeHtml } from '../../../crawlers/text-decode.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { chooseListLink } from '../../../lib/reachability.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot, readRawBody, recordRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { UnmappedStatusError } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  MultiPartSource,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawPart,
  RawSnapshot,
} from '../../types.ts';
import { electionOfLabel } from '../election-label.ts';
import { akDistrictText, resolveOffice } from './contest-map.ts';
import { akParty, akStatus } from './status-map.ts';

export const AK_SOURCE_ID = 'ak-elections';
export const AK_STATE = 'AK';
/** The Division's host: the only host the fetch reaches. */
export const AK_HOST = 'www.elections.alaska.gov';
/** The "Candidates" page, which links the current election's list; the snapshot entry's `page`. */
export const AK_CANDIDATES_PAGE = 'https://www.elections.alaska.gov/candidates/';
/** The list link of the page, as the snapshot entry's `link_pattern` writes it. */
export const AK_LIST_LINK = String.raw`/candidates/\?election=\d{2}[a-z]+$`;
/** The most pages of one list the fetch reads (the 2026 general's list has three). */
export const AK_MAX_PAGES = 20;

/** A candidate contest's table header, in order. */
export const AK_COLUMNS: readonly string[] = [
  'Candidate Name on Ballot',
  'Campaign Address',
  'Contact',
  'Election Pamphlet Information',
];
/** A judicial retention contest's table header, in order. */
export const AK_JUDICIAL_COLUMNS: readonly string[] = [
  'Candidate Name on Ballot',
  'Address',
  'Contact',
  'Election Pamphlet Information',
];
/** The tables' columns that carry contact data: never copied into the stored body (D-084). */
export const AK_CONTACT_COLUMNS: readonly string[] = ['Campaign Address', 'Address', 'Contact'];

/** The stored body's columns: the part, the list's election and date line, then the name cell's parts. */
export const AK_COMBINED_COLUMNS: readonly string[] = [
  'PartUrl',
  'Election',
  'Election Date',
  'Contest',
  'Name',
  'Labels',
  'Flag',
];

function at(column: string): number {
  return AK_COMBINED_COLUMNS.indexOf(column);
}

/** The indexes of the columns `parse` reads. */
const COLUMN = {
  part: at('PartUrl'),
  election: at('Election'),
  date: at('Election Date'),
  contest: at('Contest'),
  name: at('Name'),
  labels: at('Labels'),
  flag: at('Flag'),
} as const;

/** A candidate contest's names are written last name first (`Last, First M. "Nick"`). */
export const AK_NAME_FORMAT: 'last_first' | 'first_last' = 'last_first';
/** A judicial retention contest's names are written first name first (`First Last`). */
export const AK_JUDGE_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** Every row is a filing for an office in Alaska. */
const JURISDICTION = 'Alaska';
/** A judicial retention contest's heading. */
const COURT = /\bcourt\b/iu;
/** The list's date line: `Election Date November 3, 2026`. */
const DATE_LINE = /^Election Date /u;
/** A parenthesised label of the name cell. */
const LABEL = /\(([^()]*)\)/gu;
/** The separator of a joint ticket's two contests, names and designations (`Last, First/ Last, First` too). */
const TICKET = /\s*\/\s*/u;
const BOM = String.fromCharCode(0xfeff);

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function cell(record: readonly string[], index: number): string {
  return clean(record[index] ?? '');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function sameHeader(found: readonly string[], expected: readonly string[]): boolean {
  return found.length === expected.length && found.every((value, i) => value === expected[i]);
}

/**
 * The election, date line and allow-listed rows of one page; FilingFormatError for a page that is
 * not the list: no election heading or date line, no contest, or a contest with another header.
 */
function partRows(part: RawPart): { election: string; date: string; rows: string[][] } {
  let text = Buffer.from(part.body).toString('utf8');
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  const $ = load(text);
  const info = $('.election-info').first();
  const election = clean(info.children('h2').first().text());
  const date =
    info
      .find('em')
      .toArray()
      .map((em) => clean($(em).text()))
      .find((line) => DATE_LINE.test(line)) ?? '';
  if (election === '' || date === '') {
    throw new FilingFormatError('a page names no election or election date');
  }
  const sections = $('section.candidates-table').toArray();
  if (sections.length === 0) {
    throw new FilingFormatError('a page holds no contest');
  }
  const rows: string[][] = [];
  for (const section of sections) {
    const heading = $(section).children('h4');
    const table = $(section).children('table');
    if (heading.length !== 1 || table.length !== 1) {
      throw new FilingFormatError('a contest has no single heading and table');
    }
    const contest = clean(heading.text());
    const header = table
      .find('thead tr')
      .first()
      .children('th')
      .toArray()
      .map((th) => clean($(th).text()));
    const expected = COURT.test(contest) ? AK_JUDICIAL_COLUMNS : AK_COLUMNS;
    if (contest === '' || !sameHeader(header, expected)) {
      throw new FilingFormatError('a contest table does not have the list header');
    }
    for (const tr of table.find('tbody').first().children('tr').toArray()) {
      const cells = $(tr).children('td');
      if (cells.length !== expected.length) {
        rows.push([contest, '', '', '']);
        continue;
      }
      // Only the name cell is read; the address, contact and pamphlet cells never are.
      const first = cells.eq(0);
      const strong = first.find('strong');
      if (strong.length !== 1) {
        // Written with no name, so `parse` counts it as an unreadable row.
        rows.push([contest, '', '', '']);
        continue;
      }
      // A write-in candidate's cell is headed by its status in a span.
      const flag = first
        .find('span')
        .toArray()
        .map((span) => clean($(span).text()))
        .filter((value) => value !== '')
        .join(' ');
      rows.push([contest, clean(strong.text()), clean(first.find('small').text()), flag]);
    }
  }
  return { election, date, rows };
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

/**
 * One CSV from the pages, sorted by URL: AK_COMBINED_COLUMNS, each contest row after its page's
 * URL, election and date line; every field quoted, `\r\n` line ends. Same parts, same bytes. A
 * page that is not the list is FilingFormatError.
 */
export function combineAkParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [AK_COMBINED_COLUMNS.map(quoted).join(',')];
  for (const part of sorted) {
    const { election, date, rows } = partRows(part);
    for (const row of rows) {
      lines.push([part.url, election, date, ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** The address a row cites: its page when that is a list page of the Division's host, else the Candidates page. */
export function akSourceUrl(partUrl: string): string {
  try {
    const url = new URL(partUrl);
    if (
      url.protocol === 'https:' &&
      url.host === AK_HOST &&
      url.pathname === '/candidates/' &&
      /^\d{2}[a-z]+$/u.test(url.searchParams.get('election') ?? '')
    ) {
      return url.href;
    }
  } catch {
    // A malformed address cites the Candidates page.
  }
  return AK_CANDIDATES_PAGE;
}

/**
 * The election a list names, from its heading and date line (`2026 General Election`, `Election
 * Date November 3, 2026`): the date the list prints and the kind its heading names, a judicial
 * retention contest of a general election `retention`. Null when the two name no single election.
 */
export function akElection(
  election: string,
  dateLine: string,
  contest: string,
): { date: string; kind: ElectionKind } | null {
  const found = electionOfLabel(`${election} ${dateLine}`);
  // The heading's year is the date's.
  if (found === null || !election.startsWith(`${found.date.slice(0, 4)} `)) {
    return null;
  }
  return found.kind === 'general' && COURT.test(contest) ? { ...found, kind: 'retention' } : found;
}

/** A name cell's labels: the designation (the first of two or more, else none) and the status label. */
export function akLabels(
  labels: string,
  flag: string,
): { designation: string | null; status: string | null } {
  const groups = [...labels.matchAll(LABEL)].map((match) => clean(match[1] ?? ''));
  const last = groups.at(-1);
  return {
    designation: groups.length >= 2 ? (groups[0] ?? null) : null,
    status: flag !== '' ? flag : (last ?? null),
  };
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/**
 * One record to its allow-listed rows: one per person, the Governor and the Lieutenant Governor of
 * a joint ticket each with the contest the heading names for them and the designation written for
 * them. Null when it is short, a required field is empty, its status is unmapped, its ticket does
 * not name a person per contest, or its election cannot be placed.
 */
function readRecord(
  record: readonly string[],
  parse: ParseContext,
): { reads: Read[]; designations: string[]; status: string } | null {
  if (record.length !== AK_COMBINED_COLUMNS.length) {
    return null;
  }
  const contest = cell(record, COLUMN.contest);
  const name = cell(record, COLUMN.name);
  const labels = akLabels(cell(record, COLUMN.labels), cell(record, COLUMN.flag));
  if (contest === '' || name === '' || labels.status === null) {
    return null;
  }
  const election = akElection(cell(record, COLUMN.election), cell(record, COLUMN.date), contest);
  if (election === null) {
    return null;
  }
  let status: AllowedFilingRow['status'];
  try {
    status = akStatus(labels.status);
  } catch (error) {
    if (error instanceof UnmappedStatusError) {
      return null;
    }
    throw error;
  }
  const offices = contest.split(TICKET).map(clean);
  const people = name.split(TICKET).map(clean);
  if (offices.length !== people.length || people.some((person) => person === '')) {
    return null;
  }
  const written = labels.designation?.split(TICKET).map(clean) ?? [];
  const designations = people.map((_person, i) =>
    written.length === people.length ? (written[i] ?? null) : (written[0] ?? null),
  );
  const format = COURT.test(contest) ? AK_JUDGE_NAME_FORMAT : AK_NAME_FORMAT;
  const sourceUrl = akSourceUrl(cell(record, COLUMN.part));
  const reads = people.map((person, i): Read => {
    const officeText = offices[i] ?? contest;
    const draft: AllowedFilingRow = {
      name: person,
      ...nameParts(person, format),
      office_text: officeText,
      district_text: akDistrictText(officeText),
      jurisdiction_text: JURISDICTION,
      party: akParty(designations[i] ?? null),
      filed_on: null,
      status,
      election_date: election.date,
      source_url: sourceUrl,
    };
    return { row: draft, electionKind: election.kind, officeHint: resolveOffice(draft, parse) };
  });
  return {
    reads,
    designations: designations.filter((d): d is string => d !== null && d !== ''),
    status: labels.status,
  };
}

/** Pure: the combined body to allow-listed rows. */
export function parseAkList(raw: Uint8Array, parse: ParseContext): ParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined list');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (header === undefined || !sameHeader(header.map(clean), AK_COMBINED_COLUMNS)) {
    throw new FilingFormatError('the header is not the combined list header');
  }
  let errors = 0;
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  for (const record of data) {
    const read = readRecord(record, parse);
    if (read === null) {
      errors += 1;
      continue;
    }
    statusLabels.add(read.status);
    for (const designation of read.designations) {
      partyLabels.add(designation);
    }
    for (const one of read.reads) {
      const key = filingKey({
        state: AK_STATE,
        source: AK_SOURCE_ID,
        electionDate: one.row.election_date,
        officeText: one.row.office_text,
        rawName: one.row.name,
      });
      // The same candidate on two pages is one filing; a copy that disagrees is counted.
      const plain = JSON.stringify({ ...one, row: { ...one.row, source_url: '' } });
      const before = seen.get(key);
      if (before !== undefined) {
        if (before !== plain) {
          errors += 1;
        }
        continue;
      }
      seen.set(key, plain);
      rows.push({ ...one, facts: [] });
    }
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    ...(data.length === 0 ? { listedEmpty: true } : {}),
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

/** The https address of the list the Candidates page links (the greatest when several match), or null. */
export function listLink(html: string, pageUrl: string): string | null {
  const link = chooseListLink(html, pageUrl, AK_LIST_LINK);
  // https only (crawl policy rule 9): an http link is never taken, nor upgraded here.
  return link !== null && link.startsWith('https://') ? link : null;
}

/**
 * The list's other pages a page links, sorted: the list's own address with one more parameter,
 * the view's page number (`frm-page-407=2`), from 2 up. Page 1 is the list itself.
 */
export function pageLinks(html: string, pageUrl: string, listUrl: string): string[] {
  const list = new URL(listUrl);
  const $ = load(html);
  const found = new Set<string>();
  $('a[href]').each((_index, element) => {
    const href = $(element).attr('href');
    if (href === undefined) {
      return;
    }
    let url: URL;
    try {
      url = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (url.origin !== list.origin || url.pathname !== list.pathname) {
      return;
    }
    const extra = [...url.searchParams.keys()].filter((key) => key !== 'election');
    const [param] = extra;
    if (
      url.searchParams.get('election') !== list.searchParams.get('election') ||
      extra.length !== 1 ||
      param === undefined ||
      !/^frm-page-\d{1,6}$/u.test(param)
    ) {
      return;
    }
    const page = url.searchParams.get(param) ?? '';
    if (!/^\d{1,3}$/u.test(page) || Number(page) < 2) {
      return;
    }
    url.hash = '';
    found.add(url.href);
  });
  return [...found].sort(byteOrder);
}

/** `raw/filings/AK/<YYYY-MM-DD>/ak-elections/<HHMMSS>Z.html` for the UTC time of `when`. */
function partKey(when: Date): string {
  const iso = when.toISOString();
  return bucketKeys.rawFilings(
    AK_STATE,
    iso.slice(0, 10),
    AK_SOURCE_ID,
    iso.slice(11, 19).replaceAll(':', ''),
    'html',
  );
}

/** What the fetch needs from outside: the fetcher (the run's when null) and a clock for the parts' keys. */
export type AkElectionsDeps = {
  readonly fetcher: Fetcher | null;
  readonly clock: () => Date;
};

/**
 * The adapter's fetch: the Candidates page through the fetch layer (it holds no personal data),
 * then the list it links and each of the list's pages downloaded straight into raw/filings/ (never
 * through the fetch cache), each a part with its own sidecar, then the parts combined into one
 * body. Never null: the list spans several pages, so no conditional request is made.
 */
export async function fetchAkList(
  ctx: AdapterContext,
  deps: AkElectionsDeps,
): Promise<RawSnapshot> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  const page = await fetcher.fetch({ url: AK_CANDIDATES_PAGE, class: 'adapter', state: AK_STATE });
  if (page.kind !== 'ok') {
    throw fetchError(page);
  }
  const html = await ctx.run.bucket.getBytes(page.cacheKey);
  if (html === null) {
    throw new FilingFetchError('fetch_failed', 'the Candidates page is not in the cache');
  }
  const listUrl = listLink(decodeHtml(html, page.contentType), page.finalUrl);
  if (listUrl === null) {
    throw new FilingFetchError('fetch_failed', 'the Candidates page links no list');
  }
  const queue = [listUrl];
  const queued = new Set(queue);
  const parts: RawPart[] = [];
  // Each part's key carries its request's start time, at least a second after the last and after
  // the run's start, whose second names the combined body.
  let last = ctx.run.now.getTime();
  for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
    const started = new Date(Math.max(deps.clock().getTime(), last + 1000));
    last = started.getTime();
    const bodyKey = partKey(started);
    const result = await fetcher.download(
      { url, class: 'adapter', state: AK_STATE, purpose: `snapshot:${AK_SOURCE_ID}` },
      bodyKey,
    );
    if (result.kind !== 'ok') {
      throw fetchError(result);
    }
    await recordRawSnapshot(ctx.run.bucket, {
      bodyKey,
      url,
      fetchedAt: started.toISOString(),
      status: result.status,
      etag: result.etag,
      lastModified: result.lastModified,
      sha256: result.sha256,
      bytes: result.bytes,
    });
    const body = await readRawBody(ctx.run.bucket, bodyKey);
    parts.push({ url, label: null, fetchedAt: started.toISOString(), body });
    for (const next of pageLinks(decodeHtml(body, result.contentType), url, listUrl)) {
      if (!queued.has(next) && queued.size < AK_MAX_PAGES) {
        queued.add(next);
        queue.push(next);
      }
    }
  }
  let body: Uint8Array;
  try {
    body = combineAkParts(parts);
  } catch {
    // A page that is not the list (an error page) is the source's failure, not a parse.
    throw new FilingFetchError('fetch_failed', 'a page is not the list');
  }
  await mergeParts(
    ctx.run.bucket,
    AK_SOURCE_ID,
    parts.map((part) => ({ url: part.url, label: part.label, seenAt: part.fetchedAt })),
  );
  return putRawSnapshot(ctx.run.bucket, {
    state: AK_STATE,
    source: AK_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: listUrl,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}

/** The adapter with its own fetcher (the run's when null) and clock. */
export function createAkElections(deps: {
  readonly fetcher: Fetcher | null;
  readonly clock?: () => Date;
}): FilingAdapter & MultiPartSource {
  const fetchDeps: AkElectionsDeps = {
    fetcher: deps.fetcher,
    clock: deps.clock ?? (() => new Date()),
  };
  return {
    id: AK_SOURCE_ID,
    state: AK_STATE,
    class: 'fragmented',
    // Several pages per list (D-083's hourly cadence is for one file).
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchAkList(ctx, fetchDeps),
    parse: parseAkList,
    combineParts: combineAkParts,
  };
}

/** The Alaska adapter; its fetch uses the run's fetcher. */
export const akElections: FilingAdapter & MultiPartSource = createAkElections({ fetcher: null });
