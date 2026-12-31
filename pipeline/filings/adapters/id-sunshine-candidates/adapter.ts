// Idaho Sunshine candidate campaign register adapter (`id-sunshine-candidates`, DN-54):
// queries `POST https://api-sunshine.voteidaho.gov/api/PublicFilerDetails/GetCandidateDetails`,
// paginates ALL pages (`pageNumber` 1..N), and filters locally by election year (because the
// upstream endpoint ignores server-side year filters).
//
// Coverage, status, and privacy rules:
// 1. Covers local city, school board, highway district, community college, and county candidates
//    (including odd-year 2027 & 2029 local cycles) alongside state candidates.
// 2. Marks every candidate strictly as `committee_registered` (pre-filing campaign registration —
//    NEVER `'filed'`).
// 3. Drops all mailing addresses, street addresses, emails, phone numbers, and treasurer contacts
//    immediately in memory before writing the sanitized v1 JSON snapshot (`looksPersonal` guard).
// 4. NEVER calls the empty Idaho state search shell (`run.voteidaho.gov`).
// 5. Idempotent on same-day re-runs via deterministic sorting, SHA-256 comparison, and `filingKey`.
import { createHash } from 'node:crypto';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const ID_SUNSHINE_SOURCE_ID = 'id-sunshine-candidates';
export const ID_SUNSHINE_STATE = 'ID';
export const ID_SUNSHINE_API_URL =
  'https://api-sunshine.voteidaho.gov/api/PublicFilerDetails/GetCandidateDetails';

/** Allowed host strictly limited to the Sunshine API (never `run.voteidaho.gov`). */
export const ID_SUNSHINE_ALLOWED_HOST = 'api-sunshine.voteidaho.gov';
export const ID_SUNSHINE_FORBIDDEN_HOST = 'run.voteidaho.gov';

const JSON_MAX_BYTES = 20_000_000;
const DEFAULT_PAGE_SIZE = 250;
const MAX_PAGES = 200;

/** Contact and private fields present in Sunshine payloads that are never read or stored. */
export const ID_SUNSHINE_FORBIDDEN_FIELDS: readonly string[] = [
  'address',
  'mailingAddress',
  'streetAddress',
  'street',
  'city',
  'state',
  'zip',
  'zipCode',
  'email',
  'emailAddress',
  'phone',
  'phoneNumber',
  'treasurerEmail',
  'treasurerPhone',
  'treasurerAddress',
];

export type IdSunshineLocalCategory =
  'city' | 'school' | 'highway' | 'college' | 'county' | 'special_district' | 'state';

/** One contact-free Idaho Sunshine candidate record stored in the sanitized snapshot. */
export type IdSunshineCandidateRecord = {
  readonly candidateId: string;
  readonly candidateName: string;
  readonly office: string;
  readonly district: string | null;
  readonly jurisdiction: string | null;
  readonly party: string | null;
  readonly electionYear: number;
  readonly electionDate: string;
  readonly electionKind: ElectionKind;
  readonly category: IdSunshineLocalCategory;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly totalUpstreamCount: number;
  readonly records: readonly IdSunshineCandidateRecord[];
};

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/u;
const MDY_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const YEAR_RE = /\b(20\d{2})\b/u;

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

function parseDateValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = clean(raw);
  const iso = ISO_DATE_RE.exec(trimmed);
  if (iso !== null) {
    return validIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const mdy = MDY_DATE_RE.exec(trimmed);
  if (mdy !== null) {
    return validIsoDate(Number(mdy[3]), Number(mdy[1]), Number(mdy[2]));
  }
  return null;
}

function pickString(obj: Readonly<Record<string, unknown>>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim() !== '') {
      return clean(val);
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return '';
}

function stripPersonal(raw: string): string {
  return clean(raw.replace(EMAIL_RE, '').replace(PHONE_RE, ''));
}

/** Classifies an Idaho Sunshine office into its local or state category. */
export function classifyIdSunshineCategory(
  office: string,
  jurisdiction: string | null,
): IdSunshineLocalCategory {
  const hay = `${office} ${jurisdiction ?? ''}`.toLowerCase();
  if (/\b(?:highway\s+district|highway\s+commissioner)\b/u.test(hay)) return 'highway';
  if (
    /\b(?:community\s+college|junior\s+college|college\s+of\s+|north\s+idaho\s+college|college\s+of\s+(?:southern|western|eastern)\s+idaho)\b/u.test(
      hay,
    )
  ) {
    return 'college';
  }
  if (/\b(?:school|trustee\s+zone|school\s+district|board\s+of\s+trustees.*school)\b/u.test(hay)) {
    return 'school';
  }
  if (/\b(?:mayor|city\s+council|council\s*member|city\s+of\s+|alderman|municipal)\b/u.test(hay)) {
    return 'city';
  }
  if (
    /\b(?:county|sheriff|assessor|coroner|prosecuting\s+attorney|county\s+clerk|county\s+treasurer|county\s+commissioner)\b/u.test(
      hay,
    )
  ) {
    return 'county';
  }
  if (
    /\b(?:fire\s+district|water\s+district|library\s+district|cemetery|hospital\s+district|recreation\s+district|auditorium|sewer)\b/u.test(
      hay,
    )
  ) {
    return 'special_district';
  }
  return 'state';
}

/**
 * Extracts and sanitizes candidate records from one Idaho Sunshine API response page, dropping all
 * mailing addresses, emails, phones, and treasurer details in memory and filtering locally by
 * `minYear` (and optional explicit `years` set).
 */
export function extractIdSunshinePage(
  payload: unknown,
  opts: { readonly minYear: number; readonly years?: ReadonlySet<number> },
): {
  readonly items: readonly IdSunshineCandidateRecord[];
  readonly rawPageCount: number;
  readonly totalCount: number | null;
} {
  if (payload === null || typeof payload !== 'object') {
    throw new FilingFormatError('Idaho Sunshine response is not a JSON object');
  }
  const rec = payload as Record<string, unknown>;
  const data =
    rec['data'] ??
    rec['items'] ??
    rec['candidates'] ??
    rec['results'] ??
    rec['candidateDetails'] ??
    (Array.isArray(payload) ? payload : null);

  let rawArray: unknown[] | null = null;
  let totalCount: number | null = null;

  if (Array.isArray(data)) {
    rawArray = data;
  } else if (data !== null && typeof data === 'object') {
    const nested = data as Record<string, unknown>;
    const inner = nested['items'] ?? nested['candidates'] ?? nested['records'] ?? nested['data'];
    if (Array.isArray(inner)) {
      rawArray = inner;
    }
    const nestedTotal = nested['totalCount'] ?? nested['totalRecords'] ?? nested['total'];
    if (typeof nestedTotal === 'number' && Number.isFinite(nestedTotal)) {
      totalCount = nestedTotal;
    }
  }

  if (totalCount === null) {
    const topTotal = rec['totalCount'] ?? rec['totalRecords'] ?? rec['total'];
    if (typeof topTotal === 'number' && Number.isFinite(topTotal)) {
      totalCount = topTotal;
    }
  }

  if (rawArray === null) {
    throw new FilingFormatError('Idaho Sunshine response is missing candidate array');
  }

  const items: IdSunshineCandidateRecord[] = [];
  for (const entry of rawArray) {
    if (entry === null || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;

    const fullName = stripPersonal(
      pickString(row, ['candidateName', 'ballotName', 'filerName', 'fullName', 'name']),
    );
    const first = stripPersonal(pickString(row, ['firstName', 'candidateFirstName']));
    const last = stripPersonal(pickString(row, ['lastName', 'candidateLastName']));
    const candidateName = fullName !== '' ? fullName : clean(`${first} ${last}`);
    if (candidateName === '' || looksPersonal(candidateName)) continue;

    const office = stripPersonal(
      pickString(row, ['office', 'officeName', 'officeSought', 'officeTitle']),
    );
    if (office === '' || looksPersonal(office)) continue;

    const districtRaw = stripPersonal(
      pickString(row, ['district', 'districtName', 'seat', 'zone', 'subDistrict']),
    );
    const jurisdictionRaw = stripPersonal(
      pickString(row, [
        'jurisdiction',
        'jurisdictionName',
        'county',
        'countyName',
        'entityName',
        'municipality',
      ]),
    );
    const district = districtRaw !== '' && !looksPersonal(districtRaw) ? districtRaw : null;
    const jurisdiction =
      jurisdictionRaw !== '' && !looksPersonal(jurisdictionRaw) ? jurisdictionRaw : null;

    const electionDateRaw = parseDateValue(row['electionDate']);
    const electionYearField = pickString(row, ['electionYear', 'year', 'electionCycle', 'cycle']);
    const electionName = pickString(row, ['electionName', 'election', 'electionType']);
    const yearMatch =
      YEAR_RE.exec(electionYearField) ??
      YEAR_RE.exec(electionDateRaw ?? '') ??
      YEAR_RE.exec(electionName);
    if (yearMatch === null) continue;
    const electionYear = Number(yearMatch[1]);
    if (electionYear < opts.minYear) continue;
    if (opts.years !== undefined && !opts.years.has(electionYear)) continue;

    const isPrimary = /\bprimary\b/iu.test(electionName);
    const electionKind: ElectionKind = isPrimary ? 'primary' : 'general';
    const electionDate = electionDateRaw ?? novemberElectionDay(electionYear);

    const partyRaw = stripPersonal(pickString(row, ['party', 'partyName', 'partyAffiliation']));
    const party = partyRaw !== '' && !looksPersonal(partyRaw) ? partyRaw : null;

    const candidateId =
      pickString(row, ['candidateId', 'filerId', 'id', 'campaignId']) ||
      `ID-${String(electionYear)}-${candidateName.toLowerCase()}-${office.toLowerCase()}`;

    items.push({
      candidateId,
      candidateName,
      office,
      district,
      jurisdiction,
      party,
      electionYear,
      electionDate,
      electionKind,
      category: classifyIdSunshineCategory(office, jurisdiction),
    });
  }

  return { items, rawPageCount: rawArray.length, totalCount };
}

/** Pure: parses the sanitized Idaho Sunshine v1 JSON snapshot into `committee_registered` rows. */
export function parseIdSunshineCandidates(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw)) as unknown;
  } catch {
    throw new FilingFormatError('Idaho Sunshine snapshot is not valid JSON');
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('Idaho Sunshine snapshot does not match version 1 schema');
  }

  const snapshot = parsed as SanitizedSnapshot;
  const rows: ParsedFiling[] = [];
  const seen = new Map<string, string>();
  const partyLabels = new Set<string>();
  let errors = 0;
  let withheld = 0;

  for (const rec of snapshot.records) {
    if (rec.electionDate < parse.today) {
      withheld += 1;
      continue;
    }
    if (rec.party !== null && rec.party !== '') {
      partyLabels.add(rec.party);
    }

    const officeText = [rec.office, rec.jurisdiction, rec.district]
      .filter((part): part is string => part !== null && part !== '')
      .join(', ');
    const nameFormat: 'last_first' | 'first_last' = rec.candidateName.includes(',')
      ? 'last_first'
      : 'first_last';

    // Strictly `committee_registered` (pre-filing campaign registration — NEVER `filed`).
    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.district,
      jurisdiction_text: rec.jurisdiction,
      party: rec.party === null ? null : filingParty(rec.party),
      filed_on: null,
      status: 'committee_registered',
      election_date: rec.electionDate,
      source_url: ID_SUNSHINE_API_URL,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: ID_SUNSHINE_STATE,
      source: ID_SUNSHINE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const plain = JSON.stringify({ row, electionKind: rec.electionKind, officeHint: null });
    const before = seen.get(key);
    if (before !== undefined) {
      if (before !== plain) errors += 1;
      continue;
    }
    seen.set(key, plain);
    rows.push({
      row,
      electionKind: rec.electionKind,
      officeHint: null,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: ['committee_registered'],
    withheld,
    ...(rows.length === 0 && errors === 0 ? { listedEmpty: true } : {}),
  };
}

function mapSunshineRefusal(
  answer: Exclude<Awaited<ReturnType<typeof readInMemory>>, { readonly kind: 'read' }>,
): FilingFetchError {
  if (answer.kind === 'challenge') return new FilingFetchError('challenge');
  if (answer.kind === 'disallowed') return new FilingFetchError('disallowed');
  if (answer.kind === 'error' && answer.status === 403) return new FilingFetchError('disallowed');
  return new FilingFetchError('fetch_failed');
}

/**
 * Paginates ALL pages of `POST https://api-sunshine.voteidaho.gov/api/PublicFilerDetails/GetCandidateDetails`,
 * filters locally by election year (covering 2027 & 2029 local cycles), strips all personal
 * contact data in memory, and writes a deterministic v1 JSON snapshot (returning null on identical
 * same-day re-run).
 */
export async function fetchIdSunshineCandidates(
  ctx: AdapterContext,
  opts: {
    readonly pageSize?: number;
    readonly minYear?: number;
    readonly years?: ReadonlySet<number>;
  } = {},
): Promise<RawSnapshot | null> {
  const apiUrl = new URL(ID_SUNSHINE_API_URL);
  if (apiUrl.hostname.toLowerCase() !== ID_SUNSHINE_ALLOWED_HOST) {
    throw new FilingFetchError('disallowed', 'unexpected Idaho Sunshine host');
  }

  const pageSize = opts.pageSize ?? DEFAULT_PAGE_SIZE;
  const minYear = opts.minYear ?? Math.max(2027, ctx.run.now.getUTCFullYear());
  const byId = new Map<string, IdSunshineCandidateRecord>();
  let totalUpstreamCount = 0;
  let seenRawCount = 0;

  for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber += 1) {
    const requestPayload = JSON.stringify({
      pageNumber,
      pageSize,
    });
    const answer = await readInMemory(
      ctx.run.fetcher,
      {
        url: ID_SUNSHINE_API_URL,
        class: 'adapter',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: new TextEncoder().encode(requestPayload),
        state: ID_SUNSHINE_STATE,
        purpose: `snapshot:${ID_SUNSHINE_SOURCE_ID}`,
      },
      JSON_MAX_BYTES,
    );
    if (answer.kind !== 'read') {
      throw mapSunshineRefusal(answer);
    }

    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(answer.bytes).toString('utf8')) as unknown;
    } catch {
      throw new FilingFetchError('fetch_failed', 'Idaho Sunshine returned non-JSON payload');
    }

    let page: ReturnType<typeof extractIdSunshinePage>;
    try {
      page = extractIdSunshinePage(json, { minYear, ...(opts.years ? { years: opts.years } : {}) });
    } catch {
      throw new FilingFetchError('fetch_failed', 'Idaho Sunshine response shape changed');
    }

    if (page.totalCount !== null) {
      totalUpstreamCount = page.totalCount;
    }
    for (const item of page.items) {
      const dedupeKey = `${String(item.electionYear)}|${item.candidateId}|${item.office.toLowerCase()}`;
      if (!byId.has(dedupeKey)) {
        byId.set(dedupeKey, item);
      }
    }

    seenRawCount += page.rawPageCount;
    if (page.rawPageCount === 0 || page.rawPageCount < pageSize) {
      break;
    }
    if (totalUpstreamCount > 0 && seenRawCount >= totalUpstreamCount) {
      break;
    }
  }

  const records = [...byId.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.candidateId, b.candidateId) ||
      byteOrder(a.office, b.office) ||
      byteOrder(a.candidateName, b.candidateName),
  );

  const snapshotPayload: SanitizedSnapshot = {
    version: 1,
    totalUpstreamCount: totalUpstreamCount > 0 ? totalUpstreamCount : seenRawCount,
    records,
  };
  const body = new Uint8Array(Buffer.from(JSON.stringify(snapshotPayload), 'utf8'));
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: ID_SUNSHINE_STATE,
    source: ID_SUNSHINE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: ID_SUNSHINE_API_URL,
    status: 200,
    parts: [ID_SUNSHINE_API_URL],
  });
}

export const idSunshineCandidates: FilingAdapter = {
  id: ID_SUNSHINE_SOURCE_ID,
  state: ID_SUNSHINE_STATE,
  class: 'form_driven',
  conditional: false,
  coversLocalOffices: true,
  fetch: fetchIdSunshineCandidates,
  parse: parseIdSunshineCandidates,
};
