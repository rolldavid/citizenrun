// Hawaii Campaign Spending Commission (CSC) candidate filing and organizational-report adapter
// (`hi-csc-finance`): reads the Commission's public Socrata open datasets on `hicscdata.hawaii.gov`
// strictly in memory (`transientStream: true`), strips all non-public contact, address, phone,
// email, chair, treasurer, and bank fields before persisting a contact-free v1 JSON snapshot.
//
// Datasets:
//   - Election Affidavit Filers (`jhx5-mkrc`): candidates who filed an election affidavit -> `filed`
//   - Candidate Organizational Reports (`hc7x-8745`): registered candidate committees -> `committee_registered`
//
// Normalizes Hawaii offices: Governor, Lt. Governor, State Senate, State House, County Mayor,
// County Council (Honolulu, Hawaii, Maui, Kauai), Prosecuting Attorney, and Office of Hawaiian
// Affairs (OHA).
import { createHash } from 'node:crypto';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import { cleanCandidateName, dateOf, hiLocalOfficeOf } from '../../../sources/states/hi-csc.ts';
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

import { hiNameTokenSetKey, resolveHiBallotContestTrack } from './ballot-legal-names.ts';
import type { HiBallotLegalNameEntry } from './ballot-legal-names.ts';

export const HI_CSC_FINANCE_SOURCE_ID = 'hi-csc-finance';
export const HI_CSC_FINANCE_STATE = 'HI';

export const HI_CSC_AFFIDAVIT_URL = 'https://hicscdata.hawaii.gov/resource/jhx5-mkrc.json';
export const HI_CSC_EXPENDITURE_AFFIDAVIT_URL =
  'https://hicscdata.hawaii.gov/resource/3fbc-bviy.json';
export const HI_CSC_ORG_REPORTS_URL = 'https://hicscdata.hawaii.gov/resource/hc7x-8745.json';
export const HI_CSC_AFFIDAVIT_PAGE =
  'https://hicscdata.hawaii.gov/dataset/2026-Election-Affidavit-Filers/jhx5-mkrc';

/** Allow-listed Socrata columns requested strictly for expenditure-limit affidavits (`3fbc-bviy`). */
export const HI_CSC_EXPENDITURE_AFFIDAVIT_SELECT: readonly string[] = [
  'candidate_name',
  'affidavit_filing_date',
  'expenditure_limit_per_election',
  'office',
  'district',
  'county',
  'reg_no',
  'election_period',
  'election',
];

/** Allow-listed Socrata columns requested from Hawaii CSC datasets; no contact column is ever requested. */
export const HI_CSC_SELECT_COLUMNS: readonly string[] = [
  'reg_no',
  'candidate_name',
  'office',
  'district',
  'county',
  'party',
  'election_period',
  'election_year',
  'affidavit_filing_date',
  'statement_of_intent_filing_date',
  'filing_date',
  'date_filed',
  'status',
];

/** Non-public / contact columns present in raw CSC datasets that are never read or persisted. */
export const HI_CSC_FORBIDDEN_COLUMNS: readonly string[] = [
  'address_1',
  'address_2',
  'city',
  'state',
  'zip_code',
  'phone',
  'email',
  'chairperson_name',
  'chairperson_address',
  'chairperson_phone',
  'treasurer_name',
  'treasurer_address',
  'treasurer_phone',
  'bank_name',
  'bank_address',
];

const MAX_BYTES = 32_000_000;
const REG_NO_RE = /^[A-Z]{0,3}[0-9]{1,10}$/u;
const YEAR_RE = /\b(20\d{2})\b/u;

export type HiCscRecordKind = 'affidavit' | 'expenditure_affidavit' | 'org_report';

/** One contact-free Hawaii CSC candidate registration record stored in the sanitized snapshot. */
export type HiCscCandidateRecord = {
  readonly regNo: string;
  readonly candidateName: string;
  readonly office: string;
  readonly district: string | null;
  readonly county: string | null;
  readonly party: string | null;
  readonly electionYear: number;
  readonly electionPeriod?: string | null;
  readonly expenditureLimitPerElection?: string | null;
  readonly filedOn: string | null;
  readonly kind: HiCscRecordKind;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly HiCscCandidateRecord[];
};

const PARTY_MAP: Readonly<Record<string, string | null>> = {
  d: 'democratic',
  dem: 'democratic',
  democrat: 'democratic',
  democratic: 'democratic',
  r: 'republican',
  rep: 'republican',
  republican: 'republican',
  l: 'libertarian',
  lib: 'libertarian',
  libertarian: 'libertarian',
  g: 'green',
  grn: 'green',
  green: 'green',
  aloha: 'other',
  'aloha aina': 'other',
  constitution: 'other',
  'we the people': 'other',
  'no party': 'nonpartisan',
  nonpartisan: 'nonpartisan',
  'non-partisan': 'nonpartisan',
  np: 'nonpartisan',
  independent: 'independent',
  ind: 'independent',
  '': null,
};

const STATEWIDE_OFFICE_TYPES: Readonly<Record<string, string>> = {
  GOVERNOR: 'governor',
  'LT. GOVERNOR': 'statewide-executive-other',
  'LT GOVERNOR': 'statewide-executive-other',
  'LIEUTENANT GOVERNOR': 'statewide-executive-other',
  OHA: 'statewide-executive-other',
  'OFFICE OF HAWAIIAN AFFAIRS': 'statewide-executive-other',
  'OHA TRUSTEE': 'statewide-executive-other',
};

function clean(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function mapHiParty(raw: string | null): string | null {
  if (raw === null) return null;
  const key = raw.trim().toLowerCase();
  if (key === '') return null;
  return Object.hasOwn(PARTY_MAP, key) ? (PARTY_MAP[key] ?? null) : null;
}

/**
 * Extracts the target election cycle year prioritizing explicit `election` / `election_year`
 * BEFORE `election_period` so `election: '2026'` paired with `election_period: '2026-2028'` stays
 * in `2026` and never spills into `2028`.
 */
export function extractHiElectionYear(
  rawYear: string,
  rawPeriod: string,
  filedOn: string | null,
  fallbackYear: number,
): number {
  const explicitYears = [...rawYear.matchAll(/\b(20\d{2})\b/gu)]
    .map((m) => Number(m[1]))
    .filter((y) => Number.isInteger(y) && y >= 2020 && y <= 2040);
  if (explicitYears.length > 0) {
    return Math.max(...explicitYears);
  }
  const periodYears = [...rawPeriod.matchAll(/\b(20\d{2})\b/gu)]
    .map((m) => Number(m[1]))
    .filter((y) => Number.isInteger(y) && y >= 2020 && y <= 2040);
  if (periodYears.length > 0) {
    return Math.max(...periodYears);
  }
  if (filedOn !== null) {
    const match = YEAR_RE.exec(filedOn);
    if (match !== null) {
      const y = Number(match[1]);
      return y % 2 === 0 ? y : y + 1;
    }
  }
  return fallbackYear % 2 === 0 ? fallbackYear : fallbackYear + 1;
}

/** Normalizes raw Hawaii CSC office labels to canonical readable office text. */
export function normaliseHiOfficeLabel(office: string): string {
  const upper = office.replace(/\s+/gu, ' ').trim().toUpperCase();
  switch (upper) {
    case 'GOVERNOR':
      return 'Governor';
    case 'LT. GOVERNOR':
    case 'LT GOVERNOR':
    case 'LIEUTENANT GOVERNOR':
      return 'Lieutenant Governor';
    case 'SENATE':
    case 'STATE SENATE':
    case 'STATE SENATOR':
      return 'State Senate';
    case 'HOUSE':
    case 'STATE HOUSE':
    case 'STATE REPRESENTATIVE':
      return 'State House';
    case 'OHA':
    case 'OFFICE OF HAWAIIAN AFFAIRS':
    case 'OHA TRUSTEE':
      return 'Office of Hawaiian Affairs';
    case 'HONOLULU COUNCIL':
      return 'Honolulu City Council';
    case 'HAWAII COUNCIL':
      return 'Hawaii County Council';
    case 'MAUI COUNCIL':
      return 'Maui County Council';
    case 'KAUAI COUNCIL':
      return 'Kauai County Council';
    case 'MAYOR':
      return 'Mayor';
    case 'PROSECUTING ATTORNEY':
      return 'Prosecuting Attorney';
    default:
      return office.replace(/\s+/gu, ' ').trim();
  }
}

/** Resolves a Hawaii CSC office record to a single `ParseContext` office slug, or null. */
export function resolveHiCscOffice(
  record: Pick<HiCscCandidateRecord, 'office' | 'district' | 'county'>,
  parse: ParseContext,
): string | null {
  const upper = record.office.replace(/\s+/gu, ' ').trim().toUpperCase();
  const active = parse.offices.filter((o) => !o.placeholder);

  if (Object.hasOwn(STATEWIDE_OFFICE_TYPES, upper)) {
    const officeTypeId = STATEWIDE_OFFICE_TYPES[upper];
    const matches = active.filter((o) => {
      if (o.officeTypeId !== officeTypeId) return false;
      if (upper === 'GOVERNOR') return true;
      if (upper.includes('LT') || upper.includes('LIEUTENANT')) {
        return normaliseOfficeText(o.title).includes('lieutenant');
      }
      if (upper.includes('OHA') || upper.includes('HAWAIIAN AFFAIRS')) {
        return normaliseOfficeText(o.title).includes('hawaiian affairs');
      }
      return true;
    });
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  if (
    upper === 'SENATE' ||
    upper === 'STATE SENATE' ||
    upper === 'STATE SENATOR' ||
    upper === 'HOUSE' ||
    upper === 'STATE HOUSE' ||
    upper === 'STATE REPRESENTATIVE'
  ) {
    const isSenate = upper.includes('SENAT');
    const officeTypeId = isSenate ? 'state-senate' : 'state-house';
    const distNum = record.district?.replace(/\D+/gu, '') ?? '';
    if (distNum === '') return null;
    const padded = distNum.padStart(3, '0');
    const districtKey = `tiger:${isSenate ? 'sldu' : 'sldl'}:15${padded}`;
    const matches = active.filter(
      (o) => o.officeTypeId === officeTypeId && o.districtKey === districtKey,
    );
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  const local = hiLocalOfficeOf(record.office, record.county, record.district);
  if (local !== null) {
    const jurKeys = new Set(
      parse.jurisdictions
        .filter((j) => normaliseOfficeText(j.name) === normaliseOfficeText(local.jurisdictionName))
        .map((j) => j.key),
    );
    const matches = active.filter(
      (o) =>
        o.officeTypeId === local.officeTypeId &&
        jurKeys.has(o.jurisdictionKey) &&
        (local.district === null ||
          normaliseOfficeText(o.title).includes(normaliseOfficeText(local.district))),
    );
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Sanitizes raw Hawaii CSC Socrata JSON rows in memory, discarding all contact/address/bank/officer
 * fields and returning deduplicated, sorted `HiCscCandidateRecord` entries.
 *
 * Observes `jhx5-mkrc` (`affidavit`), `3fbc-bviy` (`expenditure_affidavit`), and `hc7x-8745`
 * (`org_report`) independently with their own source dates, keyed by
 * `(regNo, office, district, county, electionYear, kind)` so multi-contest `reg_no` entries and
 * independent affidavit vs statement-of-intent filings are never collapsed or backdated.
 */
export function sanitizeHiCscRows(input: {
  readonly affidavitRows: readonly unknown[];
  readonly expenditureAffidavitRows?: readonly unknown[];
  readonly orgReportRows: readonly unknown[];
  readonly minYear: number;
}): HiCscCandidateRecord[] {
  const byKey = new Map<string, HiCscCandidateRecord>();

  const ingest = (rows: readonly unknown[], kind: HiCscRecordKind): void => {
    for (const raw of rows) {
      const obj = asRecord(raw);
      if (obj === null) continue;
      const statusRaw = clean(obj['status'] ?? obj['committee_status']).toLowerCase();
      if (
        statusRaw === 'terminated' ||
        statusRaw === 'inactive' ||
        statusRaw === 'closed' ||
        statusRaw === 'dissolved'
      ) {
        continue;
      }
      const regNo = clean(obj['reg_no'] ?? obj['registration_number'] ?? obj['id']);
      const rawName = clean(obj['candidate_name'] ?? obj['name']);
      const office = clean(obj['office']);
      if (rawName === '' || office === '') continue;
      if (regNo !== '' && !REG_NO_RE.test(regNo)) continue;

      const candidateName = cleanCandidateName(rawName);
      if (candidateName === '' || looksPersonal(candidateName)) continue;

      const district = clean(obj['district']) || null;
      const county = clean(obj['county']) || null;
      const party = clean(obj['party'] ?? obj['party_affiliation']) || null;
      const electionPeriod = clean(obj['election_period']) || null;
      const expenditureLimitPerElection =
        kind === 'expenditure_affidavit'
          ? clean(
              typeof obj['expenditure_limit_per_election'] === 'number'
                ? String(obj['expenditure_limit_per_election'])
                : obj['expenditure_limit_per_election'],
            ) || null
          : null;

      // Read each stream's own filing date field independently; never backdate across streams.
      const filedRaw =
        kind === 'expenditure_affidavit'
          ? clean(obj['affidavit_filing_date'])
          : kind === 'org_report'
            ? clean(
                obj['statement_of_intent_filing_date'] ?? obj['filing_date'] ?? obj['date_filed'],
              )
            : clean(
                obj['affidavit_filing_date'] ??
                  obj['statement_of_intent_filing_date'] ??
                  obj['filing_date'] ??
                  obj['date_filed'] ??
                  obj['affidavit_date'],
              );
      const filedOn = dateOf(filedRaw === '' ? null : filedRaw);
      const electionYear = extractHiElectionYear(
        clean(obj['election'] ?? obj['election_year']),
        electionPeriod ?? '',
        filedOn,
        input.minYear,
      );
      if (electionYear < input.minYear) continue;

      const dedupeKey = [
        regNo || candidateName.toLowerCase(),
        office.toUpperCase(),
        (district ?? '').toUpperCase(),
        (county ?? '').toUpperCase(),
        String(electionYear),
        kind,
      ].join('|');

      if (byKey.has(dedupeKey)) {
        continue;
      }
      byKey.set(dedupeKey, {
        regNo: regNo || `HI-${String(electionYear)}-${candidateName.toLowerCase()}`,
        candidateName,
        office,
        district,
        county,
        party,
        electionYear,
        ...(electionPeriod !== null ? { electionPeriod } : {}),
        ...(expenditureLimitPerElection !== null ? { expenditureLimitPerElection } : {}),
        filedOn,
        kind,
      });
    }
  };

  ingest(input.orgReportRows, 'org_report');
  ingest(input.expenditureAffidavitRows ?? [], 'expenditure_affidavit');
  ingest(input.affidavitRows, 'affidavit');

  return [...byKey.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.regNo, b.regNo) ||
      byteOrder(a.office, b.office) ||
      byteOrder(a.district ?? '', b.district ?? '') ||
      byteOrder(a.county ?? '', b.county ?? '') ||
      byteOrder(a.kind, b.kind) ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

const KIND_RANK: Readonly<Record<HiCscRecordKind, number>> = {
  org_report: 1,
  expenditure_affidavit: 2,
  affidavit: 3,
};

/** Parses contact-free Hawaii CSC records into allow-listed `ParsedFiling` rows. */
export function parseHiCscRecords(
  records: readonly HiCscCandidateRecord[],
  parse: ParseContext,
): ParseResult {
  const filings = new Map<
    string,
    { readonly filing: ParsedFiling; readonly kind: HiCscRecordKind }
  >();
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;
  let withheld = 0;

  for (const rec of records) {
    const officeLabel = normaliseHiOfficeLabel(rec.office);
    if (officeLabel === '') {
      withheld += 1;
      continue;
    }
    const electionDate = novemberElectionDay(rec.electionYear);
    if (electionDate < parse.today) {
      withheld += 1;
      continue;
    }

    const nameFormat: 'last_first' | 'first_last' = rec.candidateName.includes(',')
      ? 'last_first'
      : 'first_last';
    const status: CandidacyStatusFromFiling =
      rec.kind === 'affidavit' || rec.kind === 'expenditure_affidavit'
        ? 'filed'
        : 'committee_registered';
    statusLabels.add(status);
    if (rec.party !== null && rec.party !== '') {
      partyLabels.add(rec.party);
    }

    const officeText = [
      officeLabel,
      rec.county !== null &&
      !officeLabel.toLowerCase().includes(rec.county.toLowerCase()) &&
      (officeLabel === 'Mayor' || officeLabel === 'Prosecuting Attorney')
        ? `${rec.county} County`
        : null,
      rec.district !== null ? `District ${rec.district}` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(' - ');

    const filedOn =
      rec.filedOn !== null && IsoDateSchema.safeParse(rec.filedOn).success ? rec.filedOn : null;

    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.district,
      jurisdiction_text: rec.county,
      party: mapHiParty(rec.party),
      filed_on: filedOn,
      status,
      election_date: electionDate,
      source_url: HI_CSC_AFFIDAVIT_PAGE,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const officeHint = resolveHiCscOffice(rec, parse);
    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: HI_CSC_FINANCE_STATE,
      source: HI_CSC_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { filing: { row, electionKind, officeHint, facts: [] }, kind: rec.kind });
    } else if (seen.kind !== rec.kind) {
      // Independent streams for the same candidate/contest: keep higher-rank status without
      // backdating or mutating the winning record's source filing date.
      if (KIND_RANK[rec.kind] > KIND_RANK[seen.kind]) {
        filings.set(key, { filing: { row, electionKind, officeHint, facts: [] }, kind: rec.kind });
      }
    } else if (JSON.stringify(seen.filing.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()].map((entry) => entry.filing),
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld,
  };
}

/** Parses the sanitized v1 JSON snapshot written by `fetchHiCscFinance`. */
export function parseHiCscFinance(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('HI CSC finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('HI CSC finance snapshot does not match version 1 schema');
  }
  return parseHiCscRecords((parsed as SanitizedSnapshot).records, parse);
}

function streamError(result: Exclude<StreamResult, { kind: 'streamed' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

async function fetchSocrataArray(
  fetcher: Fetcher,
  url: string,
  selectColumns?: readonly string[],
): Promise<unknown[]> {
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const queryParts = ['%24limit=50000'];
  if (selectColumns !== undefined && selectColumns.length > 0) {
    queryParts.push(`%24select=${encodeURIComponent(selectColumns.join(','))}`);
  }
  const result = await fetcher.stream(
    {
      url: `${url}?${queryParts.join('&')}`,
      class: 'api',
      state: HI_CSC_FINANCE_STATE,
      purpose: `stream:${HI_CSC_FINANCE_SOURCE_ID}`,
      maxBytes: MAX_BYTES,
      transientStream: true,
    },
    async (body, meta) => {
      responseMeta = meta;
      if (meta.status !== 200) {
        return 'abort';
      }
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) {
          return 'abort';
        }
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw streamError(result);
  }
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new FilingFormatError('HI CSC Socrata response is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new FilingFormatError('HI CSC Socrata response is not a JSON array');
  }
  return parsed as unknown[];
}

/**
 * Streams Hawaii CSC affidavit filers (`jhx5-mkrc`), expenditure-limit affidavits (`3fbc-bviy`),
 * and candidate organizational reports (`hc7x-8745`) in memory, strips all private contact fields,
 * and writes only the sanitized v1 JSON snapshot.
 */
export async function fetchHiCscFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const minYear = Number(ctx.parse.today.slice(0, 4));
  const [affidavitRows, expenditureAffidavitRows, orgReportRows] = await Promise.all([
    fetchSocrataArray(fetcher, HI_CSC_AFFIDAVIT_URL),
    fetchSocrataArray(
      fetcher,
      HI_CSC_EXPENDITURE_AFFIDAVIT_URL,
      HI_CSC_EXPENDITURE_AFFIDAVIT_SELECT,
    ),
    fetchSocrataArray(fetcher, HI_CSC_ORG_REPORTS_URL),
  ]);
  const records = sanitizeHiCscRows({
    affidavitRows,
    expenditureAffidavitRows,
    orgReportRows,
    minYear,
  });
  const payload: SanitizedSnapshot = { version: 1, records };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: HI_CSC_FINANCE_STATE,
    source: HI_CSC_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: HI_CSC_AFFIDAVIT_URL,
    status: 200,
    parts: [HI_CSC_AFFIDAVIT_URL, HI_CSC_EXPENDITURE_AFFIDAVIT_URL, HI_CSC_ORG_REPORTS_URL],
  });
}

export type HiEarlyNominationMatch = {
  readonly early: HiCscCandidateRecord;
  readonly nomination: HiBallotLegalNameEntry;
  readonly contestKey: string;
  readonly cycle: number;
  readonly matchedVia: 'ballot_name' | 'legal_name';
  readonly affidavitOnly: boolean;
};

export type HiEarlyNominationReviewLead = {
  readonly early: HiCscCandidateRecord;
  readonly contestKey: string;
  readonly cycle: number;
  readonly reason: 'no_exact_name_token_match' | 'ambiguous_multiple_nominations';
};

export type HiEarlyToNominationJoinResult = {
  readonly matched: readonly HiEarlyNominationMatch[];
  readonly reviewLeads: readonly HiEarlyNominationReviewLead[];
};

function earlyRecordContestText(rec: HiCscCandidateRecord): string {
  const officeLabel = normaliseHiOfficeLabel(rec.office);
  if (officeLabel === 'Office of Hawaiian Affairs') {
    if (rec.district === null || /^at[-\s]?large$/iu.test(rec.district)) {
      return 'Office of Hawaiian Affairs, At-Large';
    }
    return `Office of Hawaiian Affairs, ${rec.district}`;
  }
  if (officeLabel === 'Maui County Council' && rec.district !== null) {
    return `Maui County Council, ${rec.district}`;
  }
  const parts = [
    officeLabel,
    rec.county !== null && !officeLabel.toLowerCase().includes(rec.county.toLowerCase())
      ? `${rec.county} County`
      : null,
    rec.district !== null ? `District ${rec.district}` : null,
  ].filter((p): p is string => p !== null);
  return parts.join(', ');
}

/**
 * Joins early Hawaii CSC affidavits and statements of intent to final ballot/legal-name
 * nominations strictly by `(contest, cycle, exactNameTokenSet)`.
 *
 * Non-exact or ambiguous rows are kept in `reviewLeads` and never auto-promoted.
 */
export function joinHiEarlyToNominations(
  earlyRecords: readonly HiCscCandidateRecord[],
  nominations: readonly HiBallotLegalNameEntry[],
): HiEarlyToNominationJoinResult {
  const byContestCycle = new Map<string, HiBallotLegalNameEntry[]>();
  for (const nom of nominations) {
    const key = `${nom.contestTrack.contestKey}|${String(nom.cycle)}`;
    const list = byContestCycle.get(key) ?? [];
    list.push(nom);
    byContestCycle.set(key, list);
  }

  // Track which (regNo, contestKey, cycle) pairs have an org_report (statement of intent) so we
  // can flag affidavit-only matches accurately.
  const hasIntentionKey = new Set<string>();
  for (const rec of earlyRecords) {
    if (rec.kind === 'org_report') {
      const track = resolveHiBallotContestTrack({
        contest: earlyRecordContestText(rec),
        cycle: rec.electionYear,
      });
      hasIntentionKey.add(`${rec.regNo}|${track.contestKey}|${String(rec.electionYear)}`);
    }
  }

  const matched: HiEarlyNominationMatch[] = [];
  const reviewLeads: HiEarlyNominationReviewLead[] = [];

  for (const early of earlyRecords) {
    const track = resolveHiBallotContestTrack({
      contest: earlyRecordContestText(early),
      cycle: early.electionYear,
    });
    const lookupKey = `${track.contestKey}|${String(early.electionYear)}`;
    const pool = byContestCycle.get(lookupKey) ?? [];
    const earlyTokenSet = hiNameTokenSetKey(early.candidateName);

    const exactMatches: {
      readonly nomination: HiBallotLegalNameEntry;
      readonly via: 'ballot_name' | 'legal_name';
    }[] = [];

    for (const nom of pool) {
      if (hiNameTokenSetKey(nom.ballotName) === earlyTokenSet) {
        exactMatches.push({ nomination: nom, via: 'ballot_name' });
      } else if (hiNameTokenSetKey(nom.legalName) === earlyTokenSet) {
        exactMatches.push({ nomination: nom, via: 'legal_name' });
      }
    }

    if (exactMatches.length === 1 && exactMatches[0] !== undefined) {
      const hit = exactMatches[0];
      const intentionKey = `${early.regNo}|${track.contestKey}|${String(early.electionYear)}`;
      matched.push({
        early,
        nomination: hit.nomination,
        contestKey: track.contestKey,
        cycle: early.electionYear,
        matchedVia: hit.via,
        affidavitOnly:
          (early.kind === 'expenditure_affidavit' || early.kind === 'affidavit') &&
          !hasIntentionKey.has(intentionKey),
      });
    } else {
      reviewLeads.push({
        early,
        contestKey: track.contestKey,
        cycle: early.electionYear,
        reason:
          exactMatches.length > 1 ? 'ambiguous_multiple_nominations' : 'no_exact_name_token_match',
      });
    }
  }

  return { matched, reviewLeads };
}

export function createHiCscFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: HI_CSC_FINANCE_SOURCE_ID,
    state: HI_CSC_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchHiCscFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseHiCscFinance,
  };
}

export const hiCscFinance: FilingAdapter = createHiCscFinance({ fetcher: null });
