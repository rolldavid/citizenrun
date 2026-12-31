// Oklahoma State Election Board Candidate Filing Extract adapter (`ok-filings`): parses the
// nightly ZIP CSV extract published by `filings.okelections.gov` (`/ViewCandidates/<range>/99/all`
// followed by `/Home/GetExtractWithOffice/EAC/all` with session cookies).
//
// Strict PII & party policy:
// - Birth dates, phone numbers, email addresses, street/mailing addresses, AND voter-registration
//   party codes (`polit_aff_desc`) are dropped immediately during extraction and never written to
//   combined snapshots or emitted rows.
// - Also exports `extractOkUnopposedOfficials`, which identifies Oklahoma local offices elected
//   without a ballot when active filers do not exceed the contest's seat count (`office_code`
//   such as `3P` = 3 seats for `BOT1B`), separating currently seated officials from future-seated
//   winners.
//
// Before this source is scheduled: it lists only the filings of its last days, so no read of it proves
// who has left (ROLLING_SOURCES in state-files.ts). A filing it gave once never expires here, and its
// candidate is shown as running until the election is over, a result comes in or another list says more.
import { inflateRawSync } from 'node:zlib';
import { parse as parseCsv } from 'csv-parse/sync';
import {
  addDays,
  cycleFromRegularYears,
  earliestCycleYear,
  nextCycleYear,
  novemberElectionDay,
  toDayNumber,
} from '@citizenrun/rules';
import type { Citation, KeyCycleLike } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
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

export const OK_FILINGS_SOURCE_ID = 'ok-filings';
export const OK_FILINGS_STATE = 'OK';
export const OK_FILINGS_HOST = 'filings.okelections.gov';
export const OK_FILINGS_BASE_URL = 'https://filings.okelections.gov';
export const OK_FILINGS_EXTRACT_URL =
  'https://filings.okelections.gov/Home/GetExtractWithOffice/EAC/all';

/** Maximum accepted ZIP archive size and decompressed CSV size (50 MB / 100 MB). */
export const OK_ZIP_MAX_BYTES = 50_000_000;
export const OK_ZIP_MAX_CSV_BYTES = 100_000_000;

/**
 * Personal contact fields and voter-registration party fields that are NEVER read into outputs or
 * copied into the combined snapshot.
 */
export const OK_FILINGS_DROPPED_COLUMNS: readonly string[] = [
  'birth_date',
  'dob',
  'date_of_birth',
  'phone',
  'phone_number',
  'home_phone',
  'work_phone',
  'cell_phone',
  'email',
  'email_address',
  'address',
  'street_address',
  'mailing_address',
  'home_address',
  'residence_address',
  'city',
  'state',
  'zip',
  'zip_code',
  'polit_aff_desc',
  'party_code',
  'voter_party',
  'political_affiliation',
];

/** Allow-listed non-PII columns copied from the Oklahoma extract into the combined snapshot. */
export const OK_FILINGS_ALLOWED_COLUMNS: readonly string[] = [
  'filing_county',
  'office_code',
  'filing_date',
  'type_description',
  'office_type',
  'office_description',
  'entity_name',
  'removal_date',
  'removal_reason',
  'first_name',
  'middle_name',
  'last_name',
  'suffix',
];

const REQUIRED_SOURCE_COLUMNS: readonly string[] = [
  'filing_county',
  'office_code',
  'filing_date',
  'office_type',
  'office_description',
  'entity_name',
  'first_name',
  'last_name',
];

const COMBINED_HEADER: readonly string[] = ['PartUrl', 'PartLabel', ...OK_FILINGS_ALLOWED_COLUMNS];

const COL = {
  url: 0,
  label: 1,
  filingCounty: 2,
  officeCode: 3,
  filingDate: 4,
  typeDescription: 5,
  officeType: 6,
  officeDescription: 7,
  entityName: 8,
  removalDate: 9,
  removalReason: 10,
  firstName: 11,
  middleName: 12,
  lastName: 13,
  suffix: 14,
} as const;

/** Statutory term lengths (years) for Oklahoma local and county office types eligible for unopposed election. */
export const OK_LOCAL_OFFICE_TERMS: Readonly<Record<string, number>> = Object.freeze({
  SBI: 5,
  SBD: 3.3,
  TBD: 7,
  COUN: 4,
  BOT1B: 4,
  BOT: 4,
  BOTHRC: 4,
  MAY: 4,
  TWNCLTR: 4,
  TCLK: 4,
  TWNTREA: 4,
  COP: 4,
  CCLK: 4,
  CITREA: 4,
  CCLTR: 4,
  STCOMM: 4,
  FBD: 6,
  CC: 4,
  CA: 4,
  CTREA: 4,
  CLK: 4,
  COURT: 4,
  SHER: 4,
});

/** Oklahoma county office codes elected unopposed under 26 O.S. § 6-102 with 19 O.S. § 131 start dates. */
export const OK_COUNTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'CC',
  'CA',
  'CTREA',
  'CLK',
  'COURT',
  'SHER',
]);

/** Human-readable office labels for Oklahoma `office_type` codes. */
export const OK_OFFICE_TYPE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  SBI: 'School Board Member',
  SBD: 'Elementary School Board Member',
  TBD: 'Technology Center Board Member',
  FBD: 'Fire Protection District Director',
  COUN: 'City Council Member',
  BOT1B: 'Town Board of Trustees',
  BOT: 'Board of Trustees',
  BOTHRC: 'Board of Trustees',
  MAY: 'Mayor',
  TWNCLTR: 'Town Clerk-Treasurer',
  TCLK: 'Town Clerk',
  TWNTREA: 'Town Treasurer',
  COP: 'Chief of Police',
  CCLK: 'City Clerk',
  CITREA: 'City Treasurer',
  CCLTR: 'City Clerk-Treasurer',
  STCOMM: 'Street Commissioner',
  CC: 'County Commissioner',
  CA: 'County Assessor',
  CTREA: 'County Treasurer',
  CLK: 'County Clerk',
  COURT: 'Court Clerk',
  SHER: 'County Sheriff',
  SEN: 'State Senator',
  REP: 'State Representative',
});

const BOM = '\uFEFF';
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const SLASH_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T|\s|$)/u;
const MULTI_SEAT_CODE = /^0?([1-9])P$/iu;
const UNEXPIRED_SUFFIX =
  /\s*(?:\(\s*unexpired(?:\s+term)?\s*\)|[-–—]\s*unexpired(?:\s+term)?|\bunexpired(?:\s+term)?\b)\s*/giu;
const SCHOOL_SEAT_NUMBER =
  /(?:office|seat|position|pos\.?|district|dist\.?|post)\s*(?:no\.?\s*|#\s*)?0?([1-9]\d?)\b/iu;
const NUMERIC_OFFICE_CODE = /^0?([1-9]\d?)$/u;
const SCHOOL_OFFICE_TYPES: ReadonlySet<string> = new Set(['SBI', 'SBD', 'TBD']);
const DISQUALIFIED_REASON = /\b(?:disqualif|stricken|ineligib|invalid|objection\s+sustained)\b/iu;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function validIsoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

/** Parses an Oklahoma `MM/DD/YYYY [HH:MM:SS AM]` or `YYYY-MM-DD` date string into ISO `YYYY-MM-DD`. */
export function parseOkFilingDate(raw: string): string | null {
  const trimmed = clean(raw);
  if (trimmed === '') return null;
  const slash = SLASH_DATE.exec(trimmed);
  if (slash !== null) {
    return validIsoDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
  }
  const iso = ISO_DATE.exec(trimmed);
  if (iso !== null) {
    return validIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  return null;
}

/** Builds the Oklahoma filing viewer range URL used to initialize extract session cookies. */
export function okViewCandidatesUrl(fromDate: string, toDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/u.test(toDate)) {
    throw new FilingFormatError('Oklahoma view range requires ISO dates');
  }
  const range = `${fromDate.replaceAll('-', '')}${toDate.replaceAll('-', '')}`;
  return `${OK_FILINGS_BASE_URL}/ViewCandidates/${range}/99/all`;
}

/** True when bytes start with a PK ZIP local-file header signature. */
export function isZipArchive(raw: Uint8Array): boolean {
  return (
    raw.byteLength >= 4 && raw[0] === 0x50 && raw[1] === 0x4b && raw[2] === 0x03 && raw[3] === 0x04
  );
}

/**
 * Synchronously extracts the single CSV file from an Oklahoma filing extract ZIP archive,
 * guarding against zip-slip entry names, unknown compression methods, and size bombs.
 */
export function extractOkCsvFromZip(raw: Uint8Array): string {
  if (raw.byteLength > OK_ZIP_MAX_BYTES) {
    throw new FilingFormatError('Oklahoma extract zip exceeds maximum size');
  }
  const bytes = Buffer.from(raw);
  const min = Math.max(0, bytes.length - 65_557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= min; i -= 1) {
    if (bytes.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new FilingFormatError('Oklahoma extract is not a valid zip archive');
  }
  const count = bytes.readUInt16LE(eocd + 10);
  const offset = bytes.readUInt32LE(eocd + 16);
  if (count === 0 || count > 20 || offset >= bytes.length) {
    throw new FilingFormatError('Oklahoma extract zip directory is unreadable');
  }

  let target: { method: number; compressedSize: number; size: number; localOffset: number } | null =
    null;
  let at = offset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== CENTRAL_SIGNATURE) {
      throw new FilingFormatError('Oklahoma extract zip central directory is corrupted');
    }
    const method = bytes.readUInt16LE(at + 10);
    const compressedSize = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const localOffset = bytes.readUInt32LE(at + 42);
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) {
      throw new FilingFormatError('Oklahoma extract zip contains an unsafe entry path');
    }
    if (target === null || name.toLowerCase().endsWith('.csv')) {
      target = { method, compressedSize, size, localOffset };
      if (name.toLowerCase().endsWith('.csv')) break;
    }
    at += 46 + nameLength + extraLength + commentLength;
  }

  if (target === null) {
    throw new FilingFormatError('Oklahoma extract zip contains no CSV entry');
  }
  const local = target.localOffset;
  if (local + 30 > bytes.length || bytes.readUInt32LE(local) !== LOCAL_SIGNATURE) {
    throw new FilingFormatError('Oklahoma extract zip entry header is corrupted');
  }
  const dataStart = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
  const dataEnd = dataStart + target.compressedSize;
  if (dataEnd > bytes.length || target.size > OK_ZIP_MAX_CSV_BYTES) {
    throw new FilingFormatError('Oklahoma extract zip entry bounds are invalid');
  }

  const slice = bytes.subarray(dataStart, dataEnd);
  let out: Buffer;
  if (target.method === 0) {
    out = Buffer.from(slice);
  } else if (target.method === 8) {
    try {
      out = inflateRawSync(slice, { maxOutputLength: OK_ZIP_MAX_CSV_BYTES });
    } catch {
      throw new FilingFormatError('Oklahoma extract zip entry failed to inflate');
    }
  } else {
    throw new FilingFormatError('Oklahoma extract zip uses an unsupported compression method');
  }

  const text = out.toString('utf8');
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

function decodePartCsv(raw: Uint8Array): string {
  if (isZipArchive(raw)) {
    return extractOkCsvFromZip(raw);
  }
  const text = new TextDecoder('utf-8').decode(raw);
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

/** Extracts allow-listed non-PII rows from one raw Oklahoma CSV or ZIP part. */
function allowedRowsFromOkPart(part: RawPart): string[][] {
  const text = decodePartCsv(part.body);
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('Oklahoma filing part is HTML, not CSV');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('Oklahoma filing part is not valid CSV');
  }
  const [header, ...data] = records;
  if (header === undefined) {
    throw new FilingFormatError('Oklahoma filing part is empty');
  }
  const lowerHeader = header.map((col) => clean(col).toLowerCase());
  for (const required of REQUIRED_SOURCE_COLUMNS) {
    if (!lowerHeader.includes(required)) {
      throw new FilingFormatError(`Oklahoma filing CSV lacks required column ${required}`);
    }
  }
  const indexes = OK_FILINGS_ALLOWED_COLUMNS.map((col) => lowerHeader.indexOf(col));
  return data.map((row) => [
    part.url,
    part.label ?? '',
    ...indexes.map((idx) => (idx >= 0 ? clean(row[idx]) : '')),
  ]);
}

/**
 * Combines one or more Oklahoma extract ZIP/CSV parts deterministically into a single allow-listed
 * CSV, stripping all contact PII (birth dates, phones, emails, addresses) and voter-registration
 * party codes (`polit_aff_desc`).
 */
export function combineOkFilingsParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no Oklahoma filing parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [COMBINED_HEADER.map(quoted).join(',')];
  for (const part of sorted) {
    for (const row of allowedRowsFromOkPart(part)) {
      lines.push(row.map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/**
 * Seat count for an Oklahoma local contest (`BOT1B` with `office_code` like `3P` means 3 seats in
 * one at-large contest; all other codes default to 1 seat).
 */
export function okSeatsFromOfficeCode(officeType: string, officeCode: string): number {
  const code = clean(officeCode);
  if (officeType.toUpperCase() === 'BOT1B') {
    const match = MULTI_SEAT_CODE.exec(code);
    if (match?.[1] !== undefined) {
      return Number(match[1]);
    }
  }
  return 1;
}

/** First Tuesday of April for a given year (Oklahoma's statutory local general election date). */
function firstTuesdayOfApril(year: number): string {
  const first = new Date(Date.UTC(year, 3, 1));
  const offset = (2 - first.getUTCDay() + 7) % 7;
  return new Date(Date.UTC(year, 3, 1 + offset)).toISOString().slice(0, 10);
}

/** Second Tuesday of February for a given year (Oklahoma's statutory local primary date). */
function secondTuesdayOfFebruary(year: number): string {
  const first = new Date(Date.UTC(year, 1, 1));
  const firstTuesday = 1 + ((2 - first.getUTCDay() + 7) % 7);
  return new Date(Date.UTC(year, 1, firstTuesday + 7)).toISOString().slice(0, 10);
}

/** First Monday of January for a given year (19 O.S. § 131 county commissioner/assessor/clerk/sheriff term start). */
export function okFirstMondayOfJanuary(year: number): string {
  const first = new Date(Date.UTC(year, 0, 1));
  const offset = (1 - first.getUTCDay() + 7) % 7;
  return new Date(Date.UTC(year, 0, 1 + offset)).toISOString().slice(0, 10);
}

/** First Monday of July for a given year (19 O.S. § 131 county treasurer term start). */
export function okFirstMondayOfJuly(year: number): string {
  const first = new Date(Date.UTC(year, 6, 1));
  const offset = (1 - first.getUTCDay() + 7) % 7;
  return new Date(Date.UTC(year, 6, 1 + offset)).toISOString().slice(0, 10);
}

/** Statutory start date for Oklahoma state legislators: 15th day after the November general election (Okla. Const. art. V, §§ 9A, 10A). */
export function okLegislatureTermStart(electionYear: number): string {
  return addDays(novemberElectionDay(electionYear), 15);
}

/** Primary election date (second Tuesday of February) paired with a December local filing window, or null. */
export function okPrimaryElectionDateForFiling(
  officeType: string,
  filingDate: string,
): string | null {
  const ty = officeType.toUpperCase();
  if (OK_COUNTY_OFFICE_TYPES.has(ty) || ty === 'SEN' || ty === 'REP' || ty === 'FBD') {
    return null;
  }
  const year = Number(filingDate.slice(0, 4));
  const month = Number(filingDate.slice(5, 7));
  if (month >= 11) {
    return secondTuesdayOfFebruary(year + 1);
  }
  return null;
}

function inferOkElection(
  filedOn: string,
  typeDescription: string,
  parse: ParseContext,
): { readonly date: string; readonly kind: ElectionKind } | null {
  const kind: ElectionKind = /\bspecial\b/iu.test(typeDescription)
    ? 'special'
    : /\bprimary\b/iu.test(typeDescription)
      ? 'primary'
      : 'general';

  const matchingTrack = parse.tracks.find(
    (track) =>
      track.opensOn !== null &&
      track.closesOn !== null &&
      filedOn >= track.opensOn &&
      filedOn <= track.closesOn,
  );
  if (matchingTrack !== undefined) {
    const election = parse.elections.find((e) => e.key === matchingTrack.electionKey);
    if (election !== undefined) {
      return { date: election.date, kind: election.kind };
    }
  }

  // Only regular (non-special) statutory local filing windows have fixed calendar dates
  // (Nov–Dec -> next year's February primary / April general; Jan–Feb -> same year's April general).
  // Special elections and March–October filings without a matching filing track are omitted and
  // counted instead of inventing an election date.
  const year = Number(filedOn.slice(0, 4));
  const month = Number(filedOn.slice(5, 7));
  if (kind !== 'special') {
    if (month >= 11) {
      return {
        date:
          kind === 'primary' ? secondTuesdayOfFebruary(year + 1) : firstTuesdayOfApril(year + 1),
        kind,
      };
    }
    if (month <= 2) {
      return {
        date: firstTuesdayOfApril(year),
        kind,
      };
    }
  }
  return null;
}

function mapOkRemovalStatus(removalDate: string, removalReason: string): CandidacyStatusFromFiling {
  if (removalDate === '') return 'filed';
  if (DISQUALIFIED_REASON.test(removalReason)) return 'disqualified';
  return 'withdrawn';
}

function joinedCandidateName(first: string, middle: string, last: string, suffix: string): string {
  if (first === '' || last === '') return '';
  const given = [first, middle, suffix].filter((part) => part !== '').join(' ');
  return `${last}, ${given}`;
}

/** Normalized allow-listed Oklahoma record used for both filings output and sole-filer extraction. */
export type OkNormalizedRecord = {
  readonly filingCounty: string;
  readonly officeCode: string;
  readonly filingDate: string;
  readonly typeDescription: string;
  readonly officeType: string;
  readonly officeDescription: string;
  readonly entityName: string;
  readonly removalDate: string | null;
  readonly removalReason: string;
  readonly candidateName: string;
  readonly lastName: string;
  readonly sourceUrl: string;
};

function parseAllowListedRows(raw: Uint8Array): {
  readonly records: readonly OkNormalizedRecord[];
  readonly errors: number;
  readonly empty: boolean;
} {
  const bytes = isZipArchive(raw)
    ? combineOkFilingsParts([
        {
          url: OK_FILINGS_EXTRACT_URL,
          label: null,
          fetchedAt: '',
          body: raw,
        },
      ])
    : raw;
  const text = decodePartCsv(bytes);
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is HTML, not an Oklahoma filing extract');
  }
  let rows: string[][];
  try {
    rows = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('the body is not a valid CSV file');
  }
  const [header, ...data] = rows;
  if (header === undefined) {
    throw new FilingFormatError('the Oklahoma filing CSV is empty');
  }
  const isCombined =
    header.length === COMBINED_HEADER.length &&
    header.every((col, i) => clean(col) === COMBINED_HEADER[i]);
  if (!isCombined) {
    // Allow direct raw CSV input as well by routing through `combineOkFilingsParts`.
    const combined = combineOkFilingsParts([
      { url: OK_FILINGS_EXTRACT_URL, label: null, fetchedAt: '', body: raw },
    ]);
    return parseAllowListedRows(combined);
  }
  if (data.length === 0) {
    return { records: [], errors: 0, empty: true };
  }

  let errors = 0;
  const out: OkNormalizedRecord[] = [];
  for (const row of data) {
    if (row.length !== COMBINED_HEADER.length) {
      errors += 1;
      continue;
    }
    const filingDate = parseOkFilingDate(clean(row[COL.filingDate]));
    const removalRaw = clean(row[COL.removalDate]);
    const removalDate = removalRaw === '' ? null : parseOkFilingDate(removalRaw);
    const lastName = clean(row[COL.lastName]);
    const candidateName = joinedCandidateName(
      clean(row[COL.firstName]),
      clean(row[COL.middleName]),
      lastName,
      clean(row[COL.suffix]),
    );
    const entityName = clean(row[COL.entityName]);
    const officeType = clean(row[COL.officeType]);
    const officeDescription = clean(row[COL.officeDescription]);
    if (
      filingDate === null ||
      (removalRaw !== '' && removalDate === null) ||
      candidateName === '' ||
      officeType === '' ||
      looksPersonal(candidateName) ||
      looksPersonal(entityName) ||
      looksPersonal(officeDescription)
    ) {
      errors += 1;
      continue;
    }
    out.push({
      filingCounty: clean(row[COL.filingCounty]),
      officeCode: clean(row[COL.officeCode]),
      filingDate,
      typeDescription: clean(row[COL.typeDescription]),
      officeType,
      officeDescription,
      entityName,
      removalDate,
      removalReason: clean(row[COL.removalReason]),
      candidateName,
      lastName,
      sourceUrl: clean(row[COL.url]) || OK_FILINGS_EXTRACT_URL,
    });
  }
  return { records: out, errors, empty: false };
}

/**
 * Pure: parses an Oklahoma filing extract (raw ZIP, raw CSV, or combined allow-listed CSV) into
 * `ParseResult`. Always leaves `party: null` so voter-registration party codes are never stored.
 */
export function parseOkFilings(raw: Uint8Array, parse: ParseContext): ParseResult {
  const { records, errors: parseErrors, empty } = parseAllowListedRows(raw);
  if (empty) {
    return { rows: [], errors: 0, partyLabels: [], statusLabels: [], listedEmpty: true };
  }

  let errors = parseErrors;
  let withheld = 0;
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];

  for (const rec of records) {
    const election = inferOkElection(rec.filingDate, rec.typeDescription, parse);
    if (election === null) {
      withheld += 1;
      continue;
    }

    const status = mapOkRemovalStatus(rec.removalDate ?? '', rec.removalReason);
    if (rec.removalReason !== '') {
      statusLabels.add(rec.removalReason);
    } else if (rec.removalDate !== null) {
      statusLabels.add('Removed');
    }

    const typeLabel = OK_OFFICE_TYPE_LABELS[rec.officeType.toUpperCase()] ?? rec.officeType;
    const officeText =
      rec.officeDescription !== '' ? `${typeLabel} - ${rec.officeDescription}` : typeLabel;
    const jurisdictionText =
      rec.entityName !== ''
        ? rec.entityName
        : rec.filingCounty !== '' && rec.filingCounty.toLowerCase() !== 'state'
          ? `${rec.filingCounty} County`
          : 'Oklahoma';

    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, 'last_first'),
      office_text: officeText,
      district_text: rec.officeDescription !== '' ? rec.officeDescription : rec.officeCode || null,
      jurisdiction_text: jurisdictionText,
      // Voter-registration party codes (`polit_aff_desc`) are never stored.
      party: null,
      filed_on: rec.filingDate,
      status,
      election_date: election.date,
      source_url: OK_FILINGS_EXTRACT_URL,
    };

    const key = filingKey({
      state: OK_FILINGS_STATE,
      source: OK_FILINGS_SOURCE_ID,
      electionDate: row.election_date,
      officeText: `${jurisdictionText} ${row.office_text}`,
      rawName: row.name,
    });
    const entry: ParsedFiling = {
      row,
      electionKind: election.kind,
      officeHint: null,
      facts: [],
    };
    const serialized = JSON.stringify(entry);
    const existing = seen.get(key);
    if (existing !== undefined) {
      if (existing !== serialized) {
        errors += 1;
      }
      continue;
    }
    seen.set(key, serialized);
    rows.push(entry);
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(byteOrder),
    ...(withheld > 0 ? { withheld } : {}),
  };
}

/** One unopposed Oklahoma local, county, or legislative official elected without a ballot. */
export type OkUnopposedOfficial = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: string;
  readonly officeLabel: string;
  readonly officeDescription: string;
  readonly officeCode: string;
  readonly seats: number;
  readonly candidateName: string;
  readonly filingDate: string;
  readonly unexpired: boolean;
  /** `seated` for currently active terms, `pending_future` for recent filings awaiting seating date. */
  readonly seatingStatus: 'seated' | 'pending_future';
  /** Known statutory vote day (`YYYY-MM-DD`) when fixed by law or backed by ballot/declaration evidence; null otherwise. */
  readonly electionDate: string | null;
  /** Known statutory seating/term-start date (`YYYY-MM-DD`) when fixed by law or backed by declaration/certificate evidence; null otherwise. */
  readonly expectedSeatingDate: string | null;
  /** Optional term length in years derived from two or more regular filing windows of the same seat. */
  readonly inferredTermYears?: number;
};

/** Prior sole filer held because another person filed for the unexpired remainder of the same term. */
export type OkHeldReplacedOfficial = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: string;
  readonly officeLabel: string;
  readonly officeDescription: string;
  readonly officeCode: string;
  readonly priorCandidateName: string;
  readonly priorFilingDate: string;
  readonly unexpiredFilingDate: string;
  readonly unexpiredFilers: readonly string[];
  readonly primaryElectionDate: string | null;
  readonly generalElectionDate: string | null;
  readonly reason: 'unexpired_term_replacement_filed';
};

/** Chair with an active upcoming filing for the unexpired remainder of a running term by a different person. */
export type OkReplacedChair = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: string;
  readonly officeDescription: string;
  readonly officeCode: string;
  readonly priorFilingDate: string | null;
  readonly priorFilersCount: number;
  readonly unexpiredFilingDate: string;
  readonly unexpiredFilers: readonly string[];
  readonly primaryElectionDate: string | null;
  readonly generalElectionDate: string | null;
};

/** Summary of unopposed vs contested Oklahoma local contests extracted from the filing zip. */
export type OkUnopposedExtraction = {
  readonly officials: readonly OkUnopposedOfficial[];
  readonly pendingOfficials: readonly OkUnopposedOfficial[];
  readonly heldReplacedOfficials: readonly OkHeldReplacedOfficial[];
  readonly replacedChairs: readonly OkReplacedChair[];
  readonly contestedSeats: number;
  readonly contestedByType: Readonly<Record<string, number>>;
  readonly soleByType: Readonly<Record<string, number>>;
};

export type OkSchoolContestWindow = {
  readonly filingDate: string;
  readonly primaryElectionDate: string | null;
  readonly electionDate: string | null;
  readonly electionYear: number;
  readonly termEndDate: string | null;
  readonly unexpired: boolean;
  readonly officeCode: string;
  readonly filers: readonly string[];
  readonly contested: boolean;
};

/** Per-chair filing summary for an Oklahoma school board seat (`SBI`, `SBD`, or `TBD`). */
export type OkSchoolContest = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: 'SBI' | 'SBD' | 'TBD';
  readonly officeLabel: string;
  readonly seatLabel: string;
  readonly seatNumber: number | null;
  readonly officeCode: string;
  readonly termYears: number;
  readonly latestCompleted: OkSchoolContestWindow | null;
  readonly pendingRegular: OkSchoolContestWindow | null;
  readonly pendingUnexpired: OkSchoolContestWindow | null;
  /** True when a pending unexpired-term filing names a different person (different surname) for this chair. */
  readonly hasReplacedMember: boolean;
};

function normalizeOkSurname(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/,?\s+\b(?:Jr|Sr|II|III|IV|V)\.?$/iu, '')
    .toLowerCase()
    .replace(/[^a-z]/gu, '');
}

function cleanOkOfficeDescription(raw: string): string {
  return raw
    .replace(UNEXPIRED_SUFFIX, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/[-–—\s]+$/u, '')
    .trim();
}

function parseOkSchoolSeatNumber(cleanedDesc: string, officeCode: string): number | null {
  const fromDesc = SCHOOL_SEAT_NUMBER.exec(cleanedDesc);
  if (fromDesc?.[1] !== undefined) return Number(fromDesc[1]);
  const fromCode = NUMERIC_OFFICE_CODE.exec(clean(officeCode));
  if (fromCode?.[1] !== undefined) return Number(fromCode[1]);
  return null;
}

function canonicalDescKey(officeType: string, cleanedDesc: string, officeCode: string): string {
  if (officeType === 'BOT1B') return 'ATL';
  if (SCHOOL_OFFICE_TYPES.has(officeType)) {
    const seatNumber = parseOkSchoolSeatNumber(cleanedDesc, officeCode);
    if (seatNumber !== null) return `SEAT_${String(seatNumber)}`;
  }
  return cleanedDesc.toUpperCase();
}

function canonicalWindowOfficeCode(officeType: string, officeCode: string): string {
  const code = clean(officeCode).toUpperCase();
  if (officeType === 'BOT1B') return code;
  const numeric = NUMERIC_OFFICE_CODE.exec(code);
  return numeric?.[1] !== undefined ? numeric[1] : code;
}

function expectedSeatingDateForFiling(
  officeType: string,
  filingDate: string,
  unexpired = false,
): string | null {
  const ty = officeType.toUpperCase();
  const year = Number(filingDate.slice(0, 4));
  const month = Number(filingDate.slice(5, 7));

  if (ty === 'SEN' || ty === 'REP') {
    return okLegislatureTermStart(year);
  }
  if (OK_COUNTY_OFFICE_TYPES.has(ty)) {
    if (ty === 'CTREA' && !unexpired) {
      return okFirstMondayOfJuly(year + 1);
    }
    return okFirstMondayOfJanuary(year + 1);
  }
  // Never fabricate firstTuesdayOfApril(year + 1) as an election or seating date for Nov/Dec
  // filings without actual ballot, declaration, or certificate evidence.
  if (month >= 11) {
    return null;
  }
  if (month <= 2) {
    return firstTuesdayOfApril(year);
  }
  return addDays(filingDate, 60);
}

function electionDateForFiling(officeType: string, filingDate: string): string | null {
  const ty = officeType.toUpperCase();
  const year = Number(filingDate.slice(0, 4));
  const month = Number(filingDate.slice(5, 7));

  if (ty === 'SEN' || ty === 'REP' || OK_COUNTY_OFFICE_TYPES.has(ty)) {
    return novemberElectionDay(year);
  }
  if (month >= 11) {
    return null;
  }
  if (month <= 2) {
    return firstTuesdayOfApril(year);
  }
  return null;
}

function cycleYearForFiling(filingDate: string, expectedSeatingDate: string | null): number {
  if (expectedSeatingDate !== null) {
    return Number(expectedSeatingDate.slice(0, 4));
  }
  const year = Number(filingDate.slice(0, 4));
  const month = Number(filingDate.slice(5, 7));
  return month >= 11 ? year + 1 : year;
}

function termEndDateForWindow(
  officeType: string,
  filingDate: string,
  expectedSeatingDate: string | null,
  termYears: number,
  unexpired: boolean,
): string {
  const ty = officeType.toUpperCase();
  const seatingYear = cycleYearForFiling(filingDate, expectedSeatingDate);
  const wholeYears = Math.max(1, Math.floor(termYears));

  if (ty === 'SEN' || ty === 'REP') {
    return okLegislatureTermStart(seatingYear + wholeYears);
  }
  if (OK_COUNTY_OFFICE_TYPES.has(ty)) {
    if (ty === 'CTREA' && !unexpired) {
      return okFirstMondayOfJuly(seatingYear + wholeYears);
    }
    return okFirstMondayOfJanuary(seatingYear + wholeYears);
  }
  const anchor = expectedSeatingDate ?? firstTuesdayOfApril(seatingYear);
  if (ty === 'FBD') {
    return addDays(anchor, Math.round(termYears * 365.25));
  }
  if (SCHOOL_OFFICE_TYPES.has(ty) || ty === 'COUN' || ty === 'MAY' || ty.startsWith('BOT')) {
    return firstTuesdayOfApril(seatingYear + wholeYears);
  }
  return addDays(anchor, Math.round(termYears * 365.25));
}

function isPendingWindow(
  anchorDate: string,
  expectedSeatingDate: string | null,
  asOf: string,
  upcomingCutoffDate?: string,
): boolean {
  if (expectedSeatingDate !== null) {
    if (expectedSeatingDate > asOf) return true;
  } else {
    // For Nov/Dec filings without explicit ballot/declaration/certificate evidence, never treat
    // the upcoming spring cycle as already seated before the next year's April cycle boundary.
    const filingYear = Number(anchorDate.slice(0, 4));
    const filingMonth = Number(anchorDate.slice(5, 7));
    if (anchorDate > asOf) return true;
    if (filingMonth >= 11 && asOf < firstTuesdayOfApril(filingYear + 1)) return true;
  }
  if (upcomingCutoffDate !== undefined && anchorDate >= upcomingCutoffDate) return true;
  return false;
}

type OkFilingEntry = {
  readonly date: string;
  readonly day: number;
  readonly name: string;
  readonly surnameKey: string;
  readonly unexpired: boolean;
  readonly officeCode: string;
  readonly rawDescription: string;
};

type OkFilingWindow = {
  readonly anchorDay: number;
  readonly anchorDate: string;
  readonly electionDate: string | null;
  readonly expectedSeatingDate: string | null;
  readonly cycleYear: number;
  readonly primaryElectionDate: string | null;
  readonly pending: boolean;
  readonly unexpired: boolean;
  readonly officeCode: string;
  readonly canonicalCode: string;
  readonly entries: OkFilingEntry[];
};

type OkGroupedSeat = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: string;
  readonly descKey: string;
  readonly officeCodeKey: string;
  readonly entries: OkFilingEntry[];
};

const OK_FILING_CYCLE_CITATION: Citation = {
  citation: 'Oklahoma State Election Board candidate filing extract',
  sourceUrl: OK_FILINGS_EXTRACT_URL,
  quote: 'Regular municipal filing windows from the state candidate filing extract',
  validFrom: '2022-01-01',
  validTo: null,
};

function groupOkLocalFilings(
  records: readonly OkNormalizedRecord[],
  asOf: string,
  options: { readonly includeSenate?: boolean } = {},
): { readonly groups: readonly OkGroupedSeat[]; readonly asOfDay: number } {
  const asOfDay = toDayNumber(asOf);
  const groups = new Map<string, OkGroupedSeat>();

  for (const rec of records) {
    const ty = rec.officeType.toUpperCase();
    const isSenate = ty === 'SEN' && options.includeSenate === true;
    if (rec.removalDate !== null) continue;
    if (
      !isSenate &&
      (!(ty in OK_LOCAL_OFFICE_TERMS) || rec.filingCounty.toLowerCase() === 'state')
    ) {
      continue;
    }
    const unexpired = /\bunexpired\b/iu.test(rec.officeDescription);
    const cleanedDesc = cleanOkOfficeDescription(rec.officeDescription);
    const descKey = isSenate
      ? `SEN_${String(parseOkSchoolSeatNumber(cleanedDesc, rec.officeCode) ?? cleanedDesc.toUpperCase())}`
      : canonicalDescKey(ty, cleanedDesc, rec.officeCode);
    const countyKey = isSenate ? 'STATE' : rec.filingCounty.toUpperCase();
    const entityKey = isSenate ? 'OKLAHOMA STATE SENATE' : rec.entityName.toUpperCase();
    // City council filings can share one ward description across multiple office codes; include
    // the normalized office code in the group key so each council seat is tracked independently.
    const officeCodeKey = ty === 'COUN' ? canonicalWindowOfficeCode(ty, rec.officeCode) : '';
    const groupKey = `${countyKey}\u0000${entityKey}\u0000${ty}\u0000${descKey}\u0000${officeCodeKey}`;
    let group = groups.get(groupKey);
    if (group === undefined) {
      group = {
        filingCounty: isSenate ? 'State' : rec.filingCounty,
        entityName: isSenate ? 'Oklahoma State Senate' : rec.entityName,
        officeType: ty,
        descKey,
        officeCodeKey,
        entries: [],
      };
      groups.set(groupKey, group);
    }
    group.entries.push({
      date: rec.filingDate,
      day: toDayNumber(rec.filingDate),
      name: rec.candidateName,
      surnameKey: normalizeOkSurname(rec.lastName),
      unexpired,
      officeCode: rec.officeCode,
      rawDescription: cleanedDesc,
    });
  }

  return { groups: [...groups.values()], asOfDay };
}

function inferRegularTermYearsFromWindows(
  officeType: string,
  windows: readonly { readonly cycleYear: number; readonly unexpired: boolean }[],
): number | null {
  if (officeType !== 'COUN' && officeType !== 'MAY') return null;
  const years = windows
    .filter((w) => !w.unexpired)
    .map((w) => w.cycleYear)
    .filter((y) => Number.isInteger(y));
  const derived = cycleFromRegularYears({
    years,
    citation: OK_FILING_CYCLE_CITATION,
    minEvery: 2,
    maxEvery: 4,
  });
  return derived?.every ?? null;
}

function clusterSeatWindows(
  group: OkGroupedSeat,
  asOf: string,
  _asOfDay: number,
  upcomingCutoffDate?: string,
): { readonly windows: readonly OkFilingWindow[]; readonly inferredTermYears: number | null } {
  const defaultTermYears = group.officeType === 'SEN' ? 4 : OK_LOCAL_OFFICE_TERMS[group.officeType];
  if (defaultTermYears === undefined) {
    return { windows: [], inferredTermYears: null };
  }

  const sorted = [...group.entries].sort((a, b) => a.day - b.day || byteOrder(a.name, b.name));
  const rawWindows: {
    anchorDay: number;
    anchorDate: string;
    unexpired: boolean;
    officeCode: string;
    canonicalCode: string;
    entries: OkFilingEntry[];
  }[] = [];

  for (const entry of sorted) {
    const canonicalCode = canonicalWindowOfficeCode(group.officeType, entry.officeCode);
    const match = rawWindows.find(
      (w) =>
        w.unexpired === entry.unexpired &&
        w.canonicalCode === canonicalCode &&
        Math.abs(w.anchorDay - entry.day) <= 25,
    );
    if (match !== undefined) {
      match.entries.push(entry);
    } else {
      rawWindows.push({
        anchorDay: entry.day,
        anchorDate: entry.date,
        unexpired: entry.unexpired,
        officeCode: entry.officeCode,
        canonicalCode,
        entries: [entry],
      });
    }
  }

  const annotated: OkFilingWindow[] = rawWindows.map((w) => {
    const expectedSeatingDate = expectedSeatingDateForFiling(
      group.officeType,
      w.anchorDate,
      w.unexpired,
    );
    const electionDate = electionDateForFiling(group.officeType, w.anchorDate);
    const cycleYear = cycleYearForFiling(w.anchorDate, expectedSeatingDate);
    const primaryElectionDate = okPrimaryElectionDateForFiling(group.officeType, w.anchorDate);
    return {
      ...w,
      electionDate,
      expectedSeatingDate,
      cycleYear,
      primaryElectionDate,
      pending: isPendingWindow(w.anchorDate, expectedSeatingDate, asOf, upcomingCutoffDate),
    };
  });

  const inferredTermYears = inferRegularTermYearsFromWindows(group.officeType, annotated);
  const effectiveTermYears = inferredTermYears ?? defaultTermYears;

  const active = annotated.filter((w) => {
    if (w.pending) return true;
    const endDate = termEndDateForWindow(
      group.officeType,
      w.anchorDate,
      w.expectedSeatingDate,
      effectiveTermYears,
      w.unexpired,
    );
    return asOf < endDate;
  });

  return { windows: active, inferredTermYears };
}

function distinctWindowEntries(win: OkFilingWindow): readonly OkFilingEntry[] {
  const distinct = new Map<string, OkFilingEntry>();
  for (const entry of win.entries) {
    const key = entry.name.toLowerCase();
    if (!distinct.has(key)) distinct.set(key, entry);
  }
  return [...distinct.values()];
}

function hasMatchingSurname(
  priorEntries: readonly OkFilingEntry[],
  unexpiredEntries: readonly OkFilingEntry[],
): boolean {
  const priorSurnames = new Set(
    priorEntries.map((e) => e.surnameKey).filter((surname) => surname !== ''),
  );
  if (priorSurnames.size === 0) return false;
  return unexpiredEntries.some(
    (entry) => entry.surnameKey !== '' && priorSurnames.has(entry.surnameKey),
  );
}

/**
 * Extracts Oklahoma local officials elected automatically without a ballot when active
 * non-removed filers do not exceed the contest's seat count (`BOT1B` multi-seat `3P` codes
 * supported). Separates currently seated officials from recent filings whose statutory seating
 * date is still in the future (26 O.S. § 13A-103 / 11 O.S. § 16-103), keeps the sitting full-term
 * incumbent when a regular renewal window opens, and holds a prior sole filer when another person
 * files for the unexpired remainder of the same running term (26 O.S. § 13A-110).
 */
export function extractOkUnopposedOfficials(
  raw: Uint8Array,
  options: {
    /** Reference date (`YYYY-MM-DD`) for term-window and future-seating checks. */
    readonly asOf: string;
    /** Optional cutoff (`YYYY-MM-DD`) treating filings on or after it as pending future winners. */
    readonly upcomingCutoffDate?: string;
    /** When true, also include State Senate (`SEN`) sole filers from state-level filings. */
    readonly includeSenate?: boolean;
  },
): OkUnopposedExtraction {
  const { records } = parseAllowListedRows(raw);
  const { groups, asOfDay } = groupOkLocalFilings(records, options.asOf, {
    ...(options.includeSenate === undefined ? {} : { includeSenate: options.includeSenate }),
  });

  const officials: OkUnopposedOfficial[] = [];
  const pendingOfficials: OkUnopposedOfficial[] = [];
  const heldReplacedOfficials: OkHeldReplacedOfficial[] = [];
  const replacedChairs: OkReplacedChair[] = [];
  const soleByType: Record<string, number> = {};
  const contestedByType: Record<string, number> = {};
  let contestedSeats = 0;

  for (const group of groups) {
    const { windows: activeWindows, inferredTermYears } = clusterSeatWindows(
      group,
      options.asOf,
      asOfDay,
      options.upcomingCutoffDate,
    );
    if (activeWindows.length === 0) continue;

    const officeLabel = OK_OFFICE_TYPE_LABELS[group.officeType] ?? group.officeType;

    if (group.officeType === 'BOT1B') {
      for (const win of activeWindows) {
        const seats = okSeatsFromOfficeCode(group.officeType, win.officeCode);
        const distinct = distinctWindowEntries(win);
        if (distinct.length <= seats) {
          for (const entry of distinct) {
            const item: OkUnopposedOfficial = {
              filingCounty: group.filingCounty,
              entityName: group.entityName,
              officeType: group.officeType,
              officeLabel,
              officeDescription: entry.rawDescription,
              officeCode: win.officeCode,
              seats,
              candidateName: entry.name,
              filingDate: entry.date,
              unexpired: win.unexpired,
              seatingStatus: win.pending ? 'pending_future' : 'seated',
              electionDate: win.electionDate,
              expectedSeatingDate: win.expectedSeatingDate,
            };
            if (win.pending) {
              pendingOfficials.push(item);
            } else {
              officials.push(item);
              soleByType[group.officeType] = (soleByType[group.officeType] ?? 0) + 1;
            }
          }
        } else {
          contestedSeats += seats;
          contestedByType[group.officeType] = (contestedByType[group.officeType] ?? 0) + seats;
        }
      }
      continue;
    }

    // Fire protection district boards print one shared office description across all three
    // staggered annual seats; retain up to three completed yearly windows rather than one.
    if (group.officeType === 'FBD') {
      const completedByYear = new Map<string, OkFilingWindow>();
      for (const win of activeWindows) {
        if (win.pending) continue;
        const yearKey = String(win.cycleYear);
        completedByYear.set(yearKey, win);
      }
      const recentThree = [...completedByYear.entries()]
        .sort(([a], [b]) => byteOrder(a, b))
        .slice(-3)
        .map(([, win]) => win);

      for (const win of recentThree) {
        const seats = okSeatsFromOfficeCode(group.officeType, win.officeCode);
        const distinct = distinctWindowEntries(win);
        if (distinct.length <= seats) {
          for (const entry of distinct) {
            officials.push({
              filingCounty: group.filingCounty,
              entityName: group.entityName,
              officeType: group.officeType,
              officeLabel,
              officeDescription: entry.rawDescription,
              officeCode: win.officeCode,
              seats,
              candidateName: entry.name,
              filingDate: entry.date,
              unexpired: win.unexpired,
              seatingStatus: 'seated',
              electionDate: win.electionDate,
              expectedSeatingDate: win.expectedSeatingDate,
            });
            soleByType[group.officeType] = (soleByType[group.officeType] ?? 0) + 1;
          }
        } else {
          contestedSeats += seats;
          contestedByType[group.officeType] = (contestedByType[group.officeType] ?? 0) + seats;
        }
      }

      for (const win of activeWindows.filter((w) => w.pending)) {
        const seats = okSeatsFromOfficeCode(group.officeType, win.officeCode);
        const distinct = distinctWindowEntries(win);
        if (distinct.length <= seats) {
          for (const entry of distinct) {
            pendingOfficials.push({
              filingCounty: group.filingCounty,
              entityName: group.entityName,
              officeType: group.officeType,
              officeLabel,
              officeDescription: entry.rawDescription,
              officeCode: win.officeCode,
              seats,
              candidateName: entry.name,
              filingDate: entry.date,
              unexpired: win.unexpired,
              seatingStatus: 'pending_future',
              electionDate: win.electionDate,
              expectedSeatingDate: win.expectedSeatingDate,
            });
          }
        } else {
          contestedSeats += seats;
          contestedByType[group.officeType] = (contestedByType[group.officeType] ?? 0) + seats;
        }
      }
      continue;
    }

    const completedWindows = activeWindows.filter((w) => !w.pending);
    const pendingWindows = activeWindows.filter((w) => w.pending);
    const latestCompleted = completedWindows.at(-1) ?? null;
    const latestPendingUnexpired = [...pendingWindows].reverse().find((w) => w.unexpired) ?? null;
    const latestPendingRegular = [...pendingWindows].reverse().find((w) => !w.unexpired) ?? null;

    let priorHeldForReplacement = false;
    if (
      latestPendingUnexpired !== null &&
      (latestCompleted === null || latestPendingUnexpired.anchorDay > latestCompleted.anchorDay)
    ) {
      const unexpiredDistinct = distinctWindowEntries(latestPendingUnexpired);
      const priorDistinct = latestCompleted === null ? [] : distinctWindowEntries(latestCompleted);
      const sameSurname =
        latestCompleted !== null && hasMatchingSurname(priorDistinct, unexpiredDistinct);

      if (!sameSurname && unexpiredDistinct.length > 0) {
        const refEntry = unexpiredDistinct[0];
        if (refEntry !== undefined) {
          replacedChairs.push({
            filingCounty: group.filingCounty,
            entityName: group.entityName,
            officeType: group.officeType,
            officeDescription: refEntry.rawDescription,
            officeCode: latestPendingUnexpired.officeCode,
            priorFilingDate: latestCompleted?.anchorDate ?? null,
            priorFilersCount: priorDistinct.length,
            unexpiredFilingDate: latestPendingUnexpired.anchorDate,
            unexpiredFilers: unexpiredDistinct.map((e) => e.name),
            primaryElectionDate: latestPendingUnexpired.primaryElectionDate,
            generalElectionDate: latestPendingUnexpired.expectedSeatingDate,
          });
        }
        if (
          latestCompleted !== null &&
          priorDistinct.length === 1 &&
          priorDistinct[0] !== undefined
        ) {
          priorHeldForReplacement = true;
          const prior = priorDistinct[0];
          heldReplacedOfficials.push({
            filingCounty: group.filingCounty,
            entityName: group.entityName,
            officeType: group.officeType,
            officeLabel,
            officeDescription: prior.rawDescription,
            officeCode: latestCompleted.officeCode,
            priorCandidateName: prior.name,
            priorFilingDate: prior.date,
            unexpiredFilingDate: latestPendingUnexpired.anchorDate,
            unexpiredFilers: unexpiredDistinct.map((e) => e.name),
            primaryElectionDate: latestPendingUnexpired.primaryElectionDate,
            generalElectionDate: latestPendingUnexpired.expectedSeatingDate,
            reason: 'unexpired_term_replacement_filed',
          });
        }
      }
    }

    // Emit the currently seated sole filer from the latest completed window unless held by a
    // mid-term unexpired-term replacement filing.
    if (latestCompleted !== null && !priorHeldForReplacement) {
      const seats = okSeatsFromOfficeCode(group.officeType, latestCompleted.officeCode);
      const distinct = distinctWindowEntries(latestCompleted);
      if (distinct.length <= seats) {
        for (const entry of distinct) {
          officials.push({
            filingCounty: group.filingCounty,
            entityName: group.entityName,
            officeType: group.officeType,
            officeLabel,
            officeDescription: entry.rawDescription,
            officeCode: latestCompleted.officeCode,
            seats,
            candidateName: entry.name,
            filingDate: entry.date,
            unexpired: latestCompleted.unexpired,
            seatingStatus: 'seated',
            electionDate: latestCompleted.electionDate,
            expectedSeatingDate: latestCompleted.expectedSeatingDate,
            ...(inferredTermYears === null ? {} : { inferredTermYears }),
          });
          soleByType[group.officeType] = (soleByType[group.officeType] ?? 0) + 1;
        }
      } else {
        contestedSeats += seats;
        contestedByType[group.officeType] = (contestedByType[group.officeType] ?? 0) + seats;
      }
    }

    // Emit pending future-seated filers (regular renewal and/or unexpired remainder) without ever
    // seating them ahead of their statutory seating date.
    for (const pendingWin of [latestPendingRegular, latestPendingUnexpired]) {
      if (pendingWin === null) continue;
      const seats = okSeatsFromOfficeCode(group.officeType, pendingWin.officeCode);
      const distinct = distinctWindowEntries(pendingWin);
      if (distinct.length <= seats) {
        for (const entry of distinct) {
          pendingOfficials.push({
            filingCounty: group.filingCounty,
            entityName: group.entityName,
            officeType: group.officeType,
            officeLabel,
            officeDescription: entry.rawDescription,
            officeCode: pendingWin.officeCode,
            seats,
            candidateName: entry.name,
            filingDate: entry.date,
            unexpired: pendingWin.unexpired,
            seatingStatus: 'pending_future',
            electionDate: pendingWin.electionDate,
            expectedSeatingDate: pendingWin.expectedSeatingDate,
            ...(inferredTermYears === null ? {} : { inferredTermYears }),
          });
        }
      } else {
        contestedSeats += seats;
        contestedByType[group.officeType] = (contestedByType[group.officeType] ?? 0) + seats;
      }
    }
  }

  return {
    officials,
    pendingOfficials,
    heldReplacedOfficials,
    replacedChairs,
    contestedSeats,
    contestedByType,
    soleByType,
  };
}

/**
 * Extracts State Senate (`SEN`) sole filers from the Oklahoma filing extract (26 O.S. § 6-102).
 * Handles unexpired terms (such as Senate District 17) and seats members from the 15th day after
 * the general election (Okla. Const. art. V, § 9A) without requesting any blocked Senate host.
 */
export function extractOkSenateUnopposed(
  raw: Uint8Array,
  options: { readonly asOf: string; readonly upcomingCutoffDate?: string },
): readonly OkUnopposedOfficial[] {
  const extracted = extractOkUnopposedOfficials(raw, {
    ...options,
    includeSenate: true,
  });
  return extracted.officials.filter((o) => o.officeType === 'SEN');
}

export type OkCouncilSeatCycle = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: 'COUN' | 'MAY';
  readonly officeDescription: string;
  readonly officeCode: string;
  readonly regularYears: readonly number[];
  readonly cycle: KeyCycleLike | null;
  readonly nextElectionYear: number | null;
  readonly nextPrimaryDate: string | null;
  readonly nextElectionDate: string | null;
  readonly skippedOneYearGap: boolean;
};

export type OkCouncilBoardCycleSummary = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly datedSeats: number;
  readonly earliestNextElectionYear: number | null;
  readonly earliestNextElectionDate: string | null;
};

export type OkCouncilCyclesExtraction = {
  readonly seats: readonly OkCouncilSeatCycle[];
  readonly boards: readonly OkCouncilBoardCycleSummary[];
};

/**
 * Dates Oklahoma city council (`COUN`) and mayor (`MAY`) seats from their own regular filing
 * windows (default since 2022) using `cycleFromRegularYears` and `earliestCycleYear`:
 * - Two regular windows 2–4 years apart yield the term length and next election year/date.
 * - Any seat showing a 1-year gap between regular filings is excluded (unmarked unexpired seat).
 * - A December filing window yields the upcoming February primary and April general dates even
 *   before a second historical window is present.
 * - Unsized multi-seat boards take the earliest upcoming election date across their dated seats.
 */
export function extractOkCouncilCycles(
  raw: Uint8Array,
  options: {
    readonly asOf: string;
    readonly minYear?: number;
  },
): OkCouncilCyclesExtraction {
  const minYear = options.minYear ?? 2022;
  const fromYear = Number(options.asOf.slice(0, 4));
  const { records } = parseAllowListedRows(raw);
  const { groups } = groupOkLocalFilings(records, options.asOf);
  const seats: OkCouncilSeatCycle[] = [];
  const boardMap = new Map<
    string,
    {
      readonly filingCounty: string;
      readonly entityName: string;
      readonly cycles: KeyCycleLike[];
      readonly directDates: string[];
    }
  >();

  for (const group of groups) {
    if (group.officeType !== 'COUN' && group.officeType !== 'MAY') continue;
    const regularEntries = group.entries.filter((e) => !e.unexpired);
    if (regularEntries.length === 0) continue;

    // Cluster regular entries into filing windows within 25 days.
    const sorted = [...regularEntries].sort((a, b) => a.day - b.day || byteOrder(a.name, b.name));
    const windows: { anchorDay: number; anchorDate: string; entries: OkFilingEntry[] }[] = [];
    for (const entry of sorted) {
      const match = windows.find((w) => Math.abs(w.anchorDay - entry.day) <= 25);
      if (match !== undefined) {
        match.entries.push(entry);
      } else {
        windows.push({ anchorDay: entry.day, anchorDate: entry.date, entries: [entry] });
      }
    }

    const windowMeta = windows
      .map((w) => {
        const generalDate = expectedSeatingDateForFiling(group.officeType, w.anchorDate, false);
        const primaryDate = okPrimaryElectionDateForFiling(group.officeType, w.anchorDate);
        const electionYear = cycleYearForFiling(w.anchorDate, generalDate);
        return {
          anchorDate: w.anchorDate,
          generalDate,
          primaryDate,
          electionYear,
          filers: new Set(w.entries.map((e) => e.name.toLowerCase())).size,
        };
      })
      .filter((w) => w.electionYear >= minYear);
    if (windowMeta.length === 0) continue;

    const regularYears = [...new Set(windowMeta.map((w) => w.electionYear))].sort((a, b) => a - b);
    let skippedOneYearGap = false;
    for (let i = 1; i < regularYears.length; i += 1) {
      if ((regularYears[i] ?? 0) - (regularYears[i - 1] ?? 0) === 1) {
        skippedOneYearGap = true;
        break;
      }
    }

    const cycle = skippedOneYearGap
      ? null
      : cycleFromRegularYears({
          years: regularYears,
          citation: OK_FILING_CYCLE_CITATION,
          minEvery: 2,
          maxEvery: 4,
        });

    const upcomingPending = windowMeta
      .filter(
        (w) =>
          (w.generalDate !== null && w.generalDate >= options.asOf) ||
          (w.primaryDate !== null && w.primaryDate >= options.asOf),
      )
      .sort((a, b) =>
        byteOrder(
          a.generalDate ?? a.primaryDate ?? a.anchorDate,
          b.generalDate ?? b.primaryDate ?? b.anchorDate,
        ),
      )[0];

    let nextElectionYear: number | null = null;
    let nextPrimaryDate: string | null = null;
    let nextElectionDate: string | null = null;

    if (upcomingPending !== undefined) {
      nextElectionYear = upcomingPending.electionYear;
      nextPrimaryDate = upcomingPending.primaryDate;
      nextElectionDate = upcomingPending.generalDate;
    } else if (cycle !== null) {
      const projected = nextCycleYear(cycle, fromYear);
      if (projected !== null) {
        const candidateDate = firstTuesdayOfApril(projected);
        const finalYear =
          candidateDate >= options.asOf ? projected : nextCycleYear(cycle, projected + 1);
        if (finalYear !== null) {
          nextElectionYear = finalYear;
          nextElectionDate = firstTuesdayOfApril(finalYear);
        }
      }
    }

    const sample = regularEntries[0];
    seats.push({
      filingCounty: group.filingCounty,
      entityName: group.entityName,
      officeType: group.officeType,
      officeDescription: sample?.rawDescription ?? group.descKey,
      officeCode: sample?.officeCode ?? group.officeCodeKey,
      regularYears,
      cycle,
      nextElectionYear,
      nextPrimaryDate,
      nextElectionDate,
      skippedOneYearGap,
    });

    if (group.officeType === 'COUN' && (cycle !== null || nextElectionDate !== null)) {
      const bKey = `${group.filingCounty.toUpperCase()}\u0000${group.entityName.toUpperCase()}`;
      let board = boardMap.get(bKey);
      if (board === undefined) {
        board = {
          filingCounty: group.filingCounty,
          entityName: group.entityName,
          cycles: [],
          directDates: [],
        };
        boardMap.set(bKey, board);
      }
      if (cycle !== null) board.cycles.push(cycle);
      if (nextElectionDate !== null) board.directDates.push(nextElectionDate);
    }
  }

  const boards: OkCouncilBoardCycleSummary[] = [...boardMap.values()]
    .map((b) => {
      const fromCyclesYear = earliestCycleYear(b.cycles, fromYear);
      const candidateDates = [...b.directDates];
      if (fromCyclesYear !== null) {
        const d = firstTuesdayOfApril(fromCyclesYear);
        if (d >= options.asOf) {
          candidateDates.push(d);
        } else {
          const nextY = earliestCycleYear(b.cycles, fromCyclesYear + 1);
          if (nextY !== null) candidateDates.push(firstTuesdayOfApril(nextY));
        }
      }
      candidateDates.sort(byteOrder);
      const earliestDate = candidateDates[0] ?? null;
      return {
        filingCounty: b.filingCounty,
        entityName: b.entityName,
        datedSeats: Math.max(b.cycles.length, b.directDates.length),
        earliestNextElectionYear: earliestDate === null ? null : Number(earliestDate.slice(0, 4)),
        earliestNextElectionDate: earliestDate,
      };
    })
    .sort(
      (a, b) =>
        byteOrder(a.filingCounty.toLowerCase(), b.filingCounty.toLowerCase()) ||
        byteOrder(a.entityName.toLowerCase(), b.entityName.toLowerCase()),
    );

  seats.sort(
    (a, b) =>
      byteOrder(a.filingCounty.toLowerCase(), b.filingCounty.toLowerCase()) ||
      byteOrder(a.entityName.toLowerCase(), b.entityName.toLowerCase()) ||
      byteOrder(a.officeCode, b.officeCode) ||
      byteOrder(a.officeDescription, b.officeDescription),
  );

  return { seats, boards };
}

/**
 * Extracts per-chair Oklahoma school board contest histories (`SBI`, `SBD`, `TBD`) grouped by
 * `(county, district, officeType, seat)` for joining with public district board pages.
 */
export function extractOkSchoolContests(
  raw: Uint8Array,
  options: {
    readonly asOf: string;
    readonly upcomingCutoffDate?: string;
  },
): readonly OkSchoolContest[] {
  const { records } = parseAllowListedRows(raw);
  const { groups, asOfDay } = groupOkLocalFilings(records, options.asOf);
  const contests: OkSchoolContest[] = [];

  for (const group of groups) {
    if (group.officeType !== 'SBI' && group.officeType !== 'SBD' && group.officeType !== 'TBD') {
      continue;
    }
    const { windows: activeWindows } = clusterSeatWindows(
      group,
      options.asOf,
      asOfDay,
      options.upcomingCutoffDate,
    );
    if (activeWindows.length === 0) continue;

    const termYears = group.officeType === 'SBD' ? 3 : group.officeType === 'TBD' ? 7 : 5;
    const completedWindows = activeWindows.filter((w) => !w.pending);
    const pendingWindows = activeWindows.filter((w) => w.pending);
    const latestCompleted = completedWindows.at(-1) ?? null;
    const latestCompletedRegular =
      [...completedWindows].reverse().find((w) => !w.unexpired) ?? null;
    const latestPendingRegular = [...pendingWindows].reverse().find((w) => !w.unexpired) ?? null;
    const latestPendingUnexpired = [...pendingWindows].reverse().find((w) => w.unexpired) ?? null;

    const toContestWindow = (
      win: OkFilingWindow | null,
      regularAnchorYear: number | null,
    ): OkSchoolContestWindow | null => {
      if (win === null) return null;
      const distinct = distinctWindowEntries(win);
      if (distinct.length === 0) return null;
      const electionYear = win.cycleYear;
      let termEndDate: string | null = null;
      if (!win.unexpired) {
        termEndDate = firstTuesdayOfApril(electionYear + termYears);
      } else if (regularAnchorYear !== null) {
        termEndDate = firstTuesdayOfApril(regularAnchorYear + termYears);
      }
      return {
        filingDate: win.anchorDate,
        primaryElectionDate: win.primaryElectionDate,
        electionDate: win.electionDate,
        electionYear,
        termEndDate,
        unexpired: win.unexpired,
        officeCode: win.officeCode,
        filers: distinct.map((e) => e.name),
        contested: distinct.length > 1,
      };
    };

    const regularAnchorYear =
      latestCompletedRegular !== null ? latestCompletedRegular.cycleYear : null;

    const completedSummary = toContestWindow(latestCompleted, regularAnchorYear);
    const pendingRegularSummary = toContestWindow(latestPendingRegular, null);
    const pendingUnexpiredSummary = toContestWindow(latestPendingUnexpired, regularAnchorYear);

    const hasReplacedMember =
      latestPendingUnexpired !== null &&
      (latestCompleted === null || latestPendingUnexpired.anchorDay > latestCompleted.anchorDay) &&
      (latestCompleted === null ||
        !hasMatchingSurname(
          distinctWindowEntries(latestCompleted),
          distinctWindowEntries(latestPendingUnexpired),
        ));

    const sampleEntry =
      latestCompleted?.entries[0] ??
      latestPendingUnexpired?.entries[0] ??
      latestPendingRegular?.entries[0];
    const seatLabel =
      sampleEntry?.rawDescription || `Office No. ${group.descKey.replace(/^SEAT_/u, '')}`;
    const seatNumber = parseOkSchoolSeatNumber(seatLabel, sampleEntry?.officeCode ?? '');

    contests.push({
      filingCounty: group.filingCounty,
      entityName: group.entityName,
      officeType: group.officeType,
      officeLabel: OK_OFFICE_TYPE_LABELS[group.officeType] ?? group.officeType,
      seatLabel,
      seatNumber,
      officeCode: sampleEntry?.officeCode ?? '',
      termYears,
      latestCompleted: completedSummary,
      pendingRegular: pendingRegularSummary,
      pendingUnexpired: pendingUnexpiredSummary,
      hasReplacedMember,
    });
  }

  return contests.sort(
    (a, b) =>
      byteOrder(a.filingCounty.toLowerCase(), b.filingCounty.toLowerCase()) ||
      byteOrder(a.entityName.toLowerCase(), b.entityName.toLowerCase()) ||
      (a.seatNumber ?? 99) - (b.seatNumber ?? 99) ||
      byteOrder(a.seatLabel, b.seatLabel),
  );
}

/** Injectable cookie-preserving plain HTTP session for Oklahoma's two-step extract download. */
export type OkFilingsSession = {
  readonly downloadExtractZip: (input: {
    readonly viewUrl: string;
    readonly extractUrl: string;
  }) => Promise<Uint8Array>;
};

export type OkFilingsFetchDeps = {
  readonly session?: OkFilingsSession;
  /** Optional shared `Fetcher` override for unit tests; defaults to `ctx.run.fetcher`. */
  readonly fetcher?: Pick<Fetcher, 'stream'>;
  /** Number of days back from today to request in `/ViewCandidates/<range>/99/all` (default 45). */
  readonly lookbackDays?: number;
};

/** Extracts `name=value` cookie pairs from `Set-Cookie` headers without persisting or logging them. */
export function extractSessionCookies(input: Headers | readonly string[]): string {
  let raw: readonly string[];
  if (input instanceof Headers) {
    raw =
      typeof input.getSetCookie === 'function'
        ? input.getSetCookie()
        : (input.get('set-cookie')?.split(/,(?=\s*[^;=,\s]+=)/u) ?? []);
  } else {
    raw = input;
  }
  const pairs: string[] = [];
  for (const header of raw) {
    const first = header.split(';', 1)[0]?.trim() ?? '';
    if (first !== '' && first.includes('=')) {
      pairs.push(first);
    }
  }
  return pairs.join('; ');
}

function mapFetcherFailure(
  label: string,
  result:
    | { readonly kind: 'challenge'; readonly status: number }
    | { readonly kind: 'disallowed'; readonly reason: string }
    | { readonly kind: 'not_modified' }
    | { readonly kind: 'error'; readonly status: number | null; readonly reason: string },
): Error {
  if (result.kind === 'challenge') {
    return new FilingFetchError('challenge', `${label} returned http_${String(result.status)}`);
  }
  if (result.kind === 'disallowed') {
    return new FilingFetchError('disallowed', `${label} disallowed (${result.reason})`);
  }
  if (result.kind === 'error' && result.reason === 'too_large') {
    return new FilingFormatError('Oklahoma extract zip exceeds maximum size');
  }
  const detail =
    result.kind === 'error'
      ? result.status !== null
        ? `http_${String(result.status)}`
        : result.reason
      : 'not_modified';
  return new FilingFetchError('fetch_failed', `${label} returned ${detail}`);
}

/**
 * Default in-memory cookie-preserving HTTP session for `filings.okelections.gov` built on the
 * shared pipeline fetcher (preserving brand User-Agent, rate limits, host registry, and policy
 * guards): opens `/ViewCandidates/<range>/99/all` via `stream()`, captures its ephemeral session
 * cookie in memory, and sends it to `/Home/GetExtractWithOffice/EAC/all` via `sessionCookie`.
 * Cookies are never logged or written to disk.
 */
export function createOkFilingsCookieSession(fetcher: Pick<Fetcher, 'stream'>): OkFilingsSession {
  return {
    async downloadExtractZip({ viewUrl, extractUrl }): Promise<Uint8Array> {
      let cookieHeader = '';
      const viewRes = await fetcher.stream(
        {
          url: viewUrl,
          class: 'adapter',
          method: 'GET',
          state: OK_FILINGS_STATE,
          transientStream: true,
          maxBytes: 5_000_000,
          headers: {
            Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          },
        },
        (body, meta) => {
          cookieHeader = extractSessionCookies(meta.setCookies ?? []);
          body.resume();
          return Promise.resolve('abort');
        },
      );
      if (viewRes.kind !== 'streamed') {
        throw mapFetcherFailure('view page', viewRes);
      }

      const extractRes = await readInMemory(
        fetcher,
        {
          url: extractUrl,
          class: 'adapter',
          method: 'GET',
          state: OK_FILINGS_STATE,
          transientStream: true,
          headers: {
            Accept: 'application/zip,text/csv,application/octet-stream,*/*;q=0.8',
            Referer: viewUrl,
          },
          ...(cookieHeader !== '' ? { sessionCookie: cookieHeader } : {}),
        },
        OK_ZIP_MAX_BYTES,
      );
      if (extractRes.kind !== 'read') {
        throw mapFetcherFailure('extract zip', extractRes);
      }
      if (extractRes.bytes.byteLength > OK_ZIP_MAX_BYTES) {
        throw new FilingFormatError('Oklahoma extract zip exceeds maximum size');
      }
      return extractRes.bytes;
    },
  };
}

/**
 * Fetches Oklahoma's candidate filing extract ZIP through the shared fetcher: opens the date-range
 * page to obtain ephemeral session cookies, downloads `/Home/GetExtractWithOffice/EAC/all`, strips
 * all PII and voter-registration party codes in memory, and writes the allow-listed combined
 * snapshot.
 */
export async function fetchOkFilings(
  ctx: AdapterContext,
  deps: OkFilingsFetchDeps = {},
): Promise<RawSnapshot> {
  const lookbackDays = deps.lookbackDays ?? 45;
  const fromDate = addDays(ctx.run.today, -lookbackDays);
  const viewUrl = okViewCandidatesUrl(fromDate, ctx.run.today);

  const session = deps.session ?? createOkFilingsCookieSession(deps.fetcher ?? ctx.run.fetcher);

  let zipBytes: Uint8Array;
  try {
    zipBytes = await session.downloadExtractZip({
      viewUrl,
      extractUrl: OK_FILINGS_EXTRACT_URL,
    });
  } catch (error) {
    if (error instanceof FilingFetchError || error instanceof FilingFormatError) throw error;
    throw new FilingFetchError(
      'fetch_failed',
      error instanceof Error ? error.message : 'Oklahoma extract download failed',
    );
  }

  const combined = combineOkFilingsParts([
    {
      url: OK_FILINGS_EXTRACT_URL,
      label: `${fromDate}..${ctx.run.today}`,
      fetchedAt: ctx.run.now.toISOString(),
      body: zipBytes,
    },
  ]);

  return putRawSnapshot(ctx.run.bucket, {
    state: OK_FILINGS_STATE,
    source: OK_FILINGS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: combined,
    url: OK_FILINGS_EXTRACT_URL,
    status: 200,
    parts: [OK_FILINGS_EXTRACT_URL],
  });
}

/** Creates the Oklahoma candidate filing extract adapter with optional custom session/lookback. */
export function createOkFilings(deps: OkFilingsFetchDeps = {}): FilingAdapter & MultiPartSource {
  return {
    id: OK_FILINGS_SOURCE_ID,
    state: OK_FILINGS_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchOkFilings(ctx, deps),
    parse: parseOkFilings,
    combineParts: combineOkFilingsParts,
  };
}

/** Oklahoma candidate filing extract adapter (`filings.okelections.gov` ZIP CSV). */
export const okFilings: FilingAdapter & MultiPartSource = createOkFilings();
