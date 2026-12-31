// The Kansas Secretary of State adapter: the "Candidate Lists" page at sos.ks.gov, an ASP.NET page
// whose table of an election's candidates "for national and state offices" appears once a visitor
// chooses the election in "Choose an election:" and presses "Submit". The page has no export
// control. The fetch makes those steps in the browser session of the fetch layer (D-325 class b,
// D-331): it reads the select's options, keeps each "<year> General" and "<year> Primary" whose year
// is this year or the next, and for each chooses it, presses "Submit" and keeps the election label
// and the table as one part. The parts are combined into one stored body. Only the office's host is
// reached.
//
// The list holds the filings the Secretary of State takes (K.S.A. 25-208: national and state
// offices, the legislature, the State Board of Education and the judges, the district magistrate
// judges among them). County and township candidates file with the county election officer and are
// the crawler's (D-325, class c), so the list covers no local office.
//
// The table carries each candidate's home and mailing address, phones, email, web address and the
// city printed on the ballot (D-084): the part holds them in memory only, `combineParts` copies the
// allow-listed cells alone into the stored body, and `parse` reads that body by the indexes of its
// columns.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { novemberElectionDay } from '@citizenrun/rules';
import { ksPrimary } from '@citizenrun/rules/states/ks/statewide';
import { BrowserExportError, openBrowserSession } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { assertHostAvailable, recordHostAccessStop } from '../../host-guard.ts';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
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
import { KS_SOS_PRESENCE_STATUS, ksParty } from './status-map.ts';

export const KS_SOURCE_ID = 'ks-sos';
export const KS_STATE = 'KS';
/** The office's host: the only host the session reaches. */
export const KS_HOST = 'sos.ks.gov';
/** The list page; the election is chosen in its select and posted back. */
export const KS_LIST_PAGE = 'https://sos.ks.gov/elections/elections_upcoming_candidate.aspx';
/** The page's election select ("Choose an election:"). */
export const KS_ELECTION_SELECT = '#ddlElections';
/** The control that shows the chosen election's table. */
export const KS_SUBMIT_CONTROL = 'Submit';
/** What the session reads after the post: the results panel, which holds the label and the table. */
export const KS_RESULTS_SELECTOR = '#pnlElectionCandidateResults';
/** The label naming the election the table is for ("2026 General"). */
export const KS_ELECTION_LABEL_SELECTOR = '#lblElection';
/** The table of candidates. */
export const KS_GRID_SELECTOR = '#gvCandidateList';

/** The table's header, in order, as the page wrote it for the 2026 lists (read 2026-12-15). */
export const KS_GRID_COLUMNS: readonly string[] = [
  'Candidate',
  'Office',
  'District',
  'Position',
  'Division',
  'Party',
  'Title',
  'First Name',
  'Middle',
  'Last Name',
  'Suffix',
  'Home Address',
  'Home City',
  'Home Zip',
  'Mailing Address',
  'Mailing City',
  'Mailing Zip',
  'Home Phone',
  'Work Phone',
  'Cell Phone',
  'Email',
  'Web Address',
  'Date Filed',
  'Ballot City',
  'Running Mate Ballot City',
];

/** The table's address, contact, website and ballot-city columns: never copied into the stored body (D-084). */
export const KS_GRID_CONTACT_COLUMNS: readonly string[] = [
  'Home Address',
  'Home City',
  'Home Zip',
  'Mailing Address',
  'Mailing City',
  'Mailing Zip',
  'Home Phone',
  'Work Phone',
  'Cell Phone',
  'Email',
  'Web Address',
  'Ballot City',
  'Running Mate Ballot City',
];

/** The table columns the stored body copies, in this order. */
const COPIED: readonly string[] = [
  'Office',
  'District',
  'Position',
  'Division',
  'Party',
  'First Name',
  'Middle',
  'Last Name',
  'Suffix',
  'Date Filed',
];

/** The stored body's columns: the part, the election its label names, then the allow-listed cells. */
export const KS_COMBINED_COLUMNS: readonly string[] = ['PartUrl', 'Election', ...COPIED];

function at(column: string): number {
  return KS_COMBINED_COLUMNS.indexOf(column);
}

/** The indexes of the columns `parse` reads. */
const COLUMN = {
  election: at('Election'),
  office: at('Office'),
  district: at('District'),
  position: at('Position'),
  division: at('Division'),
  party: at('Party'),
  first: at('First Name'),
  middle: at('Middle'),
  last: at('Last Name'),
  suffix: at('Suffix'),
  filed: at('Date Filed'),
} as const;

/**
 * The row's name is built from the table's First Name, Middle, Last Name and Suffix columns as
 * `<last>, <first> <middle> <suffix>` (`joinNameColumns`), so it is read last name first. The
 * Candidate column, which writes the governor's ticket as two names, is not copied.
 */
export const KS_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'last_first';

/** The elections the list's select offers that the adapter reads. */
const ELECTION = /^(\d{4}) (General|Primary)$/u;
/** The judicial offices, whose candidates in a retention district carry no party. */
const JUDICIAL = /\bjudge\b|\bjustice\b/iu;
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

/** The election a select option or the page label names (`2026 General`); null for another election (a special, a presidential preference primary). */
export function ksElectionOfLabel(text: string): string | null {
  const match = ELECTION.exec(clean(text));
  return match === null ? null : `${match[1] ?? ''} ${match[2] ?? ''}`;
}

/**
 * The date and kind of the election a label names: a general election is the Tuesday after the
 * first Monday in November of its year (K.S.A. 25-101(a)); a primary the first Tuesday of August
 * (K.S.A. 25-203). Null for another label.
 */
export function resolveKsElection(election: string): { date: string; kind: ElectionKind } | null {
  const match = ELECTION.exec(clean(election));
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  return match[2] === 'General'
    ? { date: novemberElectionDay(year), kind: 'general' }
    : { date: ksPrimary(year).value, kind: 'primary' };
}

/**
 * One part from the results panel after the post: the election label and the table, nothing else
 * of the page. FilingFormatError when either is missing.
 */
export function ksPartOfResults(panelHtml: string): Uint8Array {
  const $ = load(panelHtml);
  const label = $(KS_ELECTION_LABEL_SELECTOR).first();
  const grid = $(KS_GRID_SELECTOR).first();
  if (label.length === 0 || grid.length === 0) {
    throw new FilingFormatError('the page holds no election label or table');
  }
  return new Uint8Array(Buffer.from(`<div>${$.html(label)}${$.html(grid)}</div>`, 'utf8'));
}

/**
 * The election and allow-listed rows of one part; FilingFormatError for a page that is not the
 * list: no label naming a read election, no table, or a table with another header.
 */
function partRows(part: RawPart): { election: string; rows: string[][] } {
  let text = Buffer.from(part.body).toString('utf8');
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  const $ = load(text);
  const election = ksElectionOfLabel($(KS_ELECTION_LABEL_SELECTOR).first().text());
  if (election === null) {
    throw new FilingFormatError('a part names no election');
  }
  const grid = $(KS_GRID_SELECTOR).first();
  if (grid.length === 0) {
    throw new FilingFormatError('a part holds no table');
  }
  const header = grid
    .find('tr')
    .first()
    .children('th')
    .toArray()
    .map((th) => clean($(th).text()));
  if (
    header.length !== KS_GRID_COLUMNS.length ||
    header.some((column, index) => column !== KS_GRID_COLUMNS[index])
  ) {
    throw new FilingFormatError('a part does not have the table header');
  }
  const indexes = COPIED.map((column) => KS_GRID_COLUMNS.indexOf(column));
  const rows: string[][] = [];
  for (const tr of grid.find('tr').toArray()) {
    const cells = $(tr).children('td').toArray();
    if (cells.length === 0) {
      // The header row.
      continue;
    }
    if (cells.length !== KS_GRID_COLUMNS.length) {
      // Written with no cells, so `parse` counts it as an unreadable row.
      rows.push(COPIED.map(() => ''));
      continue;
    }
    rows.push(indexes.map((index) => clean($(cells[index]).text())));
  }
  return { election, rows };
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

/**
 * One CSV from the parts, sorted by URL then label: KS_COMBINED_COLUMNS, each table row after its
 * part's URL and election; every field quoted, `\r\n` line ends. Same parts, same bytes. No parts
 * (no election of this year or the next on the list) is the header alone; a part that is not the
 * list is FilingFormatError.
 */
export function combineKsParts(parts: readonly RawPart[]): Uint8Array {
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [KS_COMBINED_COLUMNS.map(quoted).join(',')];
  for (const part of sorted) {
    const { election, rows } = partRows(part);
    for (const row of rows) {
      lines.push([part.url, election, ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** A table number cell (`0` means none); null for 0, undefined when the cell is not a number. */
function numberCell(text: string): number | null | undefined {
  if (!/^\d{1,3}$/u.test(text)) {
    return undefined;
  }
  const n = Number(text);
  return n === 0 ? null : n;
}

/** The office text: the Office cell, then `District N`, `Position N` and `Division N` where the list wrote a number other than 0. */
export function ksOfficeText(
  office: string,
  district: number | null,
  position: number | null,
  division: number | null,
): string {
  return [
    office,
    district === null ? '' : `District ${String(district)}`,
    position === null ? '' : `Position ${String(position)}`,
    division === null ? '' : `Division ${String(division)}`,
  ]
    .filter((part) => part !== '')
    .join(', ');
}

/** The Date Filed cell (`8/3/2026` or `06/01/2026`) as an ISO date; null when it is not one. */
export function ksFiledOn(text: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(text);
  if (match === null) {
    return null;
  }
  const [month, day, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** The Last Name cell without the comma the list writes before a suffix (`Smith,` then `Jr.`). */
function lastName(text: string): string {
  return text.replace(/,\s*$/u, '').trim();
}

/** The election kind of a row: a judicial candidate with no party on a general list stands for retention. */
function kindOf(election: ElectionKind, office: string, party: string): ElectionKind {
  return election === 'general' && party === '' && JUDICIAL.test(office) ? 'retention' : election;
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** One record to its allow-listed fields, or null when it is short, a required field is empty or not a number, or its election or filing date cannot be read. */
function readRecord(record: readonly string[], parse: ParseContext): Read | null {
  if (record.length !== KS_COMBINED_COLUMNS.length) {
    return null;
  }
  const office = cell(record, COLUMN.office);
  const name = joinNameColumns({
    first: cell(record, COLUMN.first),
    middle: cell(record, COLUMN.middle),
    last: lastName(cell(record, COLUMN.last)),
    suffix: cell(record, COLUMN.suffix),
  });
  if (office === '' || name === null || lastName(cell(record, COLUMN.last)) === '') {
    return null;
  }
  const election = resolveKsElection(cell(record, COLUMN.election));
  const district = numberCell(cell(record, COLUMN.district));
  const position = numberCell(cell(record, COLUMN.position));
  const division = numberCell(cell(record, COLUMN.division));
  const filedText = cell(record, COLUMN.filed);
  const filedOn = filedText === '' ? null : ksFiledOn(filedText);
  if (
    election === null ||
    district === undefined ||
    position === undefined ||
    division === undefined ||
    (filedText !== '' && filedOn === null)
  ) {
    return null;
  }
  const party = cell(record, COLUMN.party);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, KS_SOS_NAME_FORMAT),
    office_text: ksOfficeText(office, district, position, division),
    district_text: district === null ? null : `District ${String(district)}`,
    jurisdiction_text: null,
    party: ksParty(party),
    filed_on: filedOn,
    status: KS_SOS_PRESENCE_STATUS,
    election_date: election.date,
    source_url: KS_LIST_PAGE,
  };
  return {
    row: draft,
    electionKind: kindOf(election.kind, office, party),
    officeHint: resolveOffice(draft, parse),
  };
}

/** Pure: the combined body to allow-listed rows. */
export function parseKsList(raw: Uint8Array, parse: ParseContext): ParseResult {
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
    header.length !== KS_COMBINED_COLUMNS.length ||
    header.some((column, index) => column.trim() !== KS_COMBINED_COLUMNS[index])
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
      state: KS_STATE,
      source: KS_SOURCE_ID,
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
    ...(data.length === 0 ? { listedEmpty: true } : {}),
  };
}

/** A browser session for one fetch: the steps the fetch needs, and its close. */
export type KsSosSession = Pick<
  FormBrowserSession,
  'readSelectOptions' | 'readTablePages' | 'close'
>;

/** What the adapter's fetch needs from outside: a browser session. */
export type KsSosDeps = {
  readonly openSession: (ctx: AdapterContext) => Promise<KsSosSession>;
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

/** The run's fetcher and a Playwright session of the fetch layer, only the office's host reached. */
export const KS_SOS_LIVE_DEPS: KsSosDeps = {
  async openSession(ctx) {
    const fetcher = pipelineFetcher(ctx.run.fetcher);
    if (fetcher === null) {
      throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
    }
    const probe = await fetcher.fetch({
      url: KS_LIST_PAGE,
      class: 'adapter',
      state: KS_STATE,
      purpose: `snapshot:${KS_SOURCE_ID}`,
    });
    if (probe.kind === 'disallowed') {
      throw new FilingFetchError('disallowed', probe.reason);
    }
    if (probe.kind === 'challenge') {
      throw recordHostAccessStop(ctx.run, KS_LIST_PAGE, 'challenge');
    }
    if (probe.kind === 'error' && probe.status === 403) {
      throw recordHostAccessStop(ctx.run, KS_LIST_PAGE, 'challenge');
    }
    return openBrowserSession(fetcher, ctx.run.log, { hosts: [KS_HOST] });
  },
};

/** The fetch layer's refusal as the adapter's: a refusal `disallowed`, a challenge `challenge`, anything else `fetch_failed`. */
function asFetchError(run: AdapterContext['run'], error: unknown): FilingFetchError {
  if (error instanceof FilingFetchError) {
    if (error.reason === 'disallowed' || error.reason === 'challenge') {
      return recordHostAccessStop(run, KS_LIST_PAGE, error.reason);
    }
    return error;
  }
  if (error instanceof BrowserExportError) {
    switch (error.result) {
      case 'disallowed':
        return recordHostAccessStop(run, KS_LIST_PAGE, 'disallowed');
      case 'challenge':
        return recordHostAccessStop(run, KS_LIST_PAGE, 'challenge');
      case 'error':
        return new FilingFetchError('fetch_failed');
    }
  }
  return new FilingFetchError('fetch_failed');
}

/**
 * Every kept election's list as a part: reads the select's options, keeps each general and primary
 * of this year or the next, and in the select's order chooses it and presses "Submit" as a visitor
 * does, keeping the label and the table, labelled with the election the label names. Never types
 * into a field or posts a form by hand (D-331).
 */
export async function readKsParts(
  ctx: AdapterContext,
  session: Pick<FormBrowserSession, 'readSelectOptions' | 'readTablePages'>,
): Promise<readonly RawPart[]> {
  const fetchedAt = ctx.run.now.toISOString();
  const year = Number(ctx.run.today.slice(0, 4));
  const options = await session.readSelectOptions({
    pageUrl: KS_LIST_PAGE,
    state: KS_STATE,
    select: KS_ELECTION_SELECT,
  });
  const kept = options.filter((option) => {
    const election = ksElectionOfLabel(option.label);
    const optionYear = election === null ? NaN : Number(election.slice(0, 4));
    return option.value !== '' && (optionYear === year || optionYear === year + 1);
  });
  const parts: RawPart[] = [];
  for (const option of kept) {
    const pages = await session.readTablePages({
      pageUrl: KS_LIST_PAGE,
      state: KS_STATE,
      choices: [{ select: KS_ELECTION_SELECT, value: option.value }],
      presses: [KS_SUBMIT_CONTROL],
      table: KS_RESULTS_SELECTOR,
      pageSize: null,
      nextText: null,
      maxPages: 1,
    });
    let body: Uint8Array;
    try {
      body = ksPartOfResults(pages[0]?.html ?? '');
    } catch {
      throw new FilingFetchError('fetch_failed', 'the page is not the list');
    }
    const election = ksElectionOfLabel(
      load(Buffer.from(body).toString('utf8'))(KS_ELECTION_LABEL_SELECTOR).text(),
    );
    if (election !== ksElectionOfLabel(option.label)) {
      throw new FilingFetchError('fetch_failed', 'the page names another election');
    }
    parts.push({ url: KS_LIST_PAGE, label: election, fetchedAt, body });
  }
  return parts;
}

/** The adapter's fetch: the parts read in one session, combined, then putRawSnapshot. Never null (the page answers no conditional request). */
async function fetchWith(ctx: AdapterContext, deps: KsSosDeps): Promise<RawSnapshot> {
  assertHostAvailable(ctx.run, KS_LIST_PAGE);
  let session: KsSosSession;
  try {
    session = await deps.openSession(ctx);
  } catch (error) {
    throw asFetchError(ctx.run, error);
  }
  let parts: readonly RawPart[];
  try {
    parts = await readKsParts(ctx, session);
  } catch (error) {
    throw asFetchError(ctx.run, error);
  } finally {
    await session.close();
  }
  let body: Uint8Array;
  try {
    body = combineKsParts(parts);
  } catch {
    // A part that is not the list (an error page) is the source's failure, not a parse.
    throw new FilingFetchError('fetch_failed', 'a part is not the list');
  }
  if (parts.length > 0) {
    await mergeParts(
      ctx.run.bucket,
      KS_SOURCE_ID,
      parts.map((part) => ({ url: part.url, label: part.label, seenAt: part.fetchedAt })),
      { sharedUrl: true },
    );
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: KS_STATE,
    source: KS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: KS_LIST_PAGE,
    status: 200,
    // A body of no part (the header alone) records no part URL.
    ...(parts.length > 0 ? { parts: [...new Set(parts.map((part) => part.url))] } : {}),
  });
}

/** The adapter with its own session dependency. */
export function createKsSos(deps: KsSosDeps): FilingAdapter & MultiPartSource {
  return {
    id: KS_SOURCE_ID,
    state: KS_STATE,
    class: 'fragmented',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchWith(ctx, deps),
    parse: parseKsList,
    combineParts: combineKsParts,
  };
}

/** The Kansas adapter; its fetch uses the run's fetcher and the fetch layer's browser. */
export const ksSos: FilingAdapter & MultiPartSource = createKsSos(KS_SOS_LIVE_DEPS);
