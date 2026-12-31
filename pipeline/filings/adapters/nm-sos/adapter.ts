// The New Mexico Secretary of State adapter: the candidate portal's Contest/Candidate List, an
// ASP.NET page of the election the office has set current, whose "Export List" control posts the
// page back and returns the list as a spreadsheet (by default "Excel (xls)", which is an HTML table).
// The page's header names the election ("2026 General Election Contest/Candidate List"); the export
// names none. The fetch reads the header and presses the export through the browser session of the
// fetch layer (D-331), choosing nothing, and stores one CSV body: the election, then every column of
// the export. Only the portal's host is reached.
//
// The list holds the filings the Secretary of State takes (federal, statewide, judicial and Public
// Education Commission seats) and those county clerks take for the same election (legislative,
// county and magistrate seats), each under its filing county. Municipal, school and special-district
// candidates of other elections file with other officers, so the adapter covers no local office
// as a whole (D-325).
//
// The export carries each candidate's mailing and physical address, city, state, zip, phone and
// email (D-084): the stored body keeps the cells, and `parse` reads each row by the indexes of its
// allow-listed columns only, so none of those columns is ever read into a variable.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { novemberElectionDay } from '@citizenrun/rules';
import { BrowserExportError, openBrowserSession } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { assertHostAvailable, recordHostAccessStop } from '../../host-guard.ts';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { UnmappedStatusError, mapStatus } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { resolveOffice } from './contest-map.ts';
import { NM_SOS_STATUS_MAP, nmParty } from './status-map.ts';

export const NM_SOURCE_ID = 'nm-sos';
export const NM_STATE = 'NM';
/** The list page; it opens on the current election with the filing county "State". */
export const NM_LIST_URL = 'https://candidateportal.servis.sos.state.nm.us/CandidateList.aspx';
/** The portal's host: the only host the session reaches. */
export const NM_HOSTS: readonly string[] = ['candidateportal.servis.sos.state.nm.us'];
/** The page's export control. */
export const NM_EXPORT_BUTTON_TEXT = 'Export List';
/** The page's header, which names the election the list is for. */
export const NM_HEADER_SELECTOR = '#MainContent_lblFormHeader';

/** The export's header, in order, as the portal wrote it for the 2026 general (read 2026-11-29). */
export const NM_SOS_COLUMNS: readonly string[] = [
  'Contest',
  'District',
  'Filing County',
  'First Name',
  'Middle Name',
  'Last Name',
  'Party',
  'Mailing Address',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Email',
  'Website',
  'Filing Date/Time',
  'Ballot Order',
  'Status',
];

/** The export's address and contact columns: never read (D-084). */
export const NM_SOS_CONTACT_COLUMNS: readonly string[] = [
  'Mailing Address',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Email',
];

/** The stored body's own column, then the export's. */
export const NM_COMBINED_COLUMNS: readonly string[] = ['Election', ...NM_SOS_COLUMNS];

function at(column: string): number {
  return NM_COMBINED_COLUMNS.indexOf(column);
}

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  election: at('Election'),
  contest: at('Contest'),
  district: at('District'),
  county: at('Filing County'),
  first: at('First Name'),
  middle: at('Middle Name'),
  last: at('Last Name'),
  party: at('Party'),
  filed: at('Filing Date/Time'),
  status: at('Status'),
} as const;

const BOM = String.fromCharCode(0xfeff);
const FILED_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/u;
const HEADER = /^(\d{4}) (.+?) Election Contest\/Candidate List$/u;
const RETENTION = /^judicial retention/iu;
/** A suffix the list writes at the end of the Last Name cell (`EVANS, SR`). */
const LAST_NAME_SUFFIX = /^(.+?),?\s+(jr|sr|ii|iii|iv)\.?$/iu;

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function cell(record: readonly string[], index: number): string {
  return clean(record[index] ?? '');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The election the page's header names (`2026 General Election`); null when the header is not the list's. */
export function nmElectionOfHeader(html: string): string | null {
  const text = clean(load(html).text());
  const match = HEADER.exec(text);
  return match === null ? null : `${match[1] ?? ''} ${match[2] ?? ''} Election`;
}

/** The export's records, header first checked against NM_SOS_COLUMNS; FilingFormatError for anything else. */
export function nmExportRecords(body: Uint8Array): string[][] {
  let text = Buffer.from(body).toString('utf8');
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  const $ = load(text);
  const table = $('table').first();
  if (table.length === 0) {
    throw new FilingFormatError('the export holds no table');
  }
  const [head, ...rows] = table.find('tr').toArray();
  const header =
    head === undefined
      ? []
      : $(head)
          .find('th,td')
          .toArray()
          .map((c) => clean($(c).text()));
  if (
    header.length !== NM_SOS_COLUMNS.length ||
    header.some((column, index) => column !== NM_SOS_COLUMNS[index])
  ) {
    throw new FilingFormatError('the export does not have the list header');
  }
  const records: string[][] = [];
  for (const row of rows) {
    const cells = $(row).find('td').toArray();
    // The grid's empty message is one cell across every column.
    if (cells.length === 1 && $(cells[0]).attr('colspan') !== undefined) {
      continue;
    }
    records.push(cells.map((c) => clean($(c).text())));
  }
  return records;
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

/** One CSV of the export: the combined columns, then each row after the election. Same input, same bytes. */
export function combineNmList(election: string, exported: Uint8Array): Uint8Array {
  const lines = [NM_COMBINED_COLUMNS.map(quoted).join(',')];
  for (const row of nmExportRecords(exported)) {
    lines.push([election, ...row].map(quoted).join(','));
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** A `Filing Date/Time` cell (`2/3/2026 9:44:07 AM`) as an ISO date, or null when it is not a real date. */
export function nmFiledOn(text: string): string | null {
  const match = FILED_DATE.exec(text);
  if (match === null) {
    return null;
  }
  const [year, month, day] = [Number(match[3]), Number(match[1]), Number(match[2])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

/**
 * The date and kind of the election the header names: a general or regular local election is the
 * first Tuesday after the first Monday in November of its year; a primary is the one primary date
 * of its year in the context. Null for another election (a special or municipal election) or a
 * year with no single primary date.
 */
export function resolveNmElection(
  election: string,
  parse: ParseContext,
): { date: string; kind: ElectionKind } | null {
  const match = /^(\d{4}) (.+) Election$/u.exec(election);
  if (match === null) {
    return null;
  }
  const year = match[1] ?? '';
  const type = (match[2] ?? '').toLowerCase();
  if (type === 'general' || type === 'regular local') {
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

/** The office text: the Contest, then the District unless the Contest already ends with it, then the Filing County. */
export function nmOfficeText(contest: string, district: string, county: string): string {
  return [contest, district === '' || contest.endsWith(district) ? '' : district, county]
    .filter((part) => part !== '')
    .join(', ');
}

/** The Last Name cell as the last name and the suffix the list writes after it (`EVANS, SR`). */
export function nmLastName(text: string): { last: string; suffix: string | null } {
  const match = LAST_NAME_SUFFIX.exec(text);
  return match === null
    ? { last: text, suffix: null }
    : { last: match[1] ?? text, suffix: match[2] ?? null };
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** One record to its allow-listed fields, or null when it is short, a required field is empty, its status is unmapped or its election cannot be placed. */
function readRecord(record: readonly string[], parse: ParseContext): Read | null {
  if (record.length !== NM_COMBINED_COLUMNS.length) {
    return null;
  }
  const contest = cell(record, COLUMN.contest);
  const name = joinNameColumns({
    first: cell(record, COLUMN.first),
    middle: cell(record, COLUMN.middle),
    ...nmLastName(cell(record, COLUMN.last)),
  });
  if (contest === '' || name === null) {
    return null;
  }
  const election = resolveNmElection(cell(record, COLUMN.election), parse);
  if (election === null) {
    return null;
  }
  let status: CandidacyStatusFromFiling;
  try {
    status = mapStatus(NM_SOS_STATUS_MAP, cell(record, COLUMN.status));
  } catch (error) {
    if (error instanceof UnmappedStatusError) {
      return null;
    }
    throw error;
  }
  const filedText = cell(record, COLUMN.filed);
  const filed = filedText === '' ? null : nmFiledOn(filedText);
  if (filedText !== '' && filed === null) {
    return null;
  }
  const district = cell(record, COLUMN.district);
  const county = cell(record, COLUMN.county);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, 'last_first'),
    office_text: nmOfficeText(contest, district, county),
    district_text: district === '' ? null : district,
    jurisdiction_text: county === '' ? null : county,
    party: nmParty(cell(record, COLUMN.party)),
    filed_on: filed,
    status,
    election_date: election.date,
    source_url: NM_LIST_URL,
  };
  return {
    row: draft,
    electionKind: RETENTION.test(contest) ? 'retention' : election.kind,
    officeHint: resolveOffice(draft, parse),
  };
}

/** Pure: the stored body (the election and the export's columns) to allow-listed rows. */
export function parseNmList(raw: Uint8Array, parse: ParseContext): ParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the stored list');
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
    header.length !== NM_COMBINED_COLUMNS.length ||
    header.some((column, index) => column.trim() !== NM_COMBINED_COLUMNS[index])
  ) {
    throw new FilingFormatError('the header is not the stored list header');
  }
  let errors = 0;
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  for (const record of data) {
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    const status = cell(record, COLUMN.status);
    if (status !== '') {
      statusLabels.add(status);
    }
    const read = readRecord(record, parse);
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: NM_STATE,
      source: NM_SOURCE_ID,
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
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}

/** A browser session for one fetch: the steps the fetch needs, and its close. */
export type NmSosSession = Pick<
  FormBrowserSession,
  'readTablePages' | 'exportAfterChoices' | 'close'
>;

/** What the adapter's fetch needs from outside: a browser session. */
export type NmSosDeps = {
  readonly openSession: (ctx: AdapterContext) => Promise<NmSosSession>;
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
export const NM_SOS_LIVE_DEPS: NmSosDeps = {
  async openSession(ctx) {
    const fetcher = pipelineFetcher(ctx.run.fetcher);
    if (fetcher === null) {
      throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
    }
    const probe = await fetcher.fetch({
      url: NM_LIST_URL,
      class: 'adapter',
      state: NM_STATE,
      purpose: `snapshot:${NM_SOURCE_ID}`,
    });
    if (probe.kind === 'disallowed') {
      throw new FilingFetchError('disallowed', probe.reason);
    }
    if (probe.kind === 'challenge') {
      throw recordHostAccessStop(ctx.run, NM_LIST_URL, 'challenge');
    }
    if (probe.kind === 'error' && probe.status === 403) {
      throw recordHostAccessStop(ctx.run, NM_LIST_URL, 'challenge');
    }
    return openBrowserSession(fetcher, ctx.run.log, { hosts: NM_HOSTS });
  },
};

/** The fetch layer's refusal as the adapter's: a refusal `disallowed`, a challenge `challenge`, anything else `fetch_failed`. */
function asFetchError(run: AdapterContext['run'], error: unknown): FilingFetchError {
  if (error instanceof FilingFetchError) {
    if (error.reason === 'disallowed' || error.reason === 'challenge') {
      return recordHostAccessStop(run, NM_LIST_URL, error.reason);
    }
    return error;
  }
  if (error instanceof BrowserExportError) {
    switch (error.result) {
      case 'disallowed':
        return recordHostAccessStop(run, NM_LIST_URL, 'disallowed');
      case 'challenge':
        return recordHostAccessStop(run, NM_LIST_URL, 'challenge');
      case 'error':
        return new FilingFetchError('fetch_failed');
    }
  }
  return new FilingFetchError('fetch_failed');
}

/** The page's header and the export, read in one session; the body combined. */
async function readList(session: NmSosSession): Promise<Uint8Array> {
  const pages = await session.readTablePages({
    pageUrl: NM_LIST_URL,
    state: NM_STATE,
    choices: [],
    table: NM_HEADER_SELECTOR,
    pageSize: null,
    nextText: null,
    maxPages: 1,
  });
  const election = nmElectionOfHeader(pages[0]?.html ?? '');
  if (election === null) {
    throw new FilingFetchError('fetch_failed', 'the page names no election');
  }
  const exported = await session.exportAfterChoices({
    pageUrl: NM_LIST_URL,
    state: NM_STATE,
    choices: [],
    buttonText: NM_EXPORT_BUTTON_TEXT,
  });
  try {
    return combineNmList(election, exported.bytes);
  } catch {
    // An export that is not the list (an error page) is the source's failure, not a parse.
    throw new FilingFetchError('fetch_failed', 'the export is not the list');
  }
}

/** The adapter's fetch: the list read in one session, then putRawSnapshot. Never null (the source answers no conditional request). */
async function fetchWith(ctx: AdapterContext, deps: NmSosDeps): Promise<RawSnapshot> {
  assertHostAvailable(ctx.run, NM_LIST_URL);
  let session: NmSosSession;
  try {
    session = await deps.openSession(ctx);
  } catch (error) {
    throw asFetchError(ctx.run, error);
  }
  let body: Uint8Array;
  try {
    body = await readList(session);
  } catch (error) {
    throw asFetchError(ctx.run, error);
  } finally {
    await session.close();
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: NM_STATE,
    source: NM_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: NM_LIST_URL,
    status: 200,
  });
}

/** The adapter with its own session dependency. */
export function createNmSos(deps: NmSosDeps): FilingAdapter {
  return {
    id: NM_SOURCE_ID,
    state: NM_STATE,
    class: 'fragmented',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchWith(ctx, deps),
    parse: parseNmList,
  };
}

/** The New Mexico adapter; its fetch uses the run's fetcher and the fetch layer's browser. */
export const nmSos: FilingAdapter = createNmSos(NM_SOS_LIVE_DEPS);
