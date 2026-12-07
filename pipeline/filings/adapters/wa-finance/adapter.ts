// The Washington Public Disclosure Commission's candidate registrations: its Campaign Finance
// Summary on data.wa.gov (dataset 3h9x-7bvm, compiled from campaign registrations C1 and candidate
// declarations, updated within minutes), read as one CSV of the candidate campaigns of the coming
// elections. The request names only the allow-listed columns, so the committee's and treasurer's
// addresses, phones and emails are never sent and never stored (D-084); `parse` reads each row by
// the indexes of those columns.
//
// A registration is a candidacy only when it names the office sought: a row with no office is
// counted and written nowhere. The dataset's own terms restrict commercial use of its list of
// individuals; the project is non-commercial.
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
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
import { waParty } from '../wa-sos/status-map.ts';
import { resolveOffice } from './contest-map.ts';
import { WA_FINANCE_STATUS_MAP } from './status-map.ts';

export const WA_FINANCE_SOURCE_ID = 'wa-finance';
export const WA_FINANCE_STATE = 'WA';

/** The dataset's SoQL endpoint, CSV form. */
export const WA_FINANCE_ENDPOINT = 'https://data.wa.gov/resource/3h9x-7bvm.csv';

/** The dataset's page, the source page of a row whose own registration link is missing. */
export const WA_FINANCE_DATASET_PAGE = 'https://data.wa.gov/d/3h9x-7bvm';

/** The one host a row's registration link may name. */
const REGISTRATION_HOST = 'my.pdc.wa.gov';

/** The candidate filer type of the dataset (`CO` is a political committee). */
export const WA_FINANCE_CANDIDATE_TYPE = 'CA';

/** Rows asked for in one request; a body that reaches it is cut short and fails the parse. */
export const WA_FINANCE_LIMIT = 50_000;

/** The allow-listed columns, in the order the request names them and the body's header repeats them. */
export const WA_FINANCE_COLUMNS: readonly string[] = [
  'id',
  'filer_type',
  'filer_name',
  'office',
  'jurisdiction',
  'jurisdiction_type',
  'legislative_district',
  'position',
  'party',
  'registered',
  'election_year',
  'election_date',
  'candidate_committee_status',
  'url',
];

/** The dataset's contact columns: never named in a request and never read (D-084). */
export const WA_FINANCE_CONTACT_COLUMNS: readonly string[] = [
  'committee_address',
  'committee_city',
  'committee_zip',
  'committee_email',
  'candidate_email',
  'candidate_committee_phone',
  'treasurer_name',
  'treasurer_address',
  'treasurer_city',
  'treasurer_state',
  'treasurer_zip',
  'treasurer_phone',
];

const COLUMN = {
  filerType: WA_FINANCE_COLUMNS.indexOf('filer_type'),
  name: WA_FINANCE_COLUMNS.indexOf('filer_name'),
  office: WA_FINANCE_COLUMNS.indexOf('office'),
  jurisdiction: WA_FINANCE_COLUMNS.indexOf('jurisdiction'),
  legislativeDistrict: WA_FINANCE_COLUMNS.indexOf('legislative_district'),
  position: WA_FINANCE_COLUMNS.indexOf('position'),
  party: WA_FINANCE_COLUMNS.indexOf('party'),
  registered: WA_FINANCE_COLUMNS.indexOf('registered'),
  electionYear: WA_FINANCE_COLUMNS.indexOf('election_year'),
  electionDate: WA_FINANCE_COLUMNS.indexOf('election_date'),
  status: WA_FINANCE_COLUMNS.indexOf('candidate_committee_status'),
  url: WA_FINANCE_COLUMNS.indexOf('url'),
} as const;

/**
 * The first election year a fetch asks for: the year of `today` while that year's November general
 * is still ahead or today, else the next year. Rows of earlier years are past candidacies.
 */
export function waFinanceFirstYear(today: string): number {
  const year = Number(today.slice(0, 4));
  return today <= novemberElectionDay(year) ? year : year + 1;
}

/** The request for candidate campaigns of `firstYear` and later, allow-listed columns only. */
export function waFinanceUrl(firstYear: number): string {
  const query = new URLSearchParams({
    $select: WA_FINANCE_COLUMNS.join(','),
    $where: `filer_type='${WA_FINANCE_CANDIDATE_TYPE}' AND election_year>=${String(firstYear)}`,
    $order: 'id',
    $limit: String(WA_FINANCE_LIMIT),
  });
  return `${WA_FINANCE_ENDPOINT}?${query.toString()}`;
}

/** What a parse counted besides its rows: registrations that are not candidacies, and why. */
export type RegistrationCounts = {
  /** A registration that names no office sought: not a candidacy. */
  readonly noOffice: number;
  /** A political committee's row, which is not a candidate's. */
  readonly notCandidate: number;
  /** A candidate record with no registration date and no status: no registration yet. */
  readonly notRegistered: number;
  /** A candidacy whose election is before today. */
  readonly pastElection: number;
};

export type RegistrationParseResult = ParseResult & { readonly counts: RegistrationCounts };

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').trim();
}

/** The ISO date of a SoQL floating timestamp (`2024-01-02T00:00:00.000`); null when it is not one. */
function isoDateOf(value: string): string | null {
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}(?:T[\d:.]+)?$/u.test(value) || !IsoDateSchema.safeParse(date).success) {
    return null;
  }
  // A real calendar day: it survives a round trip through the UTC calendar.
  const day = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === date ? date : null;
}

/** A comma that only sets off a generational suffix (`Robert H. Wotton, Jr.`). */
const SUFFIX_COMMA = /,\s*(?:JR|SR|II|III|IV|V)\.?\s*$/iu;

/**
 * The name's format, read per row because the column mixes both: 'last_first' when the name before
 * any parenthesised ballot name holds a comma other than one before a suffix (`MERKEL, ALBERT W.`),
 * else 'first_last' (`Robert H. Wotton, Jr.`).
 */
export function waFinanceNameFormat(name: string): 'last_first' | 'first_last' {
  const paren = name.indexOf('(');
  const legal = (paren === -1 ? name : name.slice(0, paren)).trim().replace(SUFFIX_COMMA, '');
  return legal.includes(',') ? 'last_first' : 'first_last';
}

/** A position as the row writes it: `POSITION <n>` for a number, else the text as written. */
function positionText(position: string): string | null {
  if (position === '') {
    return null;
  }
  return /^\d+$/u.test(position) ? `POSITION ${position}` : position;
}

/** The fields of one record `parse` keeps. */
export type WaFinanceRead = {
  readonly row: Omit<AllowedFilingRow, 'election_date'>;
  readonly electionYear: number;
  readonly generalDate: string | null;
};

/** Why a record gives no row. */
export type WaFinanceSkip = 'error' | 'no_office' | 'not_candidate' | 'not_registered';

/** One data record to its allow-listed fields, or why it gives none. */
export function readWaFinanceRecord(record: readonly string[]): WaFinanceRead | WaFinanceSkip {
  if (record.length !== WA_FINANCE_COLUMNS.length) {
    return 'error';
  }
  if (cell(record, COLUMN.filerType) !== WA_FINANCE_CANDIDATE_TYPE) {
    return 'not_candidate';
  }
  const office = cell(record, COLUMN.office);
  if (office === '') {
    return 'no_office';
  }
  const label = cell(record, COLUMN.status);
  const registered = cell(record, COLUMN.registered);
  if (label === '' && registered === '') {
    return 'not_registered';
  }
  const name = cell(record, COLUMN.name);
  const year = cell(record, COLUMN.electionYear);
  const filedOn = registered === '' ? null : isoDateOf(registered);
  if (name === '' || !/^\d{4}$/u.test(year) || (registered !== '' && filedOn === null)) {
    return 'error';
  }
  // A row with a registration date and no status label is a registration: presence is its status.
  let status: AllowedFilingRow['status'] = 'committee_registered';
  try {
    if (label !== '') {
      status = mapStatus(WA_FINANCE_STATUS_MAP, label);
    }
  } catch (error) {
    if (error instanceof UnmappedStatusError) {
      return 'error';
    }
    throw error;
  }
  const jurisdiction = cell(record, COLUMN.jurisdiction);
  const legislative = cell(record, COLUMN.legislativeDistrict);
  const position = positionText(cell(record, COLUMN.position));
  const district =
    legislative === ''
      ? position
      : `DISTRICT ${legislative}${position === null ? '' : ` ${position}`}`;
  const url = cell(record, COLUMN.url);
  let sourceUrl = WA_FINANCE_DATASET_PAGE;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && parsed.hostname === REGISTRATION_HOST) {
      sourceUrl = parsed.href;
    }
  } catch {
    // A missing or malformed link: the dataset's page stands in.
  }
  const generalDate = isoDateOf(cell(record, COLUMN.electionDate));
  return {
    row: {
      name,
      ...nameParts(name, waFinanceNameFormat(name)),
      office_text: [office, jurisdiction === '' ? null : jurisdiction, district]
        .filter((part): part is string => part !== null)
        .join(', '),
      district_text: district,
      jurisdiction_text: jurisdiction === '' ? null : jurisdiction,
      party: waParty(cell(record, COLUMN.party)),
      filed_on: filedOn,
      status,
      source_url: sourceUrl,
    },
    electionYear: Number(year),
    generalDate,
  };
}

/**
 * The registration's election: with an office hint, that office's primary in the election year
 * (Washington's top-two primary has no party), else its general; with no hint or no election of the
 * office that year, the year's general as the dataset dates it, else the November general day.
 */
export function waFinanceElection(
  officeHint: string | null,
  read: WaFinanceRead,
  parse: ParseContext,
): { date: string; kind: ElectionKind } {
  const year = String(read.electionYear);
  if (officeHint !== null) {
    const ofYear = parse.elections.filter(
      (election) => election.officeSlug === officeHint && election.date.startsWith(year),
    );
    const primary = ofYear.find((election) => election.kind === 'primary');
    const general = ofYear.find((election) => election.kind === 'general');
    const chosen = primary ?? general;
    if (chosen !== undefined) {
      return { date: chosen.date, kind: chosen.kind };
    }
  }
  const general =
    read.generalDate !== null && read.generalDate.startsWith(year)
      ? read.generalDate
      : novemberElectionDay(read.electionYear);
  return { date: general, kind: 'general' };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Pure: the CSV body of the request to allow-listed rows, with the counts of registrations that are not candidacies. */
export function parseWaFinance(raw: Uint8Array, parse: ParseContext): RegistrationParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith('﻿')) {
    text = text.slice(1);
  }
  if (text.trimStart().startsWith('<') || text.trimStart().startsWith('{')) {
    throw new FilingFormatError('the body is not the registrations CSV');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== WA_FINANCE_COLUMNS.length ||
    header.some((column, index) => column.trim() !== WA_FINANCE_COLUMNS[index])
  ) {
    throw new FilingFormatError('the header is not the requested columns');
  }
  if (data.length >= WA_FINANCE_LIMIT) {
    throw new FilingFormatError('the body reached the row limit and may be cut short');
  }
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const counts = { noOffice: 0, notCandidate: 0, notRegistered: 0, pastElection: 0 };
  let errors = 0;
  for (const record of data) {
    const read = readWaFinanceRecord(record);
    if (read === 'error') {
      errors++;
      continue;
    }
    if (read === 'no_office') {
      counts.noOffice++;
      continue;
    }
    if (read === 'not_candidate') {
      counts.notCandidate++;
      continue;
    }
    if (read === 'not_registered') {
      counts.notRegistered++;
      continue;
    }
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    const label = cell(record, COLUMN.status);
    if (label !== '') {
      statusLabels.add(label);
    }
    const draft: AllowedFilingRow = {
      ...read.row,
      election_date: novemberElectionDay(read.electionYear),
    };
    const officeHint = resolveOffice(draft, parse);
    const election = waFinanceElection(officeHint, read, parse);
    if (election.date < parse.today) {
      counts.pastElection++;
      continue;
    }
    const row: AllowedFilingRow = { ...read.row, election_date: election.date };
    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      // A cell that carries contact data never leaves the parser (D-084).
      errors++;
      continue;
    }
    const key = filingKey({
      state: WA_FINANCE_STATE,
      source: WA_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { row, electionKind: election.kind, officeHint, facts: [] });
    } else if (JSON.stringify(seen.row) !== JSON.stringify(row)) {
      // One key, two different rows: the first is kept and the copy that disagrees is counted.
      errors++;
    }
  }
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    counts,
    withheld: Object.values(counts).reduce((sum, n) => sum + n, 0),
  };
}

/** The FilingFetchError of a refused or failed request. */
function fetchError(
  result: Exclude<FetchResult, { kind: 'ok' | 'not_modified' }>,
): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
      return new FilingFetchError('fetch_failed');
  }
}

/** The adapter's fetch: the request's CSV downloaded into raw/filings/ with the stored validators; null when not modified or byte for byte the last snapshot. */
export async function fetchWaFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const url = waFinanceUrl(waFinanceFirstYear(ctx.parse.today));
  // Validators are sent only for the request they came from: a new year's request is fetched whole.
  const previous = ctx.previous;
  const conditional =
    previous !== null && previous.url === url
      ? { etag: previous.etag, lastModified: previous.lastModified }
      : undefined;
  const bodyKey = rawSnapshotKey(WA_FINANCE_STATE, WA_FINANCE_SOURCE_ID, ctx.run.now, 'csv');
  const result = await fetcher.download(
    {
      url,
      class: 'adapter',
      state: WA_FINANCE_STATE,
      purpose: `snapshot:${WA_FINANCE_SOURCE_ID}`,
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
  if (previous !== null && result.sha256 === previous.sha256) {
    // The endpoint sends validators but was not seen to answer 304 (2026-12-07): an unchanged
    // body is compared by its hash, and the copy just written is dropped.
    await ctx.run.bucket.delete([bodyKey]);
    return null;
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
export function createWaFinance(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: WA_FINANCE_SOURCE_ID,
    state: WA_FINANCE_STATE,
    class: 'single_file',
    // Validators are sent, but the endpoint was not seen to answer 304: the body's hash decides.
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchWaFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseWaFinance,
  };
}

/** The Washington finance-registration adapter; its fetch uses the run's fetcher. */
export const waFinance: FilingAdapter = createWaFinance({ fetcher: null });
