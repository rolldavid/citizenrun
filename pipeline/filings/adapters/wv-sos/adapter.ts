// The West Virginia Secretary of State adapter: the candidate listing at candidates.wvsos.gov, a
// page drawn by script whose "Export" control writes the table the page shows as a CSV file. The
// page opens on the current election (its filter bar names the election year and type) with the
// federal, statewide and state races, on two tabs: "Regular Candidates" and "Write-In Candidates".
// The fetch reads the filter bar, presses each tab and its export through the browser session of
// the fetch layer (D-325 class b, D-331), and stores one combined body. The page's own requests go
// to its host and to the listing's content host; no other host is reached.
//
// The export carries each candidate's residence (city, state, county), mailing address, campaign
// phone and email (D-084): the combined body keeps the cells, and `parse` reads each row by the
// indexes of its allow-listed columns only, so none of those columns is ever read into a variable.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { BrowserExportError, openBrowserSession } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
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
import { WV_SOS_PRESENCE_STATUS, wvParty } from './status-map.ts';

export const WV_SOURCE_ID = 'wv-sos';
export const WV_STATE = 'WV';
/** The listing page; it opens on the current election. */
export const WV_LIST_URL = 'https://candidates.wvsos.gov/';
/** The page's host and the host its script reads the listing's content from: the only hosts the session reaches. */
export const WV_HOSTS: readonly string[] = [
  'candidates.wvsos.gov',
  'wv-ems-candidate-cms-prd.tgstg.net',
];
/** The page's export control. */
export const WV_EXPORT_BUTTON_TEXT = 'Export';
/** The page's two tabs, each exported in this order. */
export const WV_LISTS: readonly string[] = ['Regular Candidates', 'Write-In Candidates'];
/** The page's filter bar: one button per filter, each holding its chosen values as chips. */
export const WV_FILTER_GROUP = '[role="group"][aria-label="Basic button group"]';

/** The export's header, in order, as the page wrote it for the 2026 general (read 2026-12-08). */
export const WV_SOS_COLUMNS: readonly string[] = [
  'Name',
  'Legal Name',
  'Party',
  'County',
  'Race',
  'District/Circuit',
  'Division',
  'Magisterial',
  'City',
  'State',
  'Residence County',
  'MailingAddress',
  'Filing Date',
  'CampaignPhoneNumber',
  'Email',
];

/** The export's residence and contact columns: never read (D-084). */
export const WV_SOS_CONTACT_COLUMNS: readonly string[] = [
  'City',
  'State',
  'Residence County',
  'MailingAddress',
  'CampaignPhoneNumber',
  'Email',
];

/** The listing writes a candidate's ballot name first name first. */
export const WV_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** The combined body's own columns, then the export's. */
export const WV_COMBINED_COLUMNS: readonly string[] = [
  'List',
  'ElectionYear',
  'ElectionType',
  'OfficeType',
  ...WV_SOS_COLUMNS,
];

function at(column: string): number {
  return WV_COMBINED_COLUMNS.indexOf(column);
}

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  year: at('ElectionYear'),
  type: at('ElectionType'),
  name: at('Name'),
  party: at('Party'),
  county: at('County'),
  race: at('Race'),
  district: at('District/Circuit'),
  division: at('Division'),
  magisterial: at('Magisterial'),
  filed: at('Filing Date'),
} as const;

const BOM = String.fromCharCode(0xfeff);
const FILED_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The chosen values of each filter of the page's filter bar, by the filter's name. */
export type WvFilters = Readonly<Record<string, readonly string[]>>;

/** The filter bar's buttons: each one's name (its first text) and its chips' labels, in page order. */
export function wvFilters(html: string): WvFilters {
  const $ = load(html);
  const out: Record<string, string[]> = {};
  for (const button of $('button').toArray()) {
    const chips = $(button)
      .find('.MuiChip-label')
      .toArray()
      .map((chip) => $(chip).text().replace(/\s+/gu, ' ').trim())
      .filter((label) => label !== '');
    const name = $(button).find('span').first().text().replace(/\s+/gu, ' ').trim();
    if (name !== '') {
      out[name] = chips;
    }
  }
  return out;
}

/** The one election year and type the filter bar shows, with its office types; null unless exactly one of each. */
export function wvElectionOfFilters(
  filters: WvFilters,
): { year: string; type: string; officeTypes: string } | null {
  const years = filters['Election Year'] ?? [];
  const types = filters['Election Type'] ?? [];
  const [year] = years;
  const [type] = types;
  if (years.length !== 1 || types.length !== 1 || year === undefined || type === undefined) {
    return null;
  }
  return { year, type, officeTypes: (filters['Office Type'] ?? []).join('; ') };
}

/** An export's records, header first; none for an empty export; FilingFormatError for a page or another header. */
function exportRecords(body: Uint8Array): string[][] {
  let text = Buffer.from(body).toString('utf8');
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trim() === '') {
    return [];
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('an export is a page, not a list');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: false, skip_empty_lines: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FilingFormatError('an export is not a readable list');
  }
  const [header, ...rows] = records;
  if (
    header === undefined ||
    header.length !== WV_SOS_COLUMNS.length ||
    header.some((column, index) => column.trim() !== WV_SOS_COLUMNS[index])
  ) {
    throw new FilingFormatError('an export does not have the listing header');
  }
  return rows;
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

/**
 * One CSV from the tabs' exports, in the order given: the combined columns, then each export row
 * after its tab's name and the election and office types the filter bar showed. Same input, same bytes.
 */
export function combineWvLists(
  election: { year: string; type: string; officeTypes: string },
  lists: readonly { readonly list: string; readonly body: Uint8Array }[],
): Uint8Array {
  if (lists.length === 0) {
    throw new FilingFormatError('no list to combine');
  }
  const lines = [WV_COMBINED_COLUMNS.map(quoted).join(',')];
  for (const { list, body } of lists) {
    for (const row of exportRecords(body)) {
      lines.push(
        [list, election.year, election.type, election.officeTypes, ...row].map(quoted).join(','),
      );
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** A `Filing Date` cell (`MM/DD/YYYY`) as an ISO date, or null when it is not a real date. */
export function wvFiledOn(text: string): string | null {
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
 * The election a list is for, from the filter bar's year and type: `PRIMARY` is the one date of the
 * year that holds primaries in the context; `GENERAL` is the year's latest date that holds general
 * elections (offices elected without a party on primary day have general elections in May, so the
 * November general is the latest). Null for another type, a year with no such date, or several
 * primary dates.
 */
export function resolveWvElection(
  year: string,
  type: string,
  parse: ParseContext,
): { date: string; kind: ElectionKind } | null {
  if (!/^\d{4}$/u.test(year)) {
    return null;
  }
  const word = type.trim().toUpperCase();
  const kind: ElectionKind | null =
    word === 'PRIMARY' ? 'primary' : word === 'GENERAL' ? 'general' : null;
  if (kind === null) {
    return null;
  }
  const dates = [
    ...new Set(
      parse.elections
        .filter((election) => election.kind === kind && election.date.startsWith(`${year}-`))
        .map((election) => election.date),
    ),
  ].sort(byteOrder);
  if (kind === 'primary') {
    const [only] = dates;
    return dates.length === 1 && only !== undefined ? { date: only, kind } : null;
  }
  const latest = dates.at(-1);
  return latest === undefined ? null : { date: latest, kind };
}

/** The district cells as one text (`District 7, Division 2`); null when every one is empty. */
export function wvDistrictText(
  district: string,
  division: string,
  magisterial: string,
): string | null {
  const parts = [
    district === '' ? null : `District ${district}`,
    division === '' ? null : `Division ${division}`,
    magisterial === '' ? null : `Magisterial District ${magisterial}`,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(', ');
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** One record to its allow-listed fields, or null when it is short, a required field is empty or its election cannot be placed. */
function readRecord(record: readonly string[], parse: ParseContext): Read | null {
  if (record.length !== WV_COMBINED_COLUMNS.length) {
    return null;
  }
  const race = cell(record, COLUMN.race);
  const name = cell(record, COLUMN.name);
  if (race === '' || name === '') {
    return null;
  }
  const election = resolveWvElection(cell(record, COLUMN.year), cell(record, COLUMN.type), parse);
  if (election === null) {
    return null;
  }
  const county = cell(record, COLUMN.county);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, WV_SOS_NAME_FORMAT),
    office_text: race,
    district_text: wvDistrictText(
      cell(record, COLUMN.district),
      cell(record, COLUMN.division),
      cell(record, COLUMN.magisterial),
    ),
    jurisdiction_text: county === '' ? null : county,
    party: wvParty(cell(record, COLUMN.party)),
    filed_on: wvFiledOn(cell(record, COLUMN.filed)),
    status: WV_SOS_PRESENCE_STATUS,
    election_date: election.date,
    source_url: WV_LIST_URL,
  };
  return { row: draft, electionKind: election.kind, officeHint: resolveOffice(draft, parse) };
}

/** Pure: the combined body of the tabs' exports to allow-listed rows. */
export function parseWvLists(raw: Uint8Array, parse: ParseContext): ParseResult {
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
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== WV_COMBINED_COLUMNS.length ||
    header.some((column, index) => column.trim() !== WV_COMBINED_COLUMNS[index])
  ) {
    throw new FilingFormatError('the header is not the combined list header');
  }
  let errors = 0;
  const partyLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  for (const record of data) {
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
      state: WV_STATE,
      source: WV_SOURCE_ID,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    // The same candidate twice for one race and date is one filing; a copy that disagrees is counted.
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
  return { rows, errors, partyLabels: [...partyLabels].sort(byteOrder), statusLabels: [] };
}

/** A browser session for one fetch: the steps the fetch needs, and its close. */
export type WvSosSession = Pick<
  FormBrowserSession,
  'readTablePages' | 'exportAfterChoices' | 'close'
>;

/**
 * What the adapter's fetch needs from outside: a browser session. Its route decision reads each
 * host's robots.txt for the record and refuses nothing for it (D-982); a challenge stops the host.
 */
export type WvSosDeps = {
  readonly openSession: (ctx: AdapterContext) => Promise<WvSosSession>;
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

/** The run's fetcher and a Playwright session of the fetch layer, only the listing's hosts reached. */
export const WV_SOS_LIVE_DEPS: WvSosDeps = {
  async openSession(ctx) {
    const fetcher = pipelineFetcher(ctx.run.fetcher);
    if (fetcher === null) {
      throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
    }
    return openBrowserSession(fetcher, ctx.run.log, { hosts: WV_HOSTS });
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

/** The filter bar and each tab's export, read in one session; the session is closed at the end. */
async function readLists(session: WvSosSession): Promise<{
  election: { year: string; type: string; officeTypes: string };
  lists: { list: string; body: Uint8Array }[];
}> {
  const [first] = WV_LISTS;
  const pages = await session.readTablePages({
    pageUrl: WV_LIST_URL,
    state: WV_STATE,
    choices: [],
    table: WV_FILTER_GROUP,
    pageSize: null,
    nextText: null,
    maxPages: 1,
    presses: first === undefined ? [] : [first],
  });
  const election = wvElectionOfFilters(wvFilters(pages[0]?.html ?? ''));
  if (election === null) {
    throw new FilingFetchError('fetch_failed', 'the listing shows no single election');
  }
  const lists: { list: string; body: Uint8Array }[] = [];
  for (const list of WV_LISTS) {
    // Pressing the tab waits for the page's own requests, so the table is drawn before the export.
    const exported = await session.exportAfterChoices({
      pageUrl: WV_LIST_URL,
      state: WV_STATE,
      choices: [],
      presses: [list],
      buttonText: WV_EXPORT_BUTTON_TEXT,
    });
    lists.push({ list, body: exported.bytes });
  }
  return { election, lists };
}

/** The adapter's fetch: the lists read in one session, combined, then putRawSnapshot. Never null (the source answers no conditional request). */
async function fetchWith(ctx: AdapterContext, deps: WvSosDeps): Promise<RawSnapshot> {
  let session: WvSosSession;
  try {
    session = await deps.openSession(ctx);
  } catch (error) {
    throw asFetchError(error);
  }
  let read: Awaited<ReturnType<typeof readLists>>;
  try {
    read = await readLists(session);
  } catch (error) {
    throw asFetchError(error);
  } finally {
    await session.close();
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: WV_STATE,
    source: WV_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: combineWvLists(read.election, read.lists),
    url: WV_LIST_URL,
    status: 200,
  });
}

/** The adapter with its own session dependency. */
export function createWvSos(deps: WvSosDeps): FilingAdapter {
  return {
    id: WV_SOURCE_ID,
    state: WV_STATE,
    class: 'form_driven',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchWith(ctx, deps),
    parse: parseWvLists,
  };
}

/** The West Virginia adapter; its fetch uses the run's fetcher and the fetch layer's browser. */
export const wvSos: FilingAdapter = createWvSos(WV_SOS_LIVE_DEPS);
