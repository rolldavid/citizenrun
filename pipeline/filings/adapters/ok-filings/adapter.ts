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
import { inflateRawSync } from 'node:zlib';
import { parse as parseCsv } from 'csv-parse/sync';
import { addDays, toDayNumber } from '@citizenrun/rules';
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

/** Statutory term lengths (years) for Oklahoma local office types eligible for unopposed election. */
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
});

/** Human-readable office labels for Oklahoma local `office_type` codes. */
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
});

const BOM = '\uFEFF';
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const SLASH_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T|\s|$)/u;
const MULTI_SEAT_CODE = /^0?([1-9])P$/iu;
const UNEXPIRED_SUFFIX = /\s*\(Unexpired\)/giu;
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
    const candidateName = joinedCandidateName(
      clean(row[COL.firstName]),
      clean(row[COL.middleName]),
      clean(row[COL.lastName]),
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

/** One unopposed Oklahoma local official elected without a ballot. */
export type OkUnopposedOfficial = {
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
  readonly expectedSeatingDate: string;
};

/** Summary of unopposed vs contested Oklahoma local contests extracted from the filing zip. */
export type OkUnopposedExtraction = {
  readonly officials: readonly OkUnopposedOfficial[];
  readonly pendingOfficials: readonly OkUnopposedOfficial[];
  readonly contestedSeats: number;
  readonly contestedByType: Readonly<Record<string, number>>;
  readonly soleByType: Readonly<Record<string, number>>;
};

/**
 * Extracts Oklahoma local officials elected automatically without a ballot when active
 * non-removed filers do not exceed the contest's seat count (`BOT1B` multi-seat `3P` codes
 * supported). Separates currently seated officials from recent filings whose statutory seating
 * date is still in the future (never seating a future winner on their filing date).
 */
export function extractOkUnopposedOfficials(
  raw: Uint8Array,
  options: {
    /** Reference date (`YYYY-MM-DD`) for term-window and future-seating checks. */
    readonly asOf: string;
    /** Filings on or after this date are treated as pending future-seated winners (e.g. Dec 1). */
    readonly upcomingCutoffDate?: string;
  },
): OkUnopposedExtraction {
  const { records } = parseAllowListedRows(raw);
  const asOfDay = toDayNumber(options.asOf);
  const upcomingCutoff = options.upcomingCutoffDate ?? addDays(options.asOf, -30);

  type Entry = {
    readonly date: string;
    readonly day: number;
    readonly name: string;
    readonly unexpired: boolean;
    readonly officeCode: string;
    readonly rawDescription: string;
  };
  const groups = new Map<
    string,
    { entityName: string; officeType: string; descKey: string; entries: Entry[] }
  >();

  for (const rec of records) {
    const ty = rec.officeType.toUpperCase();
    if (
      !(ty in OK_LOCAL_OFFICE_TERMS) ||
      rec.filingCounty.toLowerCase() === 'state' ||
      rec.removalDate !== null
    ) {
      continue;
    }
    const unexpired = /\bunexpired\b/iu.test(rec.officeDescription);
    const cleanedDesc = rec.officeDescription.replace(UNEXPIRED_SUFFIX, '').trim();
    const descKey = ty === 'BOT1B' ? 'ATL' : cleanedDesc;
    const groupKey = `${rec.entityName}\u0000${ty}\u0000${descKey}`;
    let group = groups.get(groupKey);
    if (group === undefined) {
      group = { entityName: rec.entityName, officeType: ty, descKey, entries: [] };
      groups.set(groupKey, group);
    }
    group.entries.push({
      date: rec.filingDate,
      day: toDayNumber(rec.filingDate),
      name: rec.candidateName,
      unexpired,
      officeCode: rec.officeCode,
      rawDescription: cleanedDesc,
    });
  }

  const officials: OkUnopposedOfficial[] = [];
  const pendingOfficials: OkUnopposedOfficial[] = [];
  const soleByType: Record<string, number> = {};
  const contestedByType: Record<string, number> = {};
  let contestedSeats = 0;

  for (const group of groups.values()) {
    const termYears = OK_LOCAL_OFFICE_TERMS[group.officeType];
    if (termYears === undefined) continue;
    const maxAgeDays = termYears * 365 + 90;

    // Cluster filings within 25 days that share (unexpired, officeCode) into filing windows.
    const sorted = [...group.entries].sort((a, b) => a.day - b.day || byteOrder(a.name, b.name));
    const windows: {
      anchorDay: number;
      anchorDate: string;
      unexpired: boolean;
      officeCode: string;
      entries: Entry[];
    }[] = [];
    for (const entry of sorted) {
      const match = windows.find(
        (w) =>
          w.unexpired === entry.unexpired &&
          w.officeCode === entry.officeCode &&
          Math.abs(w.anchorDay - entry.day) <= 25,
      );
      if (match !== undefined) {
        match.entries.push(entry);
      } else {
        windows.push({
          anchorDay: entry.day,
          anchorDate: entry.date,
          unexpired: entry.unexpired,
          officeCode: entry.officeCode,
          entries: [entry],
        });
      }
    }

    const activeWindows = windows.filter((w) => asOfDay - w.anchorDay <= maxAgeDays);
    const currentWindows = group.officeType === 'BOT1B' ? activeWindows : activeWindows.slice(-1);

    for (const win of currentWindows) {
      const seats = okSeatsFromOfficeCode(group.officeType, win.officeCode);
      const distinct = new Map<string, Entry>();
      for (const entry of win.entries) {
        const key = entry.name.toLowerCase();
        if (!distinct.has(key)) distinct.set(key, entry);
      }
      if (distinct.size <= seats) {
        const isPending = win.anchorDate >= upcomingCutoff;
        const year = Number(win.anchorDate.slice(0, 4));
        const month = Number(win.anchorDate.slice(5, 7));
        const seatingYear = month >= 11 ? year + 1 : year;
        const expectedSeatingDate = firstTuesdayOfApril(seatingYear);
        const officeLabel = OK_OFFICE_TYPE_LABELS[group.officeType] ?? group.officeType;

        for (const entry of distinct.values()) {
          const item: OkUnopposedOfficial = {
            entityName: group.entityName,
            officeType: group.officeType,
            officeLabel,
            officeDescription: entry.rawDescription,
            officeCode: win.officeCode,
            seats,
            candidateName: entry.name,
            filingDate: entry.date,
            unexpired: win.unexpired,
            seatingStatus: isPending ? 'pending_future' : 'seated',
            expectedSeatingDate,
          };
          if (isPending) {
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
  }

  return {
    officials,
    pendingOfficials,
    contestedSeats,
    contestedByType,
    soleByType,
  };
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
