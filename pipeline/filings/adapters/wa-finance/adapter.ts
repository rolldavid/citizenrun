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
import { replayWaFinanceRegistrationEvents } from './registration-events.ts';
import type { WaFinanceEventLedgerState, WaFinanceReplayResult } from './registration-events.ts';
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
  'candidacy_id',
  'filer_type',
  'filer_name',
  'office',
  'jurisdiction',
  'jurisdiction_type',
  'jurisdiction_county',
  'legislative_district',
  'position',
  'party',
  'registered',
  'declared',
  'withdrew',
  'discontinued',
  'election_year',
  'election_date',
  'candidate_committee_status',
  'url',
  'updated_at',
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
  id: WA_FINANCE_COLUMNS.indexOf('id'),
  candidacyId: WA_FINANCE_COLUMNS.indexOf('candidacy_id'),
  filerType: WA_FINANCE_COLUMNS.indexOf('filer_type'),
  name: WA_FINANCE_COLUMNS.indexOf('filer_name'),
  office: WA_FINANCE_COLUMNS.indexOf('office'),
  jurisdiction: WA_FINANCE_COLUMNS.indexOf('jurisdiction'),
  jurisdictionType: WA_FINANCE_COLUMNS.indexOf('jurisdiction_type'),
  jurisdictionCounty: WA_FINANCE_COLUMNS.indexOf('jurisdiction_county'),
  legislativeDistrict: WA_FINANCE_COLUMNS.indexOf('legislative_district'),
  position: WA_FINANCE_COLUMNS.indexOf('position'),
  party: WA_FINANCE_COLUMNS.indexOf('party'),
  registered: WA_FINANCE_COLUMNS.indexOf('registered'),
  declared: WA_FINANCE_COLUMNS.indexOf('declared'),
  withdrew: WA_FINANCE_COLUMNS.indexOf('withdrew'),
  discontinued: WA_FINANCE_COLUMNS.indexOf('discontinued'),
  electionYear: WA_FINANCE_COLUMNS.indexOf('election_year'),
  electionDate: WA_FINANCE_COLUMNS.indexOf('election_date'),
  status: WA_FINANCE_COLUMNS.indexOf('candidate_committee_status'),
  url: WA_FINANCE_COLUMNS.indexOf('url'),
  updatedAt: WA_FINANCE_COLUMNS.indexOf('updated_at'),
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

export type RegistrationParseResult = ParseResult & {
  readonly counts: RegistrationCounts;
  /** Independent registration, declaration, withdrawal, and discontinuation event ledger projection. */
  readonly registrationEvents?: WaFinanceReplayResult | undefined;
};

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').trim();
}

/** The ISO date of a SoQL floating timestamp (`2024-01-02T00:00:00.000`); null when it is not one. */
function isoDateOf(value: string): string | null {
  const date = value.slice(0, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?$/u.test(value) ||
    !IsoDateSchema.safeParse(date).success
  ) {
    return null;
  }
  // A real calendar day: it survives a round trip through the UTC calendar.
  const day = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === date ? date : null;
}

/** An ISO timestamp of a SoQL floating timestamp (`2026-12-15T06:42:27.000`), normalized to UTC; null when invalid. */
function isoTimestampOf(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z?$/u.test(value)) {
    return null;
  }
  if (isoDateOf(value) === null) {
    return null;
  }
  const normalized = value.endsWith('Z') ? value : `${value}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function validatedSourceUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' && parsed.hostname === REGISTRATION_HOST) {
      return parsed.href;
    }
  } catch {
    // A missing or malformed link: the dataset's page stands in.
  }
  return WA_FINANCE_DATASET_PAGE;
}

/** Independent campaign lifecycle dates as reported by the Public Disclosure Commission. */
export type WaFinanceCampaignDates = {
  readonly registered: string | null;
  readonly declared: string | null;
  readonly withdrew: string | null;
  readonly discontinued: string | null;
};

/** One allow-listed candidate campaign row extracted from the CSV for independent event projection. */
export type WaFinanceCampaignRecord = {
  readonly sourceRecordId: string;
  readonly candidacyId: string | null;
  readonly name: string;
  readonly office: string | null;
  readonly jurisdiction: string | null;
  readonly jurisdictionType: string | null;
  readonly jurisdictionCounty: string | null;
  readonly legislativeDistrict: string | null;
  readonly position: string | null;
  readonly electionYear: number;
  readonly electionDate: string | null;
  readonly statusLabel: string | null;
  readonly dates: WaFinanceCampaignDates;
  readonly sourceUrl: string;
  readonly updatedAt: string | null;
};

/** Result of parsing the raw CSV into candidate campaign records for independent registration-event replay. */
export type WaFinanceCampaignCsvResult = {
  readonly records: readonly WaFinanceCampaignRecord[];
  readonly notCandidate: number;
  readonly personalDataRejected: number;
  readonly errors: number;
};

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
  readonly sourceRecordId: string;
  readonly candidacyId: string | null;
  readonly office: string;
  readonly jurisdiction: string | null;
  readonly jurisdictionType: string | null;
  readonly jurisdictionCounty: string | null;
  readonly legislativeDistrict: string | null;
  readonly position: string | null;
  readonly statusLabel: string | null;
  readonly dates: WaFinanceCampaignDates;
  readonly updatedAt: string | null;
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
  const registeredRaw = cell(record, COLUMN.registered);
  const declaredRaw = cell(record, COLUMN.declared);
  const withdrewRaw = cell(record, COLUMN.withdrew);
  const discontinuedRaw = cell(record, COLUMN.discontinued);
  if (
    label === '' &&
    registeredRaw === '' &&
    declaredRaw === '' &&
    withdrewRaw === '' &&
    discontinuedRaw === ''
  ) {
    return 'not_registered';
  }
  const name = cell(record, COLUMN.name);
  const year = cell(record, COLUMN.electionYear);
  const registered = registeredRaw === '' ? null : isoDateOf(registeredRaw);
  const declared = declaredRaw === '' ? null : isoDateOf(declaredRaw);
  const withdrew = withdrewRaw === '' ? null : isoDateOf(withdrewRaw);
  const discontinued = discontinuedRaw === '' ? null : isoDateOf(discontinuedRaw);
  const updatedAtRaw = cell(record, COLUMN.updatedAt);
  const updatedAt = updatedAtRaw === '' ? null : isoTimestampOf(updatedAtRaw);
  if (
    name === '' ||
    !/^\d{4}$/u.test(year) ||
    (registeredRaw !== '' && registered === null) ||
    (declaredRaw !== '' && declared === null) ||
    (withdrewRaw !== '' && withdrew === null) ||
    (discontinuedRaw !== '' && discontinued === null) ||
    (updatedAtRaw !== '' && updatedAt === null)
  ) {
    return 'error';
  }
  if (label === '' && registered === null && declared === null) {
    return 'not_registered';
  }
  // A row with a registration or declaration date and no status label remains committee_registered.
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
  const sourceRecordId = cell(record, COLUMN.id);
  const candidacyIdRaw = cell(record, COLUMN.candidacyId);
  const jurisdiction = cell(record, COLUMN.jurisdiction);
  const jurisdictionType = cell(record, COLUMN.jurisdictionType);
  const jurisdictionCounty = cell(record, COLUMN.jurisdictionCounty);
  const legislative = cell(record, COLUMN.legislativeDistrict);
  const positionRaw = cell(record, COLUMN.position);
  const position = positionText(positionRaw);
  const district =
    legislative === ''
      ? position
      : `DISTRICT ${legislative}${position === null ? '' : ` ${position}`}`;
  const sourceUrl = validatedSourceUrl(cell(record, COLUMN.url));
  const generalDate = isoDateOf(cell(record, COLUMN.electionDate));
  return {
    sourceRecordId,
    candidacyId: candidacyIdRaw === '' ? null : candidacyIdRaw,
    office,
    jurisdiction: jurisdiction === '' ? null : jurisdiction,
    jurisdictionType: jurisdictionType === '' ? null : jurisdictionType,
    jurisdictionCounty: jurisdictionCounty === '' ? null : jurisdictionCounty,
    legislativeDistrict: legislative === '' ? null : legislative,
    position: positionRaw === '' ? null : positionRaw,
    statusLabel: label === '' ? null : label,
    dates: {
      registered,
      declared,
      withdrew,
      discontinued,
    },
    updatedAt,
    row: {
      name,
      ...nameParts(name, waFinanceNameFormat(name)),
      office_text: [office, jurisdiction === '' ? null : jurisdiction, district]
        .filter((part): part is string => part !== null)
        .join(', '),
      district_text: district,
      jurisdiction_text: jurisdiction === '' ? null : jurisdiction,
      party: waParty(cell(record, COLUMN.party)),
      // Keep filed_on strictly tied to the registration date; never invent from declared or updated_at.
      filed_on: registered,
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

function decodeAndValidateCsv(raw: Uint8Array): string[][] {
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
  return data;
}

/**
 * Pure: decodes the raw WA PDC CSV into candidate campaign records for independent
 * registration, declaration, withdrawal, and discontinuation event projection. Preserves rows
 * with missing offices, missing candidacy IDs, or missing dates so downstream event replay can
 * open explicit reviews rather than silently dropping or inventing dates. Never projects party
 * or contact fields.
 */
export function parseWaFinanceCampaignCsv(raw: Uint8Array): WaFinanceCampaignCsvResult {
  const data = decodeAndValidateCsv(raw);
  const records: WaFinanceCampaignRecord[] = [];
  let notCandidate = 0;
  let personalDataRejected = 0;
  let errors = 0;
  for (const row of data) {
    if (row.length !== WA_FINANCE_COLUMNS.length) {
      errors++;
      continue;
    }
    if (cell(row, COLUMN.filerType) !== WA_FINANCE_CANDIDATE_TYPE) {
      notCandidate++;
      continue;
    }
    const sourceRecordId = cell(row, COLUMN.id);
    const yearRaw = cell(row, COLUMN.electionYear);
    const name = cell(row, COLUMN.name);
    const registeredRaw = cell(row, COLUMN.registered);
    const declaredRaw = cell(row, COLUMN.declared);
    const withdrewRaw = cell(row, COLUMN.withdrew);
    const discontinuedRaw = cell(row, COLUMN.discontinued);
    const electionDateRaw = cell(row, COLUMN.electionDate);
    const updatedAtRaw = cell(row, COLUMN.updatedAt);

    const registered = registeredRaw === '' ? null : isoDateOf(registeredRaw);
    const declared = declaredRaw === '' ? null : isoDateOf(declaredRaw);
    const withdrew = withdrewRaw === '' ? null : isoDateOf(withdrewRaw);
    const discontinued = discontinuedRaw === '' ? null : isoDateOf(discontinuedRaw);
    const electionDate = electionDateRaw === '' ? null : isoDateOf(electionDateRaw);
    const updatedAt = updatedAtRaw === '' ? null : isoTimestampOf(updatedAtRaw);

    if (
      sourceRecordId === '' ||
      name === '' ||
      !/^\d{4}$/u.test(yearRaw) ||
      (registeredRaw !== '' && registered === null) ||
      (declaredRaw !== '' && declared === null) ||
      (withdrewRaw !== '' && withdrew === null) ||
      (discontinuedRaw !== '' && discontinued === null) ||
      (electionDateRaw !== '' && electionDate === null) ||
      (updatedAtRaw !== '' && updatedAt === null)
    ) {
      errors++;
      continue;
    }

    const candidacyIdRaw = cell(row, COLUMN.candidacyId);
    const officeRaw = cell(row, COLUMN.office);
    const jurisdictionRaw = cell(row, COLUMN.jurisdiction);
    const jurisdictionTypeRaw = cell(row, COLUMN.jurisdictionType);
    const jurisdictionCountyRaw = cell(row, COLUMN.jurisdictionCounty);
    const legislativeDistrictRaw = cell(row, COLUMN.legislativeDistrict);
    const positionRaw = cell(row, COLUMN.position);
    const statusLabelRaw = cell(row, COLUMN.status);
    const sourceUrl = validatedSourceUrl(cell(row, COLUMN.url));

    const textFields = [
      sourceRecordId,
      candidacyIdRaw,
      name,
      officeRaw,
      jurisdictionRaw,
      jurisdictionTypeRaw,
      jurisdictionCountyRaw,
      legislativeDistrictRaw,
      positionRaw,
      statusLabelRaw,
      sourceUrl,
    ];
    if (textFields.some((value) => value !== '' && looksPersonal(value))) {
      personalDataRejected++;
      continue;
    }

    records.push({
      sourceRecordId,
      candidacyId: candidacyIdRaw === '' ? null : candidacyIdRaw,
      name,
      office: officeRaw === '' ? null : officeRaw,
      jurisdiction: jurisdictionRaw === '' ? null : jurisdictionRaw,
      jurisdictionType: jurisdictionTypeRaw === '' ? null : jurisdictionTypeRaw,
      jurisdictionCounty: jurisdictionCountyRaw === '' ? null : jurisdictionCountyRaw,
      legislativeDistrict: legislativeDistrictRaw === '' ? null : legislativeDistrictRaw,
      position: positionRaw === '' ? null : positionRaw,
      electionYear: Number(yearRaw),
      electionDate,
      statusLabel: statusLabelRaw === '' ? null : statusLabelRaw,
      dates: {
        registered,
        declared,
        withdrew,
        discontinued,
      },
      sourceUrl,
      updatedAt,
    });
  }
  return { records, notCandidate, personalDataRejected, errors };
}

/** Pure: the CSV body of the request to allow-listed rows, with the counts of registrations that are not candidacies. */
export function parseWaFinance(raw: Uint8Array, parse: ParseContext): RegistrationParseResult {
  const data = decodeAndValidateCsv(raw);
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
    const baseKey = filingKey({
      state: WA_FINANCE_STATE,
      source: WA_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const key = read.candidacyId === null ? baseKey : `${baseKey}|${read.candidacyId}`;
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { row, electionKind: election.kind, officeHint, facts: [] });
    } else if (JSON.stringify(seen.row) !== JSON.stringify(row)) {
      // One key, two different rows: the first is kept and the copy that disagrees is counted.
      errors++;
    }
  }
  const campaignCsv = parseWaFinanceCampaignCsv(raw);
  const registrationEvents = replayWaFinanceRegistrationEvents({
    records: campaignCsv.records,
    editionId: `wa-finance-${parse.today}`,
    observedAt: `${parse.today}T00:00:00.000Z`,
    parse,
    csvCounts: {
      notCandidate: campaignCsv.notCandidate,
      personalDataRejected: campaignCsv.personalDataRejected,
      errors: campaignCsv.errors,
    },
  });
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    counts,
    withheld: Object.values(counts).reduce((sum, n) => sum + n, 0),
    registrationEvents,
  };
}

/**
 * Parses a WA PDC CSV snapshot and replays its independent registration/declaration/exit events
 * against an optional prior ledger state.
 */
export function parseWaFinanceWithRegistrationEvents(
  raw: Uint8Array,
  parse: ParseContext,
  opts?: {
    readonly priorState?: WaFinanceEventLedgerState | undefined;
    readonly editionId?: string | undefined;
    readonly observedAt?: string | undefined;
  },
): RegistrationParseResult & { readonly registrationEvents: WaFinanceReplayResult } {
  const base = parseWaFinance(raw, parse);
  if (
    opts?.priorState === undefined &&
    opts?.editionId === undefined &&
    opts?.observedAt === undefined
  ) {
    return base as RegistrationParseResult & { readonly registrationEvents: WaFinanceReplayResult };
  }
  const campaignCsv = parseWaFinanceCampaignCsv(raw);
  const registrationEvents = replayWaFinanceRegistrationEvents({
    records: campaignCsv.records,
    priorState: opts.priorState,
    editionId: opts.editionId ?? `wa-finance-${parse.today}`,
    observedAt: opts.observedAt ?? `${parse.today}T00:00:00.000Z`,
    parse,
    csvCounts: {
      notCandidate: campaignCsv.notCandidate,
      personalDataRejected: campaignCsv.personalDataRejected,
      errors: campaignCsv.errors,
    },
  });
  return { ...base, registrationEvents };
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
