// Louisiana Secretary of State Parish Candidate Inquiry adapter (`la-parish`): reads local
// parish-level candidate filings from `voterportal.sos.la.gov/CandidateInquiry` via plain HTTP
// exports (`/CandidateInquiry/ParishCandidate/Export`) across all 64 Louisiana parishes (ids
// 2..65). Personal contact and demographic columns (`Address`, `City`, `State`, `Zip`,
// `Address Mismatch`, `Phone`, `Email Address`, `Race`, `Gender`) are stripped immediately during
// part combination and never written to the combined snapshot or emitted rows.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { addDays } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { PRESENCE_STATUS, UnmappedStatusError, filingParty, mapStatus } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';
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
import { resolveOffice as resolveLaSosOffice } from '../la-sos/contest-map.ts';

export const LA_PARISH_SOURCE_ID = 'la-parish';
export const LA_PARISH_STATE = 'LA';
export const LA_PARISH_HOST = 'voterportal.sos.la.gov';
export const LA_PARISH_INQUIRY_URL = 'https://voterportal.sos.la.gov/CandidateInquiry';
export const LA_PARISH_EXPORT_URL =
  'https://voterportal.sos.la.gov/CandidateInquiry/ParishCandidate/Export';

/** Portal parish ids span 2..65 for Louisiana's 64 parishes in alphabetical order. */
export const LA_PARISH_MIN_ID = 2;
export const LA_PARISH_MAX_ID = 65;

/** Dates kept relative to today, matching the statewide inquiry window. */
export const LA_PARISH_DAYS_BEFORE = 7;
export const LA_PARISH_DAYS_AFTER = 400;

/** All 64 Louisiana parishes indexed by `id - 2` (portal ids 2 through 65). */
export const LA_PARISH_NAMES: readonly string[] = Object.freeze([
  'Acadia',
  'Allen',
  'Ascension',
  'Assumption',
  'Avoyelles',
  'Beauregard',
  'Bienville',
  'Bossier',
  'Caddo',
  'Calcasieu',
  'Caldwell',
  'Cameron',
  'Catahoula',
  'Claiborne',
  'Concordia',
  'De Soto',
  'East Baton Rouge',
  'East Carroll',
  'East Feliciana',
  'Evangeline',
  'Franklin',
  'Grant',
  'Iberia',
  'Iberville',
  'Jackson',
  'Jefferson',
  'Jefferson Davis',
  'Lafayette',
  'Lafourche',
  'LaSalle',
  'Lincoln',
  'Livingston',
  'Madison',
  'Morehouse',
  'Natchitoches',
  'Orleans',
  'Ouachita',
  'Plaquemines',
  'Pointe Coupee',
  'Rapides',
  'Red River',
  'Richland',
  'Sabine',
  'St. Bernard',
  'St. Charles',
  'St. Helena',
  'St. James',
  'St. John the Baptist',
  'St. Landry',
  'St. Martin',
  'St. Mary',
  'St. Tammany',
  'Tangipahoa',
  'Tensas',
  'Terrebonne',
  'Union',
  'Vermilion',
  'Vernon',
  'Washington',
  'Webster',
  'West Baton Rouge',
  'West Carroll',
  'West Feliciana',
  'Winn',
]);

/** All 64 Louisiana portal parish ids (`2`..`65`). */
export const LA_PARISH_IDS: readonly number[] = Object.freeze(
  LA_PARISH_NAMES.map((_, index) => LA_PARISH_MIN_ID + index),
);

/** Resolves a Louisiana portal parish id (`2`..`65`) to `<Name> Parish`, or null when out of range. */
export function laParishName(parishId: number): string | null {
  if (!Number.isInteger(parishId) || parishId < LA_PARISH_MIN_ID || parishId > LA_PARISH_MAX_ID) {
    return null;
  }
  const base = LA_PARISH_NAMES[parishId - LA_PARISH_MIN_ID];
  return base === undefined ? null : `${base} Parish`;
}

/** Raw portal CSV export header columns, in order. */
export const LA_PARISH_RAW_COLUMNS: readonly string[] = [
  'Election',
  'OfficeTitle',
  'OfficeTitleDescription',
  'NumberToBeElected',
  'BallotFirstName',
  'BallotLastName',
  'BallotSuffix',
  'Address',
  'City',
  'State',
  'Zip',
  'Address Mismatch',
  'Phone',
  'Email Address',
  'Party',
  'Race',
  'Gender',
  'Filed Date',
  'Outcome',
];

/** Contact and demographic columns stripped immediately during part combination. */
export const LA_PARISH_STRIPPED_COLUMNS: readonly string[] = [
  'Address',
  'City',
  'State',
  'Zip',
  'Address Mismatch',
  'Phone',
  'Email Address',
  'Race',
  'Gender',
];

/** Allow-listed non-PII columns stored in the combined snapshot CSV. */
export const LA_PARISH_ALLOWED_COLUMNS: readonly string[] = [
  'Election',
  'OfficeTitle',
  'OfficeTitleDescription',
  'NumberToBeElected',
  'BallotFirstName',
  'BallotLastName',
  'BallotSuffix',
  'Party',
  'Filed Date',
  'Outcome',
];

const COMBINED_HEADER: readonly string[] = [
  'PartUrl',
  'PartLabel',
  'ParishName',
  ...LA_PARISH_ALLOWED_COLUMNS,
];

const COL = {
  url: 0,
  label: 1,
  parish: 2,
  election: 3,
  office: 4,
  district: 5,
  seats: 6,
  first: 7,
  last: 8,
  suffix: 9,
  party: 10,
  filed: 11,
  outcome: 12,
} as const;

/**
 * Status mapping for Louisiana's `Outcome` column. Presence on the qualifying list is `qualified`;
 * election outcomes (`elected`, `unopposed`, `runoff`, `defeated`) remain `qualified` in filings
 * because certified results close races. Withdrawals, deaths, and disqualifications map directly.
 */
export const LA_PARISH_STATUS: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['elected', 'qualified'],
  ['unopposed', 'qualified'],
  ['runoff', 'qualified'],
  ['defeated', 'qualified'],
  ['advanced', 'qualified'],
  ['qualified', 'qualified'],
  ['withdrawn', 'withdrawn'],
  ['withdrew', 'withdrawn'],
  ['deceased', 'withdrawn'],
  ['disqualified', 'disqualified'],
  ['other/disq', 'disqualified'],
  ['other/disqualified', 'disqualified'],
  ['removed', 'disqualified'],
]);

const LA_PARISH_PARTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['no party', 'unaffiliated'],
  ['none', 'unaffiliated'],
  ['np', 'unaffiliated'],
]);

const BOM = '\uFEFF';
const LABEL_DATE = /(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/u;
const FILED_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/u;
const PARSE_PART_PARISH_ID = /parish=(\d{1,2})/iu;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function decode(raw: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(raw);
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

function validIsoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

/** Extracts an ISO date (`YYYY-MM-DD`) from a `MM/DD/YYYY` label, or null when invalid. */
export function laParishLabelDate(label: string): string | null {
  const match = LABEL_DATE.exec(label);
  if (match === null) return null;
  return validIsoDate(Number(match[3]), Number(match[1]), Number(match[2]));
}

function filedIsoDate(text: string): string | null {
  const match = FILED_DATE.exec(text);
  if (match === null) return null;
  return validIsoDate(Number(match[3]), Number(match[1]), Number(match[2]));
}

/** Normalizes a Louisiana party label (`No Party` -> `unaffiliated`, empty -> null). */
export function laParishParty(label: string): string | null {
  const cleaned = clean(label);
  if (cleaned === '') return null;
  return filingParty(LA_PARISH_PARTY_ALIASES.get(cleaned.toLowerCase()) ?? cleaned);
}

/**
 * Extracts the municipality or parish jurisdiction from a Louisiana `OfficeTitleDescription`,
 * falling back to the exported parish name when the description names none.
 */
export function laParishJurisdiction(
  description: string,
  fallbackParish: string | null,
): string | null {
  const place = /(?:^|,\s*)((?:city|town|village) of [^,]+)$/iu.exec(description);
  if (place?.[1] !== undefined) {
    return place[1].trim();
  }
  const parish = /(?:^|[\s,])([a-z][a-z .'-]*? parish)\b/iu.exec(description);
  if (parish?.[1] !== undefined) {
    return parish[1].trim();
  }
  return fallbackParish !== null && fallbackParish !== '' ? fallbackParish : null;
}

/** One option in the Louisiana Candidate Inquiry `#ElectionId` picker. */
export type LaElectionOption = {
  readonly value: string;
  readonly label: string;
  readonly date: string;
};

/** Extracts election picker options (`#ElectionId`) from the inquiry HTML page. */
export function parseLaElectionOptions(html: string): readonly LaElectionOption[] {
  const $ = load(html);
  const options: LaElectionOption[] = [];
  const seen = new Set<string>();
  $('#ElectionId option, select[name="ElectionId"] option').each((_, el) => {
    const value = clean($(el).attr('value'));
    const label = clean($(el).text());
    if (value === '' || seen.has(value)) return;
    const date = laParishLabelDate(label);
    if (date === null) return;
    seen.add(value);
    options.push({ value, label, date });
  });
  return options;
}

/** Filters election picker options to `[today - 7 days, today + 400 days]`. */
export function filterLaElectionsInRange(
  options: readonly LaElectionOption[],
  today: string,
): readonly LaElectionOption[] {
  const from = addDays(today, -LA_PARISH_DAYS_BEFORE);
  const to = addDays(today, LA_PARISH_DAYS_AFTER);
  return options.filter((option) => option.date >= from && option.date <= to);
}

/** Builds a deterministic part identity URL for an election + parish export. */
export function laParishPartUrl(electionId: string, parishId: number): string {
  return `${LA_PARISH_EXPORT_URL}?election=${encodeURIComponent(electionId)}&parish=${String(parishId)}`;
}

function parishFromPart(part: RawPart): string {
  const match = PARSE_PART_PARISH_ID.exec(part.url);
  if (match?.[1] !== undefined) {
    const name = laParishName(Number(match[1]));
    if (name !== null) return name;
  }
  return '';
}

/**
 * Validates one parish CSV export and copies only the allow-listed non-PII columns, dropping
 * address, phone, email, race, and gender in memory before writing the combined snapshot.
 */
function allowedRowsFromPart(part: RawPart): string[][] {
  const text = decode(part.body);
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('a Louisiana parish export is HTML, not CSV');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: false, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('a Louisiana parish export is not valid CSV');
  }
  const [header, ...data] = records;
  if (header === undefined) {
    throw new FilingFormatError('a Louisiana parish export is empty');
  }
  const normalizedHeader = header.map((col) => clean(col));
  const rawMatch =
    normalizedHeader.length === LA_PARISH_RAW_COLUMNS.length &&
    normalizedHeader.every((col, i) => col === LA_PARISH_RAW_COLUMNS[i]);
  const allowedMatch =
    normalizedHeader.length === LA_PARISH_ALLOWED_COLUMNS.length &&
    normalizedHeader.every((col, i) => col === LA_PARISH_ALLOWED_COLUMNS[i]);
  if (!rawMatch && !allowedMatch) {
    throw new FilingFormatError('a Louisiana parish export does not match the portal header');
  }
  const indexes = LA_PARISH_ALLOWED_COLUMNS.map((col) => normalizedHeader.indexOf(col));
  const parish = parishFromPart(part);
  return data.map((row) => [
    part.url,
    part.label ?? '',
    parish,
    ...indexes.map((idx) => clean(row[idx])),
  ]);
}

/**
 * Combines parish CSV exports deterministically into one allow-listed CSV carrying zero personal
 * contact or demographic columns.
 */
export function combineLaParishParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no Louisiana parish parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [COMBINED_HEADER.map(quoted).join(',')];
  for (const part of sorted) {
    for (const row of allowedRowsFromPart(part)) {
      lines.push(row.map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

function joinedName(first: string, last: string, suffix: string): string {
  if (first === '' || last === '') return '';
  return `${last}, ${[first, suffix].filter((part) => part !== '').join(' ')}`;
}

/** Statewide & legislative titles handled by `la-sos`; `la-parish` leaves their officeHint null. */
const STATEWIDE_OR_LEGISLATIVE_TITLE =
  /^(?:u\.?\s*s\.?\s*(?:senator|representative)|united\s+states\s+(?:senator|representative)|state\s+(?:senator|representative)|governor|lieutenant\s+governor|secretary\s+of\s+state|attorney\s+general|(?:state\s+)?treasurer|commissioner\s+of\s+.+|public\s+service\s+commission.*|bese|member.*board\s+of\s+elementary\s+and\s+secondary\s+education)$/iu;

function resolveLaParishOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.offices.length === 0) return null;
  if (STATEWIDE_OR_LEGISLATIVE_TITLE.test(row.office_text)) return null;
  return resolveLaSosOffice(row, parse);
}

function resolveElection(
  label: string,
  electionCol: string,
  officeSlug: string | null,
  candidateParty: string | null,
  parse: ParseContext,
): { readonly date: string; readonly kind: ElectionKind } | null {
  const date = laParishLabelDate(label) ?? laParishLabelDate(electionCol);
  if (date === null) return null;
  const onDate = parse.elections.filter((election) => election.date === date);
  if (officeSlug !== null) {
    const own = onDate.filter((election) => election.officeSlug === officeSlug);
    const [only] = own;
    if (own.length === 1 && only !== undefined) {
      return { date: only.date, kind: only.kind };
    }
    const byParty =
      candidateParty === null
        ? undefined
        : own.find((election) => election.party === candidateParty);
    if (byParty !== undefined) {
      return { date: byParty.date, kind: byParty.kind };
    }
    const open = own.filter((election) => election.party === null);
    if (open.length === 1 && open[0] !== undefined) {
      return { date: open[0].date, kind: open[0].kind };
    }
  }
  const kinds = [...new Set(onDate.map((election) => election.kind))];
  const [onlyKind] = kinds;
  if (kinds.length === 1 && onlyKind !== undefined) {
    return { date, kind: onlyKind };
  }
  const combined = `${label} ${electionCol}`;
  if (/\bspecial\b/iu.test(combined)) return { date, kind: 'special' };
  if (/\bgeneral\b/iu.test(combined)) return { date, kind: 'general' };
  return { date, kind: 'primary' };
}

/** Pure: parses the combined allow-listed Louisiana parish CSV into `ParseResult`. */
export function parseLaParishLists(raw: Uint8Array, parse: ParseContext): ParseResult {
  const text = decode(raw);
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is HTML, not a Louisiana parish filing list');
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
    header.length !== COMBINED_HEADER.length ||
    header.some((col, index) => clean(col) !== COMBINED_HEADER[index])
  ) {
    throw new FilingFormatError('the header is not the combined Louisiana parish list header');
  }
  if (data.length === 0) {
    return { rows: [], errors: 0, partyLabels: [], statusLabels: [], listedEmpty: true };
  }

  let errors = 0;
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<
    string,
    {
      readonly serialized: string;
      readonly parishlessKey: string;
      readonly parishName: string | null;
      readonly index: number;
      readonly explicitJurisdiction: boolean;
    }
  >();
  const rows: ParsedFiling[] = [];

  for (const record of data) {
    if (record.length !== COMBINED_HEADER.length) {
      errors += 1;
      continue;
    }
    const rawParty = clean(record[COL.party]);
    if (rawParty !== '') partyLabels.add(rawParty);
    const outcome = clean(record[COL.outcome]);
    if (outcome !== '') statusLabels.add(outcome);

    const label = clean(record[COL.label]);
    const parishName = clean(record[COL.parish]) || null;
    const electionCol = clean(record[COL.election]);
    const office = clean(record[COL.office]);
    const district = clean(record[COL.district]);
    const name = joinedName(
      clean(record[COL.first]),
      clean(record[COL.last]),
      clean(record[COL.suffix]),
    );

    if (
      office === '' ||
      name === '' ||
      looksPersonal(name) ||
      looksPersonal(office) ||
      (district !== '' && looksPersonal(district))
    ) {
      errors += 1;
      continue;
    }

    let status: CandidacyStatusFromFiling = PRESENCE_STATUS.LA;
    if (outcome !== '') {
      try {
        status = mapStatus(LA_PARISH_STATUS, outcome);
      } catch (error) {
        if (error instanceof UnmappedStatusError) {
          errors += 1;
          continue;
        }
        throw error;
      }
    }

    const date = laParishLabelDate(label) ?? laParishLabelDate(electionCol);
    if (date === null) {
      errors += 1;
      continue;
    }

    const filedText = clean(record[COL.filed]);
    const filedOn = filedText === '' ? null : filedIsoDate(filedText);
    if (filedText !== '' && filedOn === null) {
      errors += 1;
      continue;
    }

    const explicitJurisdiction = laParishJurisdiction(district, null) !== null;
    const party = laParishParty(rawParty);
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, 'last_first'),
      office_text: office,
      district_text: district === '' ? null : district,
      jurisdiction_text: laParishJurisdiction(district, parishName),
      party,
      filed_on: filedOn,
      status,
      election_date: date,
      source_url: LA_PARISH_INQUIRY_URL,
    };

    const officeHint = resolveLaParishOffice(row, parse);
    const election = resolveElection(label, electionCol, officeHint, party, parse);
    if (election === null) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: LA_PARISH_STATE,
      source: LA_PARISH_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const entry: ParsedFiling = {
      row,
      electionKind: election.kind,
      officeHint,
      facts: [],
    };
    const serialized = JSON.stringify(entry);
    const parishlessKey = JSON.stringify({
      ...entry,
      row: { ...row, jurisdiction_text: null },
    });
    const existing = seen.get(key);
    if (existing !== undefined) {
      if (existing.serialized === serialized) {
        continue;
      }
      // A candidate for a multi-parish race appears on every covered parish's export; the only
      // difference between rows is the fallback parish name injected from the export request.
      if (
        existing.parishlessKey === parishlessKey &&
        existing.parishName !== parishName &&
        !existing.explicitJurisdiction &&
        !explicitJurisdiction
      ) {
        const kept = rows[existing.index];
        if (kept !== undefined && kept.row.jurisdiction_text !== null) {
          rows[existing.index] = {
            ...kept,
            row: { ...kept.row, jurisdiction_text: null },
          };
        }
        continue;
      }
      errors += 1;
      continue;
    }
    seen.set(key, {
      serialized,
      parishlessKey,
      parishName,
      index: rows.length,
      explicitJurisdiction,
    });
    rows.push(entry);
  }

  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}

export type LaParishFetchDeps = {
  /** Subset of parish ids to fetch (defaults to all 64 parishes, 2..65). */
  readonly parishIds?: readonly number[];
};

/**
 * Fetches Louisiana parish local filings over plain HTTP (no browser): loads the inquiry page for
 * in-range election ids, then requests `/CandidateInquiry/ParishCandidate/Export` for parishes
 * 2..65, strips all PII columns during combination, and stores the snapshot.
 */
export async function fetchLaParishLists(
  ctx: AdapterContext,
  deps: LaParishFetchDeps = {},
): Promise<RawSnapshot> {
  const landing = await ctx.run.fetcher.fetch({
    url: LA_PARISH_INQUIRY_URL,
    class: 'adapter',
    state: LA_PARISH_STATE,
  });
  if (landing.kind !== 'ok') {
    throw new FilingFetchError(
      landing.kind === 'disallowed'
        ? 'disallowed'
        : landing.kind === 'challenge'
          ? 'challenge'
          : 'fetch_failed',
      `inquiry page returned ${landing.kind}`,
    );
  }
  const landingBytes = await ctx.run.bucket.getBytes(landing.cacheKey);
  if (landingBytes === null) {
    throw new FilingFetchError('fetch_failed', 'inquiry page body not cached');
  }
  const inRange = filterLaElectionsInRange(
    parseLaElectionOptions(decode(landingBytes)),
    ctx.run.today,
  );
  if (inRange.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no election date in range');
  }

  const parishIds = deps.parishIds ?? LA_PARISH_IDS;
  const fetchedAt = ctx.run.now.toISOString();
  const parts: RawPart[] = [];

  for (const election of inRange) {
    for (const parishId of parishIds) {
      const formBody = new URLSearchParams({
        ElectionId: election.value,
        ParishId: String(parishId),
      }).toString();
      const result = await ctx.run.fetcher.fetch({
        url: LA_PARISH_EXPORT_URL,
        method: 'POST',
        body: new TextEncoder().encode(formBody),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        class: 'adapter',
        state: LA_PARISH_STATE,
      });
      if (result.kind === 'disallowed') {
        throw new FilingFetchError('disallowed', 'parish export refused');
      }
      if (result.kind === 'challenge') {
        throw new FilingFetchError('challenge', 'parish export challenged');
      }
      if (result.kind !== 'ok') {
        if (result.kind === 'error' && result.status === 404) {
          continue;
        }
        throw new FilingFetchError('fetch_failed', `parish ${String(parishId)} export failed`);
      }
      const bytes = await ctx.run.bucket.getBytes(result.cacheKey);
      if (bytes === null || bytes.byteLength === 0) continue;
      parts.push({
        url: laParishPartUrl(election.value, parishId),
        label: election.label,
        fetchedAt,
        body: bytes,
      });
    }
  }

  if (parts.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no parish exports returned');
  }

  await mergeParts(
    ctx.run.bucket,
    LA_PARISH_SOURCE_ID,
    parts.map((part) => ({ url: part.url, label: part.label, seenAt: fetchedAt })),
  );

  return putRawSnapshot(ctx.run.bucket, {
    state: LA_PARISH_STATE,
    source: LA_PARISH_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: combineLaParishParts(parts),
    url: LA_PARISH_INQUIRY_URL,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}

/** Creates the Louisiana parish local filings adapter with optional parish-id overrides. */
export function createLaParish(deps: LaParishFetchDeps = {}): FilingAdapter & MultiPartSource {
  return {
    id: LA_PARISH_SOURCE_ID,
    state: LA_PARISH_STATE,
    class: 'form_driven',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchLaParishLists(ctx, deps),
    parse: parseLaParishLists,
    combineParts: combineLaParishParts,
  };
}

/** Louisiana parish local candidate filings adapter (plain HTTP, parishes 2..65). */
export const laParish: FilingAdapter & MultiPartSource = createLaParish();
