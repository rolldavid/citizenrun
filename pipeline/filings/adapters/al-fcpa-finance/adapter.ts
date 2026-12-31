// Alabama Secretary of State Fair Campaign Practices Act (FCPA) candidate committee registrations
// adapter (`al-fcpa-finance`): reads the FCPA public candidate/committee CSV download strictly in
// memory (`transientStream: true`), strips all donor, address, phone, email, and treasurer columns
// before persisting a contact-free v1 JSON snapshot, and emits `committee_registered`.
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { ForbiddenHostError } from '../../../lib/fetch/errors.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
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

export const AL_FCPA_FINANCE_SOURCE_ID = 'al-fcpa-finance';
export const AL_FCPA_FINANCE_STATE = 'AL';

export const AL_FCPA_DOWNLOAD_PAGE = 'https://fcpa.alabamavotes.gov/PublicSite/DataDownload.aspx';
export const AL_FCPA_CANDIDATES_CSV_URL =
  'https://fcpa.alabamavotes.gov/PublicSite/Resources/BulkDataFiles/CandidateCommitteeList.csv';

/** Non-public / donor / contact columns stripped in memory and never stored. */
export const AL_FCPA_FORBIDDEN_COLUMNS: readonly string[] = [
  'Address',
  'Address1',
  'Address2',
  'City',
  'State',
  'Zip',
  'Phone',
  'Email',
  'TreasurerName',
  'TreasurerAddress',
  'ContributorName',
  'ContributorAddress',
  'Employer',
  'Occupation',
  'ContributionAmount',
];

const MAX_BYTES = 48_000_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const MDY_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const YEAR_RE = /\b(20\d{2})\b/u;
const AL_LOCAL_OFFICE_RE =
  /\b(?:mayor|city\s+council|town\s+council|council(?:or|lor|member)?|alderman|municipal|city|town|village|school\s+board|board\s+of\s+education|county|sheriff|district\s+attorney|tax\s+assessor|tax\s+collector|revenue\s+commissioner|probate|coroner|constable|circuit\s+clerk|circuit\s+judge|district\s+judge)\b/iu;
const AL_STATE_OR_FEDERAL_OFFICE_RE =
  /\b(?:governor|lieutenant\s+governor|lt\.?\s+governor|attorney\s+general|secretary\s+of\s+state|state\s+treasurer|state\s+auditor|commissioner\s+of\s+agriculture|public\s+service\s+commission(?:er)?|supreme\s+court|associate\s+justice|chief\s+justice|court\s+of\s+(?:civil|criminal)\s+appeals|state\s+senat(?:e|or)|state\s+(?:house|rep(?:resentative)?)|u\.?s\.?\s+(?:senat(?:e|or)|rep(?:resentative)?|house|congress)|united\s+states)\b|^(?:senate|senator|house|representative)$/iu;

/** One contact-free Alabama FCPA candidate committee record stored in the sanitized snapshot. */
export type AlFcpaCandidateRecord = {
  readonly orgId: string;
  readonly candidateName: string;
  readonly office: string;
  readonly district: string | null;
  readonly county: string | null;
  readonly party: string | null;
  readonly electionYear: number;
  readonly registeredOn: string | null;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly AlFcpaCandidateRecord[];
};

const PARTY_MAP: Readonly<Record<string, string | null>> = {
  dem: 'democratic',
  democrat: 'democratic',
  democratic: 'democratic',
  d: 'democratic',
  rep: 'republican',
  republican: 'republican',
  r: 'republican',
  lib: 'libertarian',
  libertarian: 'libertarian',
  ind: 'independent',
  independent: 'independent',
  nonpartisan: 'nonpartisan',
  'non-partisan': 'nonpartisan',
  np: 'nonpartisan',
  '': null,
};

const AL_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  governor: 'governor',
  'lieutenant governor': 'statewide-executive-other',
  'lt governor': 'statewide-executive-other',
  'attorney general': 'attorney-general',
  'secretary of state': 'secretary-of-state',
  'state treasurer': 'state-treasurer',
  'state auditor': 'statewide-executive-other',
  'commissioner of agriculture and industries': 'statewide-executive-other',
  'public service commission': 'utility-commission',
  'public service commissioner': 'utility-commission',
  'supreme court': 'state-appellate-judge',
  'associate justice': 'state-appellate-judge',
  'chief justice': 'state-appellate-judge',
};

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function normaliseHeader(name: string): string {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_|_$/gu, '');
}

function pickCell(row: Readonly<Record<string, string>>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = row[key];
    if (val !== undefined && val.trim() !== '') {
      return clean(val);
    }
  }
  return '';
}

function parseAlDate(raw: string): string | null {
  const value = raw.trim();
  if (value === '') return null;
  if (ISO_DATE_RE.test(value) && IsoDateSchema.safeParse(value).success) {
    return value;
  }
  const mdy = MDY_DATE_RE.exec(value);
  if (mdy !== null) {
    const iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

function mapAlParty(raw: string | null): string | null {
  if (raw === null) return null;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(PARTY_MAP, key) ? (PARTY_MAP[key] ?? null) : null;
}

function isCandidateCommittee(committeeType: string): boolean {
  if (committeeType === '') return true;
  const lower = committeeType.toLowerCase();
  if (lower.includes('pac') || lower.includes('political action') || lower.includes('party')) {
    return false;
  }
  return lower.includes('candidate') || lower.includes('principal campaign') || lower === 'pcc';
}

function isActiveStatus(status: string): boolean {
  if (status === '') return true;
  const lower = status.toLowerCase();
  return (
    !lower.includes('dissolved') &&
    !lower.includes('terminated') &&
    !lower.includes('closed') &&
    !lower.includes('inactive')
  );
}

/**
 * Resolves an Alabama FCPA office record against `ParseContext` offices (statewide, legislative,
 * and county/local offices). Returns the unique office slug or null.
 */
export function resolveAlFcpaOffice(
  record: Pick<AlFcpaCandidateRecord, 'office' | 'district' | 'county'>,
  parse: ParseContext,
): string | null {
  const normOffice = normaliseOfficeText(record.office);
  const active = parse.offices.filter((o) => !o.placeholder);

  for (const [label, officeTypeId] of Object.entries(AL_STATEWIDE_OFFICES)) {
    if (normOffice === label || normOffice.startsWith(`${label} `)) {
      const matches = active.filter(
        (o) =>
          o.officeTypeId === officeTypeId &&
          (officeTypeId !== 'statewide-executive-other' ||
            normaliseOfficeText(o.title).includes(label)),
      );
      if (matches.length === 1) return matches[0]?.slug ?? null;
    }
  }

  if (
    /\b(?:state\s+)?senat/iu.test(normOffice) ||
    /\b(?:state\s+)?(?:house|rep)/iu.test(normOffice)
  ) {
    const isSenate = /\bsenat/iu.test(normOffice);
    const officeTypeId = isSenate ? 'state-senate' : 'state-house';
    const distToken = (record.district ?? normOffice).replace(/\D+/gu, '');
    if (distToken === '') return null;
    const districtKey = `tiger:${isSenate ? 'sldu' : 'sldl'}:01${distToken.padStart(3, '0')}`;
    const matches = active.filter(
      (o) => o.officeTypeId === officeTypeId && o.districtKey === districtKey,
    );
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  if (record.county !== null) {
    const countyNorm = normaliseOfficeText(
      /county$/iu.test(record.county) ? record.county : `${record.county} County`,
    );
    const jurKeys = new Set(
      parse.jurisdictions
        .filter((j) => normaliseOfficeText(j.name) === countyNorm)
        .map((j) => j.key),
    );
    if (jurKeys.size > 0) {
      const countyType = /\bsheriff\b/iu.test(normOffice)
        ? 'sheriff'
        : /\bcounty\s+commission/iu.test(normOffice)
          ? 'county-commission'
          : /\bdistrict\s+attorney\b/iu.test(normOffice)
            ? 'district-attorney'
            : /\b(?:tax\s+assessor|revenue\s+commissioner)\b/iu.test(normOffice)
              ? 'county-assessor'
              : /\btax\s+collector\b/iu.test(normOffice)
                ? 'county-treasurer'
                : /\bboard\s+of\s+education|school\s+board\b/iu.test(normOffice)
                  ? 'school-board'
                  : null;
      if (countyType !== null) {
        const matches = active.filter(
          (o) => o.officeTypeId === countyType && jurKeys.has(o.jurisdictionKey),
        );
        if (matches.length === 1) return matches[0]?.slug ?? null;
      }
    }
  }

  return null;
}

/** True only for even-year Alabama state or federal offices; never for local/county offices. */
function isAlStateOrFederalOffice(office: string, county: string | null): boolean {
  const norm = normaliseOfficeText(office);
  if (county !== null) return false;
  if (AL_LOCAL_OFFICE_RE.test(norm)) return false;
  return AL_STATE_OR_FEDERAL_OFFICE_RE.test(norm);
}

/**
 * Parses raw Alabama FCPA CSV text strictly in memory, ignoring all donor/address/contact columns
 * and returning deduplicated, sorted `AlFcpaCandidateRecord` rows.
 */
export function extractAlFcpaCandidatesFromCsv(
  csvText: string,
  minYear: number,
): AlFcpaCandidateRecord[] {
  const trimmed = csvText.trim();
  if (trimmed === '') {
    throw new FilingFormatError('empty AL FCPA CSV body');
  }
  if (trimmed.startsWith('<')) {
    throw new FilingFormatError('expected AL FCPA CSV, received HTML');
  }
  let records: Record<string, string>[];
  try {
    records = parseCsv<Record<string, string>>(csvText, {
      columns: (header: string[]) => header.map(normaliseHeader),
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    throw new FilingFormatError('AL FCPA response is not valid CSV');
  }

  const byKey = new Map<string, AlFcpaCandidateRecord>();
  for (const raw of records) {
    const committeeType = pickCell(raw, ['committee_type', 'filer_type', 'org_type']);
    if (!isCandidateCommittee(committeeType)) continue;
    const status = pickCell(raw, ['committee_status', 'status', 'filer_status']);
    if (!isActiveStatus(status)) continue;

    const office = pickCell(raw, ['office', 'office_sought', 'office_name', 'office_title']);
    if (office === '') continue;

    const first = pickCell(raw, ['candidate_first_name', 'first_name']);
    const last = pickCell(raw, ['candidate_last_name', 'last_name']);
    const combined =
      first !== '' && last !== ''
        ? `${first} ${last}`
        : pickCell(raw, ['candidate_name', 'filer_name', 'name']);
    if (combined === '' || looksPersonal(combined)) continue;

    const orgId =
      pickCell(raw, ['org_id', 'committee_id', 'filer_id', 'candidate_id', 'id']) ||
      `AL-${combined.toLowerCase()}`;
    const district = pickCell(raw, ['district', 'district_number', 'place', 'seat']) || null;
    const county = pickCell(raw, ['county', 'county_name', 'jurisdiction']) || null;
    const party = pickCell(raw, ['party', 'political_party', 'party_affiliation']) || null;
    const registeredOn = parseAlDate(
      pickCell(raw, ['registered_date', 'registration_date', 'date_registered', 'filed_date']),
    );

    const yearRaw = pickCell(raw, ['election_year', 'election_cycle', 'cycle', 'year']);
    const yearMatch =
      YEAR_RE.exec(yearRaw) ?? (registeredOn !== null ? YEAR_RE.exec(registeredOn) : null);
    const parsedYear = yearMatch !== null ? Number(yearMatch[1]) : minYear;
    const electionYear =
      parsedYear % 2 === 0
        ? parsedYear
        : isAlStateOrFederalOffice(office, county)
          ? parsedYear + 1
          : parsedYear;
    if (electionYear < minYear) continue;

    const key = `${orgId}|${office.toUpperCase()}|${String(electionYear)}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        orgId,
        candidateName: combined,
        office,
        district,
        county,
        party,
        electionYear,
        registeredOn,
      });
    }
  }

  return [...byKey.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.orgId, b.orgId) ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

/** Parses contact-free Alabama FCPA records into allow-listed `ParsedFiling` rows. */
export function parseAlFcpaRecords(
  records: readonly AlFcpaCandidateRecord[],
  parse: ParseContext,
): ParseResult {
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>(['committee_registered']);
  let errors = 0;
  let withheld = 0;

  for (const rec of records) {
    if (rec.office.trim() === '') {
      withheld += 1;
      continue;
    }
    const electionDate = novemberElectionDay(rec.electionYear);
    if (electionDate < parse.today) {
      withheld += 1;
      continue;
    }
    if (rec.party !== null && rec.party !== '') {
      partyLabels.add(rec.party);
    }

    const nameFormat: 'last_first' | 'first_last' = rec.candidateName.includes(',')
      ? 'last_first'
      : 'first_last';
    const officeText = [
      rec.office.trim(),
      rec.district !== null ? `District ${rec.district}` : null,
      rec.county !== null ? rec.county : null,
    ]
      .filter((part): part is string => part !== null)
      .join(', ');

    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.district,
      jurisdiction_text: rec.county,
      party: mapAlParty(rec.party),
      filed_on: rec.registeredOn,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: AL_FCPA_DOWNLOAD_PAGE,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const officeHint = resolveAlFcpaOffice(rec, parse);
    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: AL_FCPA_FINANCE_STATE,
      source: AL_FCPA_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { row, electionKind, officeHint, facts: [] });
    } else if (JSON.stringify(seen.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld,
  };
}

/** Parses the sanitized v1 JSON snapshot written by `fetchAlFcpaFinance`. */
export function parseAlFcpaFinance(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('AL FCPA finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('AL FCPA finance snapshot does not match version 1 schema');
  }
  return parseAlFcpaRecords((parsed as SanitizedSnapshot).records, parse);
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

async function readTransientText(fetcher: Fetcher, url: string): Promise<string> {
  const pipeline = fetcher as Partial<PipelineFetcher>;
  const host = new URL(url).hostname.toLowerCase();
  if (typeof pipeline.isForbidden === 'function' && pipeline.isForbidden(host)) {
    throw new FilingFetchError('disallowed');
  }
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  let result: StreamResult;
  try {
    result = await fetcher.stream(
      {
        url,
        class: 'adapter',
        state: AL_FCPA_FINANCE_STATE,
        purpose: `stream:${AL_FCPA_FINANCE_SOURCE_ID}`,
        maxBytes: MAX_BYTES,
        transientStream: true,
      },
      async (body, meta) => {
        responseMeta = meta;
        if (meta.status !== 200) return 'abort';
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
  } catch (error) {
    if (error instanceof ForbiddenHostError) {
      throw new FilingFetchError('disallowed');
    }
    throw error;
  }
  if (result.kind !== 'streamed') {
    throw streamError(result);
  }
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Streams Alabama FCPA candidate committee CSV strictly in memory, strips all donor/contact
 * columns, and writes only the sanitized v1 JSON snapshot.
 */
export async function fetchAlFcpaFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const minYear = Number(ctx.parse.today.slice(0, 4));
  const csvText = await readTransientText(fetcher, AL_FCPA_CANDIDATES_CSV_URL);
  const records = extractAlFcpaCandidatesFromCsv(csvText, minYear);
  const payload: SanitizedSnapshot = { version: 1, records };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: AL_FCPA_FINANCE_STATE,
    source: AL_FCPA_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: AL_FCPA_CANDIDATES_CSV_URL,
    status: 200,
  });
}

export function createAlFcpaFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: AL_FCPA_FINANCE_SOURCE_ID,
    state: AL_FCPA_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchAlFcpaFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseAlFcpaFinance,
  };
}

export const alFcpaFinance: FilingAdapter = createAlFcpaFinance({ fetcher: null });
