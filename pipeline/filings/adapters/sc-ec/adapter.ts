// The South Carolina State Election Commission adapter: Candidate Tracking, a search by election
// that lists every candidate who filed. A visitor chooses an election type, year and name; the
// page's own script reads the years and the elections from two public JSON endpoints, and its
// Search control posts the search form, which answers the results table. The fetch does what the
// page does for the statewide primaries and general elections of the newest year the page offers,
// every option of the form left at its default, through the run's fetcher, and stores one CSV body:
// each election's id, date and name from the elections list, then the columns of its table. Only
// the Commission's host is reached, and nothing is read into the raw cache (7.1 rule 8).
//
// The list holds the candidates who file with the Commission (federal, statewide, circuit
// solicitor and multi-county seats) and those who file with a county board for the same elections
// (legislative, county and less than countywide seats), each with its location of filing.
// Municipal, school and special-district candidates of local elections are a separate search that
// the page says may be incomplete, so the adapter covers no local office as a whole (D-325).
//
// The table carries no address, phone or email column (the page's Export control, which adds the
// contact details of the filing forms, is never used); `parse` reads only the allow-listed cells.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import type { SpecialElectionEntry } from '../../../lib/data-files.ts';
import {
  SC_EC_HOST,
  SC_EC_SEARCH_URL,
  SC_EC_SOURCE_ID,
  SC_EC_YEARS_URL,
  newestYear,
  scElectionsUrl,
  scSearchBody,
} from '../../../collect/recipes/sc/sc-ec.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import type { FetchRequest } from '../../../lib/fetch/types.ts';
import { hasVoterFileColumn } from '../../../lib/fetch/untrusted.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { UnmappedStatusError } from '../../status-map.ts';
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
import { scParty, scStatus } from './status-map.ts';

export { SC_EC_SOURCE_ID };
export const SC_STATE = 'SC';
/** The page a visitor opens to choose an election: every row's source address. */
export const SC_EC_LIST_URL = `https://${SC_EC_HOST}/Candidate/SelectElection`;
/** The Commission's host: the only host the fetch reaches. */
export const SC_EC_HOSTS: readonly string[] = [SC_EC_HOST];

/** The results table's header, in order, as the search answered on 2026-12-09. */
export const SC_EC_TABLE_COLUMNS: readonly string[] = [
  'Office',
  'Associated Counties',
  'Name on Ballot',
  'Running Mate',
  'Party',
  'Location of Filing',
  'Candidate Status',
];

/** The stored body's own columns (from the elections list), then the table's. */
export const SC_EC_COMBINED_COLUMNS: readonly string[] = [
  'Election ID',
  'Election Date',
  'Election Name',
  ...SC_EC_TABLE_COLUMNS,
];

function at(column: string): number {
  return SC_EC_COMBINED_COLUMNS.indexOf(column);
}

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  electionDate: at('Election Date'),
  electionName: at('Election Name'),
  office: at('Office'),
  counties: at('Associated Counties'),
  name: at('Name on Ballot'),
  runningMate: at('Running Mate'),
  party: at('Party'),
  status: at('Candidate Status'),
} as const;

const TABLE = '#gridCandidateSearch';
const JSON_MAX_BYTES = 1_000_000;
const TABLE_MAX_BYTES = 20_000_000;
const BOM = String.fromCharCode(0xfeff);
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})(?:T|$)/u;
/** The office whose ticket names a running mate: the Lieutenant Governor runs with the Governor. */
const JOINT_TICKET = /^governor(?: and lieutenant governor)?$/iu;
/** A ticket with no running mate named yet. */
const NO_MATE = /^not designated$/iu;
/** The running mate's own status the cell adds after the name (`(Active)`). */
const MATE_STATUS = /\s*\([^()]*\)$/u;
const LIEUTENANT_GOVERNOR = 'Lieutenant Governor';

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function cell(record: readonly string[], index: number): string {
  return clean(record[index] ?? '');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** One election of the elections list. */
export type ScElection = {
  readonly id: string;
  readonly date: string;
  readonly name: string;
};

const ElectionsSchema = z.array(
  z.object({
    electionId: z.union([z.string().regex(/^[1-9]\d{0,9}$/u), z.int().min(1).max(9_999_999_999)]),
    electionName: z.string().min(1).max(300),
    electionDate: z.string().regex(ISO_DATE),
  }),
);

/** The elections of the list, in ascending id order; null when the answer is not the list. */
export function scElections(json: unknown): readonly ScElection[] | null {
  const parsed = ElectionsSchema.safeParse(json);
  if (!parsed.success) {
    return null;
  }
  const byId = new Map<string, ScElection>();
  for (const row of parsed.data) {
    const id = String(row.electionId);
    byId.set(id, {
      id,
      date: ISO_DATE.exec(row.electionDate)?.[1] ?? '',
      name: clean(row.electionName),
    });
  }
  return [...byId.values()].sort((a, b) => Number(a.id) - Number(b.id));
}

/** The results table's records, header first checked against SC_EC_TABLE_COLUMNS; FilingFormatError for anything else. */
export function scSearchRecords(html: string): string[][] {
  const $ = load(html);
  const table = $(TABLE).first();
  if (table.length === 0) {
    throw new FilingFormatError('the answer holds no results table');
  }
  const header = table
    .find('thead th')
    .toArray()
    .map((c) => clean($(c).text()));
  if (
    hasVoterFileColumn(header) ||
    header.length !== SC_EC_TABLE_COLUMNS.length ||
    header.some((column, index) => column !== SC_EC_TABLE_COLUMNS[index])
  ) {
    throw new FilingFormatError('the answer does not have the results header');
  }
  const records: string[][] = [];
  for (const row of table.find('tbody tr').toArray()) {
    const cells = $(row).find('td').toArray();
    // The grid's empty message is one cell across every column.
    if (cells.length === 1) {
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

/** One CSV of the elections' tables: the combined columns, then each row after its election. Same input, same bytes. */
export function combineScList(
  answers: readonly { readonly election: ScElection; readonly html: string }[],
): Uint8Array {
  const lines = [SC_EC_COMBINED_COLUMNS.map(quoted).join(',')];
  for (const { election, html } of answers) {
    for (const row of scSearchRecords(html)) {
      lines.push([election.id, election.date, election.name, ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/**
 * The kind of an election by its name: a runoff (`Statewide Primary Runoff`), a primary
 * (`Statewide Primary`, `US Senate Special Republican Primary`, a presidential preference primary
 * such as `Republican PPP`), a general (`Statewide General
 * Election`), or another special election. Null for a name none of these fits.
 */
export function scElectionKind(name: string): ElectionKind | null {
  const text = name.toLowerCase();
  if (/\brunoff\b/u.test(text)) {
    return /\bgeneral\b/u.test(text) ? 'general_runoff' : 'primary_runoff';
  }
  if (/\b(?:primary|ppp)\b/u.test(text)) {
    return 'primary';
  }
  if (/\bgeneral\b/u.test(text)) {
    return 'general';
  }
  if (/\bspecial\b/u.test(text)) {
    return 'special';
  }
  return null;
}

/**
 * The county of an Associated Counties cell that names exactly one (`GREENVILLE` is `Greenville
 * County`); null for an empty cell or one that names several (a multi-county district).
 */
export function scCountyOf(counties: string): string | null {
  if (counties === '' || counties.includes(',')) {
    return null;
  }
  const words = counties.toLowerCase().split(' ');
  return `${words.map((w) => (w === '' ? w : `${w[0]?.toUpperCase() ?? ''}${w.slice(1)}`)).join(' ')} County`;
}

/** The office text: the Office, then its county when the row names exactly one. */
export function scOfficeText(office: string, county: string | null): string {
  return county === null ? office : `${office}, ${county}`;
}

/** The district a list's office names (`State House of Representatives District 12` is `District 12`); null when it names none. */
export function scDistrictText(office: string): string | null {
  const match = /\b(district|seat|circuit) (\d{1,3})\b/iu.exec(office);
  return match === null ? null : `${match[1] ?? ''} ${match[2] ?? ''}`;
}

/**
 * The running mate a Running Mate cell names (`Jane Doe (Active)` is `Jane Doe`): the status in
 * brackets is dropped, because the mate shares the ticket's ballot place and its status; null for
 * an empty cell or a ticket whose mate is `Not Designated`.
 */
export function scRunningMate(text: string): string | null {
  const name = text.replace(MATE_STATUS, '').trim();
  return name === '' || NO_MATE.test(name) ? null : name;
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** One record to its allow-listed rows (the candidate, and the running mate for the Lieutenant Governor), or null when it is short, a required field is empty, its status is unmapped or its election cannot be placed. */
function readRecord(record: readonly string[], parse: ParseContext): Read[] | null {
  if (record.length !== SC_EC_COMBINED_COLUMNS.length) {
    return null;
  }
  const office = cell(record, COLUMN.office);
  const name = cell(record, COLUMN.name);
  const date = cell(record, COLUMN.electionDate);
  const kind = scElectionKind(cell(record, COLUMN.electionName));
  if (office === '' || name === '' || !ISO_DATE.test(date) || kind === null) {
    return null;
  }
  let status: CandidacyStatusFromFiling;
  try {
    status = scStatus(cell(record, COLUMN.status), kind);
  } catch (error) {
    if (error instanceof UnmappedStatusError) {
      return null;
    }
    throw error;
  }
  const county = scCountyOf(cell(record, COLUMN.counties));
  const party = scParty(cell(record, COLUMN.party));
  const rowOf = (officeText: string, person: string, district: string | null): Read => {
    const draft: AllowedFilingRow = {
      name: person,
      ...nameParts(person, 'first_last'),
      office_text: officeText,
      district_text: district,
      jurisdiction_text: county,
      party,
      filed_on: null,
      status,
      election_date: date,
      source_url: SC_EC_LIST_URL,
    };
    return { row: draft, electionKind: kind, officeHint: resolveOffice(draft, parse) };
  };
  const reads = [rowOf(scOfficeText(office, county), name, scDistrictText(office))];
  const mate = scRunningMate(cell(record, COLUMN.runningMate));
  if (mate !== null && JOINT_TICKET.test(office)) {
    reads.push(rowOf(LIEUTENANT_GOVERNOR, mate, null));
  }
  return reads;
}

/** Pure: the stored body (each election and its table's columns) to allow-listed rows. */
export function parseScList(raw: Uint8Array, parse: ParseContext): ParseResult {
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
    header.length !== SC_EC_COMBINED_COLUMNS.length ||
    header.some((column, index) => column.trim() !== SC_EC_COMBINED_COLUMNS[index])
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
    const reads = readRecord(record, parse);
    if (reads === null) {
      errors += 1;
      continue;
    }
    for (const read of reads) {
      const key = filingKey({
        state: SC_STATE,
        source: SC_EC_SOURCE_ID,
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
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}

/** A fetch answer other than a body, as the adapter's refusal. */
function refusal(kind: 'challenge' | 'disallowed' | 'not_modified' | 'error'): FilingFetchError {
  switch (kind) {
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'not_modified':
    case 'error':
      return new FilingFetchError('fetch_failed');
  }
}

async function read(ctx: AdapterContext, req: FetchRequest, maxBytes: number): Promise<string> {
  const answer = await readInMemory(ctx.run.fetcher, req, maxBytes);
  if (answer.kind !== 'read') {
    throw refusal(answer.kind);
  }
  return Buffer.from(answer.bytes).toString('utf8');
}

async function readJson(ctx: AdapterContext, url: string): Promise<unknown> {
  const text = await read(
    ctx,
    { url, class: 'adapter', method: 'GET', state: SC_STATE },
    JSON_MAX_BYTES,
  );
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new FilingFetchError('fetch_failed', 'an answer is not JSON');
  }
}

/** The newest year's elections, as the page lists them. */
async function readElections(
  ctx: AdapterContext,
): Promise<{ url: string; elections: readonly ScElection[] }> {
  const year = newestYear(await readJson(ctx, SC_EC_YEARS_URL));
  if (year === null) {
    throw new FilingFetchError('fetch_failed', 'the page offers no year');
  }
  const url = scElectionsUrl(year);
  const elections = scElections(await readJson(ctx, url));
  if (elections === null || elections.length === 0) {
    throw new FilingFetchError('fetch_failed', 'the page lists no election');
  }
  return { url, elections };
}

/**
 * The adapter's fetch: the newest year's elections, one search per election, then putRawSnapshot of
 * the combined body. Every election must answer its table: a list missing one election would read
 * as that election's candidates withdrawn. Never null (the source answers no conditional request).
 */
async function fetchScList(ctx: AdapterContext): Promise<RawSnapshot> {
  const { url, elections } = await readElections(ctx);
  const answers: { election: ScElection; html: string }[] = [];
  for (const election of elections) {
    const html = await read(
      ctx,
      {
        url: SC_EC_SEARCH_URL,
        class: 'adapter',
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: scSearchBody(election.id),
        state: SC_STATE,
        purpose: `snapshot:${SC_EC_SOURCE_ID}`,
      },
      TABLE_MAX_BYTES,
    );
    answers.push({ election, html });
  }
  let body: Uint8Array;
  try {
    body = combineScList(answers);
  } catch {
    // An answer that is not the table (an error page) is the source's failure, not a parse.
    throw new FilingFetchError('fetch_failed', 'an answer is not the results table');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: SC_STATE,
    source: SC_EC_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: SC_EC_SEARCH_URL,
    status: 200,
    parts: [SC_EC_YEARS_URL, url, SC_EC_SEARCH_URL],
  });
}

/** The South Carolina adapter; its fetch uses the run's fetcher. */
export const scEc: FilingAdapter = {
  id: SC_EC_SOURCE_ID,
  state: SC_STATE,
  class: 'fragmented',
  conditional: false,
  coversLocalOffices: false,
  fetch: fetchScList,
  parse: parseScList,
};

const SC_VREMS_ID_PATTERN = /\b22\d{3}\b|\b\d{5,6}\b/gu;
const SC_NON_CANDIDATE_BALLOT_QUESTION = /\b(?:referendum|zoning|special\s+tax\s+district)\b/iu;

export type ScSpecialReconciliationDiff = {
  readonly missingElectionIds: readonly ScElection[];
  readonly missingPrimaryDates: readonly {
    readonly election: ScElection;
    readonly reason: 'no_matching_entry_or_primary_date';
  }[];
};

/**
 * Compares the live South Carolina VREMS election list against the committed SC entries in
 * `data/special-elections.yaml` by VREMS election id (extracted from notes/quote) and primary date.
 * Flags any special or primary candidate election in the state feed that lacks a committed entry
 * (excluding non-candidate referendums/zoning/tax-district ballot questions).
 */
export function reconcileScSpecialElections(
  feedElections: readonly ScElection[],
  entries: readonly SpecialElectionEntry[],
): ScSpecialReconciliationDiff {
  const scEntries = entries.filter((entry) => entry.state === SC_STATE);
  const trackedIds = new Set<string>();
  const trackedPrimaryIds = new Set<string>();
  const trackedPrimaryDates = new Set<string>();
  for (const entry of scEntries) {
    const haystack = `${entry.notes ?? ''} ${entry.quote}`;
    for (const match of haystack.matchAll(SC_VREMS_ID_PATTERN)) {
      const id = match[0];
      trackedIds.add(id);
      if (entry.kind === 'primary') {
        trackedPrimaryIds.add(id);
      }
    }
    if (entry.kind === 'primary' && entry.election_date !== null) {
      trackedPrimaryDates.add(entry.election_date);
    }
    if (entry.primary_date !== null) {
      trackedPrimaryDates.add(entry.primary_date);
    }
  }

  const missingElectionIds: ScElection[] = [];
  const missingPrimaryDates: {
    readonly election: ScElection;
    readonly reason: 'no_matching_entry_or_primary_date';
  }[] = [];

  for (const election of feedElections) {
    if (SC_NON_CANDIDATE_BALLOT_QUESTION.test(election.name)) {
      continue;
    }
    const isPrimary = /\bprimary\b/iu.test(election.name);
    const isSpecial = /\bspec(?:ial)?\b/iu.test(election.name);
    if (!isPrimary && !isSpecial) {
      continue;
    }
    if (!trackedIds.has(election.id)) {
      missingElectionIds.push(election);
    }
    if (
      isPrimary &&
      (!trackedPrimaryIds.has(election.id) || !trackedPrimaryDates.has(election.date))
    ) {
      missingPrimaryDates.push({
        election,
        reason: 'no_matching_entry_or_primary_date',
      });
    }
  }

  return { missingElectionIds, missingPrimaryDates };
}
