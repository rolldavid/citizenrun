// The North Dakota Secretary of State adapter: the Contest/Candidate List of each election the
// office publishes at vip.sos.nd.gov (`candidatelist.aspx?eid=<election id>`), an ASP.NET page
// whose header names the election ("2026 General Election Contest/Candidate List") and whose grid
// shows every contest and candidate once a visitor presses "Search" with the jurisdiction "All"
// that the page opens on. The fetch presses it in the browser session of the fetch layer (D-325
// class b, D-331), reads the header and the grid of each election as one part, and stores one
// combined body. Only the portal's host is reached.
//
// The list holds the filings the Secretary of State takes (federal, statewide, legislative and
// judicial seats) and the county, soil conservation district and Garrison Diversion Conservancy
// District contests on the same ballot, so it covers local offices (county offices). City, park,
// school and township candidates file with other officers and are not on it (D-325, class c).
//
// The grid carries each candidate's mailing address, email, website and phone (D-084): the part
// holds them in memory only, `combineParts` copies the allow-listed cells alone into the stored
// body, and `parse` reads that body by the indexes of its columns.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { novemberElectionDay } from '@citizenrun/rules';
import { BrowserExportError, openBrowserSession } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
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
import { resolveOffice } from './contest-map.ts';
import { ND_SOS_PRESENCE_STATUS, ndParty } from './status-map.ts';

export const ND_SOURCE_ID = 'nd-sos';
export const ND_STATE = 'ND';
/** The portal's host: the only host the session reaches. */
export const ND_HOST = 'vip.sos.nd.gov';
/** The list page; `eid` names the election. */
export const ND_LIST_PAGE = 'https://vip.sos.nd.gov/candidatelist.aspx';
/**
 * The elections whose lists are read, by the page's `eid`: 348 is the 2026 General Election, the
 * list the Secretary of State's elections page linked as "See Candidates" (seen 2026-11-29). The
 * next election's list takes a new id, added here when the office links it.
 */
export const ND_ELECTION_IDS: readonly string[] = ['348'];
/** The control that shows the grid; the jurisdiction select opens on "All". */
export const ND_SEARCH_CONTROL = 'Search';
/** The page's header, which names the election the list is for. */
export const ND_HEADER_SELECTOR = '#ctl00_ContentPlaceHolder1_lblFormHeader';
/** The grid of contests and candidates. */
export const ND_GRID_SELECTOR = '#ctl00_ContentPlaceHolder1_rgCandidate_ctl00';
/** What the session reads after the search: the page's form, which holds the header and the grid. */
export const ND_FORM_SELECTOR = 'form';

/** The grid's header, in order, as the page wrote it for the 2026 general (read 2026-12-15). */
export const ND_GRID_COLUMNS: readonly string[] = [
  'Contest',
  'Term Length',
  'Contest',
  'District',
  'County',
  'Name',
  'First Name',
  'Middle Name',
  'Last Name',
  'Party',
  'Mailing Address',
  'Email / Web',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Email',
  'Website',
];

/** The grid's address, contact and website columns: never copied into the stored body (D-084). */
export const ND_GRID_CONTACT_COLUMNS: readonly string[] = [
  'Mailing Address',
  'Email / Web',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Email',
  'Website',
];

/** The grid columns the stored body copies, by their index in ND_GRID_COLUMNS. */
const GRID = {
  shown: 0, // the contest as shown, its district on a second line
  contest: 2,
  district: 3,
  county: 4,
  name: 5,
  party: 9,
} as const;

/** The stored body's columns: the part, the election its header names, then the allow-listed cells. */
export const ND_COMBINED_COLUMNS: readonly string[] = [
  'PartUrl',
  'Election',
  'Contest Shown',
  'Contest',
  'District',
  'County',
  'Name',
  'Party',
];

function at(column: string): number {
  return ND_COMBINED_COLUMNS.indexOf(column);
}

/** The indexes of the columns `parse` reads. */
const COLUMN = {
  election: at('Election'),
  shown: at('Contest Shown'),
  contest: at('Contest'),
  district: at('District'),
  county: at('County'),
  name: at('Name'),
  party: at('Party'),
} as const;

/**
 * The list's name cells read first name first (`Julie Fedorchak`, `James T Shockman`); the grid's
 * separate first, middle and last name columns are not copied.
 */
export const ND_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** The County cell of a contest the whole state votes on. */
const STATEWIDE_COUNTY = 'STATE';
/** The contest of a county's official newspaper: its rows name newspapers, not candidates. */
const NEWSPAPER_CONTEST = /^county official newspaper$/iu;
const BOM = String.fromCharCode(0xfeff);
const HEADER = /^(\d{4}) (.+?) Election Contest\/Candidate List$/u;

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function cell(record: readonly string[], index: number): string {
  return clean(record[index] ?? '');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The URL of one election's list. */
export function ndListUrl(electionId: string): string {
  return `${ND_LIST_PAGE}?eid=${encodeURIComponent(electionId)}`;
}

/** The election a header's text names (`2026 General Election`); null when the text is not the list's header. */
export function ndElectionOfHeader(text: string): string | null {
  const match = HEADER.exec(clean(text));
  return match === null ? null : `${match[1] ?? ''} ${match[2] ?? ''} Election`;
}

/**
 * One part from the page's form after the search: the header and the grid, nothing else of the
 * page. FilingFormatError when either is missing.
 */
export function ndPartOfForm(formHtml: string): Uint8Array {
  const $ = load(formHtml);
  const header = $(ND_HEADER_SELECTOR).first();
  const grid = $(ND_GRID_SELECTOR).first();
  if (header.length === 0 || grid.length === 0) {
    throw new FilingFormatError('the page holds no list header or grid');
  }
  return new Uint8Array(Buffer.from(`<div>${$.html(header)}${$.html(grid)}</div>`, 'utf8'));
}

/** The text of a cell's first line (a contest cell shows its district on a second line). */
function firstLine($: CheerioAPI, html: string): string {
  const [first] = html.split(/<br\s*\/?>/iu);
  return clean(load(first ?? '').text());
}

/**
 * The election and allow-listed rows of one part; FilingFormatError for a page that is not the
 * list: no header naming an election, no grid, or a grid with another header.
 */
function partRows(part: RawPart): { election: string; rows: string[][] } {
  let text = Buffer.from(part.body).toString('utf8');
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  const $ = load(text);
  const election = ndElectionOfHeader($(ND_HEADER_SELECTOR).first().text());
  if (election === null) {
    throw new FilingFormatError('a part names no election');
  }
  const grid = $(ND_GRID_SELECTOR).first();
  if (grid.length === 0) {
    throw new FilingFormatError('a part holds no grid');
  }
  const header = grid
    .find('thead tr')
    .first()
    .find('th')
    .toArray()
    .map((th) => clean($(th).text()));
  if (
    header.length !== ND_GRID_COLUMNS.length ||
    header.some((column, index) => column !== ND_GRID_COLUMNS[index])
  ) {
    throw new FilingFormatError('a part does not have the grid header');
  }
  const rows: string[][] = [];
  for (const tr of grid.find('tbody').first().children('tr').toArray()) {
    const row = $(tr);
    // The grid's empty message is one row of class rgNoRecords.
    if (row.hasClass('rgNoRecords')) {
      continue;
    }
    const cells = row.children('td').toArray();
    if (cells.length !== ND_GRID_COLUMNS.length) {
      // Written with no cells, so `parse` counts it as an unreadable row.
      rows.push(['', '', '', '', '', '']);
      continue;
    }
    const text = (index: number): string => clean($(cells[index]).text());
    rows.push([
      firstLine($, $(cells[GRID.shown]).html() ?? ''),
      text(GRID.contest),
      text(GRID.district),
      text(GRID.county),
      text(GRID.name),
      text(GRID.party),
    ]);
  }
  return { election, rows };
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

/**
 * One CSV from the parts, sorted by URL then label: ND_COMBINED_COLUMNS, each grid row after its
 * part's URL and election; every field quoted, `\r\n` line ends. Same parts, same bytes. A part
 * that is not the list is FilingFormatError.
 */
export function combineNdParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [ND_COMBINED_COLUMNS.map(quoted).join(',')];
  for (const part of sorted) {
    const { election, rows } = partRows(part);
    for (const row of rows) {
      lines.push([part.url, election, ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/**
 * The date and kind of the election a header names: a general election is the first Tuesday after
 * the first Monday in November of its year (N.D.C.C. 16.1-13-01); a primary is the one primary date
 * of its year in the context. Null for another election or a year with no single primary date.
 */
export function resolveNdElection(
  election: string,
  parse: ParseContext,
): { date: string; kind: ElectionKind } | null {
  const match = /^(\d{4}) (.+) Election$/u.exec(election);
  if (match === null) {
    return null;
  }
  const year = match[1] ?? '';
  const type = (match[2] ?? '').toLowerCase();
  if (type === 'general') {
    return { date: novemberElectionDay(Number(year)), kind: 'general' };
  }
  if (type === 'primary') {
    const dates = [
      ...new Set(
        parse.elections
          .filter((e) => e.kind === 'primary' && e.date.startsWith(`${year}-`))
          .map((e) => e.date),
      ),
    ];
    const [only] = dates;
    return dates.length === 1 && only !== undefined ? { date: only, kind: 'primary' } : null;
  }
  return null;
}

/** The office text: the contest as shown, then the District, then the County unless the contest is statewide. */
export function ndOfficeText(shown: string, district: string, county: string): string {
  return [shown, district, county === STATEWIDE_COUNTY ? '' : county]
    .filter((part) => part !== '')
    .join(', ');
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** One record to its allow-listed fields, or null when it is short, a required field is empty or its election cannot be placed. */
function readRecord(record: readonly string[], parse: ParseContext): Read | null {
  if (record.length !== ND_COMBINED_COLUMNS.length) {
    return null;
  }
  const shown = cell(record, COLUMN.shown);
  const name = cell(record, COLUMN.name);
  if (shown === '' || cell(record, COLUMN.contest) === '' || name === '') {
    return null;
  }
  const election = resolveNdElection(cell(record, COLUMN.election), parse);
  if (election === null) {
    return null;
  }
  const district = cell(record, COLUMN.district);
  const county = cell(record, COLUMN.county);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, ND_SOS_NAME_FORMAT),
    office_text: ndOfficeText(shown, district, county),
    district_text: district === '' ? null : district,
    jurisdiction_text: county === '' || county === STATEWIDE_COUNTY ? null : county,
    party: ndParty(cell(record, COLUMN.party)),
    filed_on: null,
    status: ND_SOS_PRESENCE_STATUS,
    election_date: election.date,
    source_url: ND_LIST_PAGE,
  };
  return { row: draft, electionKind: election.kind, officeHint: resolveOffice(draft, parse) };
}

/** A contest row the list shows with no candidate: the Name and Party cells empty, every other cell read. */
function isOpenContest(record: readonly string[]): boolean {
  return (
    record.length === ND_COMBINED_COLUMNS.length &&
    cell(record, COLUMN.shown) !== '' &&
    cell(record, COLUMN.name) === '' &&
    cell(record, COLUMN.party) === ''
  );
}

/**
 * Pure: the combined body to allow-listed rows. A county's official newspaper (its rows name
 * newspapers) and a contest the list shows with no candidate are withheld, not rows.
 */
export function parseNdList(raw: Uint8Array, parse: ParseContext): ParseResult {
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
  if (
    header === undefined ||
    header.length !== ND_COMBINED_COLUMNS.length ||
    header.some((column, index) => column.trim() !== ND_COMBINED_COLUMNS[index])
  ) {
    throw new FilingFormatError('the header is not the combined list header');
  }
  let errors = 0;
  let withheld = 0;
  const partyLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  for (const record of data) {
    if (NEWSPAPER_CONTEST.test(cell(record, COLUMN.contest)) || isOpenContest(record)) {
      withheld += 1;
      continue;
    }
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    const read = readRecord(record, parse);
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: ND_STATE,
      source: ND_SOURCE_ID,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    // The same candidate twice for one contest and date is one filing; a copy that disagrees is counted.
    const plain = JSON.stringify(read);
    const before = seen.get(key);
    if (before !== undefined) {
      if (before !== plain) {
        errors += 1;
      }
      continue;
    }
    seen.set(key, plain);
    rows.push({ ...read, facts: [] });
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
    withheld,
    ...(data.length === 0 ? { listedEmpty: true } : {}),
  };
}

/** A browser session for one fetch: the step the fetch needs, and its close. */
export type NdSosSession = Pick<FormBrowserSession, 'readTablePages' | 'close'>;

/** What the adapter's fetch needs from outside: a browser session. */
export type NdSosDeps = {
  readonly openSession: (ctx: AdapterContext) => Promise<NdSosSession>;
};

/** The run's fetcher when it is the pipeline's (it is for every command that fetches), else null. */
function pipelineFetcher(fetcher: Fetcher): PipelineFetcher | null {
  const candidate = fetcher as Partial<PipelineFetcher>;
  return typeof candidate.robotsFor === 'function' &&
    typeof candidate.acquireHostSlot === 'function' &&
    typeof candidate.isForbidden === 'function'
    ? (fetcher as PipelineFetcher)
    : null;
}

/** The run's fetcher and a Playwright session of the fetch layer, only the portal's host reached. */
export const ND_SOS_LIVE_DEPS: NdSosDeps = {
  async openSession(ctx) {
    const fetcher = pipelineFetcher(ctx.run.fetcher);
    if (fetcher === null) {
      throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
    }
    return openBrowserSession(fetcher, ctx.run.log, { hosts: [ND_HOST] });
  },
};

/** The fetch layer's refusal as the adapter's: a refusal `disallowed`, a challenge `challenge`, anything else `fetch_failed`. */
function asFetchError(error: unknown): FilingFetchError {
  if (error instanceof FilingFetchError) {
    return error;
  }
  if (error instanceof BrowserExportError) {
    switch (error.result) {
      case 'disallowed':
        return new FilingFetchError('disallowed');
      case 'challenge':
        return new FilingFetchError('challenge');
      case 'error':
        return new FilingFetchError('fetch_failed');
    }
  }
  return new FilingFetchError('fetch_failed');
}

/**
 * Every election's list as a part: loads the page, presses "Search" as a visitor does (choosing
 * nothing: the jurisdiction select opens on "All") and keeps the header and the grid, labelled
 * with the election the header names. Never types into a field or posts a form by hand (D-331).
 */
export async function readNdParts(
  ctx: AdapterContext,
  session: Pick<FormBrowserSession, 'readTablePages'>,
): Promise<readonly RawPart[]> {
  const fetchedAt = ctx.run.now.toISOString();
  const parts: RawPart[] = [];
  for (const id of ND_ELECTION_IDS) {
    const url = ndListUrl(id);
    const pages = await session.readTablePages({
      pageUrl: url,
      state: ND_STATE,
      choices: [],
      presses: [ND_SEARCH_CONTROL],
      table: ND_FORM_SELECTOR,
      pageSize: null,
      nextText: null,
      maxPages: 1,
    });
    let body: Uint8Array;
    try {
      body = ndPartOfForm(pages[0]?.html ?? '');
    } catch {
      throw new FilingFetchError('fetch_failed', 'the page is not the list');
    }
    const election = ndElectionOfHeader(
      load(Buffer.from(body).toString('utf8'))(ND_HEADER_SELECTOR).text(),
    );
    if (election === null) {
      throw new FilingFetchError('fetch_failed', 'the page names no election');
    }
    parts.push({ url, label: election, fetchedAt, body });
  }
  return parts;
}

/** The adapter's fetch: the parts read in one session, combined, then putRawSnapshot. Never null (the portal answers no conditional request). */
async function fetchWith(ctx: AdapterContext, deps: NdSosDeps): Promise<RawSnapshot> {
  let session: NdSosSession;
  try {
    session = await deps.openSession(ctx);
  } catch (error) {
    throw asFetchError(error);
  }
  let parts: readonly RawPart[];
  try {
    parts = await readNdParts(ctx, session);
  } catch (error) {
    throw asFetchError(error);
  } finally {
    await session.close();
  }
  let body: Uint8Array;
  try {
    body = combineNdParts(parts);
  } catch {
    // A part that is not the list (an error page) is the source's failure, not a parse.
    throw new FilingFetchError('fetch_failed', 'a part is not the list');
  }
  await mergeParts(
    ctx.run.bucket,
    ND_SOURCE_ID,
    parts.map((part) => ({ url: part.url, label: part.label, seenAt: part.fetchedAt })),
  );
  return putRawSnapshot(ctx.run.bucket, {
    state: ND_STATE,
    source: ND_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: ND_LIST_PAGE,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}

/** The adapter with its own session dependency. */
export function createNdSos(deps: NdSosDeps): FilingAdapter & MultiPartSource {
  return {
    id: ND_SOURCE_ID,
    state: ND_STATE,
    class: 'fragmented',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchWith(ctx, deps),
    parse: parseNdList,
    combineParts: combineNdParts,
  };
}

/** The North Dakota adapter; its fetch uses the run's fetcher and the fetch layer's browser. */
export const ndSos: FilingAdapter & MultiPartSource = createNdSos(ND_SOS_LIVE_DEPS);
