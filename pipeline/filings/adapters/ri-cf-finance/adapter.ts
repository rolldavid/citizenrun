// Rhode Island Board of Elections Campaign Finance candidate committee registrations adapter
// (`ri-cf-finance`): reads the Board's public candidate committee registration export from
// `ricampaignfinance.com` (CSV or HTML table) strictly in memory (`transientStream: true`), strips
// all private contact, address, phone, email, and treasurer columns before writing a contact-free
// v1 JSON snapshot, and emits `committee_registered`.
import { createHash } from 'node:crypto';
import { load as loadHtml } from 'cheerio';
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

export const RI_CF_FINANCE_SOURCE_ID = 'ri-cf-finance';
export const RI_CF_FINANCE_STATE = 'RI';

export const RI_CF_FILINGS_URL = 'https://ricampaignfinance.com/RIPublic/Filings.aspx';
export const RI_CF_PUBLIC_PORTAL = 'https://ricampaignfinance.com/RIPublic/';

/** Private contact / treasurer / bank columns stripped in memory and never stored. */
export const RI_CF_FORBIDDEN_COLUMNS: readonly string[] = [
  'Address',
  'StreetAddress',
  'City',
  'State',
  'Zip',
  'Phone',
  'Email',
  'TreasurerName',
  'TreasurerAddress',
  'TreasurerPhone',
  'TreasurerEmail',
  'BankName',
];

const MAX_BYTES = 32_000_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const MDY_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const YEAR_RE = /\b(20\d{2})\b/u;
const RI_LOCAL_OFFICE_RE =
  /\b(?:mayor|city\s+council|town\s+council|council(?:or|lor|member)?|municipal|city|town|village|school\s+(?:board|committee)|board\s+of\s+education|county|sheriff|moderator|clerk|fire|water|district\s+commissioner|town\s+treasurer|city\s+treasurer)\b/iu;
const RI_STATE_OR_FEDERAL_OFFICE_RE =
  /\b(?:governor|lieutenant\s+governor|lt\.?\s+governor|secretary\s+of\s+state|attorney\s+general|general\s+treasurer|state\s+senat(?:e|or)|state\s+(?:house|rep(?:resentative)?)|general\s+assembly|u\.?s\.?\s+(?:senat(?:e|or)|rep(?:resentative)?|house|congress)|united\s+states)\b|^(?:senate|senator|house|representative|treasurer)$/iu;

/** One contact-free Rhode Island campaign-finance candidate record stored in the sanitized snapshot. */
export type RiCfCandidateRecord = {
  readonly orgId: string;
  readonly candidateName: string;
  readonly office: string;
  readonly district: string | null;
  readonly municipality: string | null;
  readonly party: string | null;
  readonly electionYear: number;
  readonly registeredOn: string | null;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly RiCfCandidateRecord[];
};

const PARTY_MAP: Readonly<Record<string, string | null>> = {
  dem: 'democratic',
  democrat: 'democratic',
  democratic: 'democratic',
  d: 'democratic',
  rep: 'republican',
  republican: 'republican',
  r: 'republican',
  ind: 'independent',
  independent: 'independent',
  i: 'independent',
  lib: 'libertarian',
  libertarian: 'libertarian',
  green: 'green',
  nonpartisan: 'nonpartisan',
  'non-partisan': 'nonpartisan',
  '': null,
};

const RI_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  governor: 'governor',
  'lieutenant governor': 'statewide-executive-other',
  'lt governor': 'statewide-executive-other',
  'secretary of state': 'secretary-of-state',
  'attorney general': 'attorney-general',
  'general treasurer': 'state-treasurer',
  treasurer: 'state-treasurer',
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

function parseRiDate(raw: string): string | null {
  const value = raw.trim();
  if (value === '') return null;
  if (ISO_DATE_RE.test(value) && IsoDateSchema.safeParse(value).success) return value;
  const mdy = MDY_DATE_RE.exec(value);
  if (mdy !== null) {
    const iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

function mapRiParty(raw: string | null): string | null {
  if (raw === null) return null;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(PARTY_MAP, key) ? (PARTY_MAP[key] ?? null) : null;
}

/** Resolves a Rhode Island candidate committee record to a single `ParseContext` office slug, or null. */
export function resolveRiCfOffice(
  record: Pick<RiCfCandidateRecord, 'office' | 'district' | 'municipality'>,
  parse: ParseContext,
): string | null {
  const normOffice = normaliseOfficeText(record.office);
  const active = parse.offices.filter((o) => !o.placeholder);

  for (const [label, officeTypeId] of Object.entries(RI_STATEWIDE_OFFICES)) {
    if (normOffice === label || normOffice.startsWith(`${label} `)) {
      const matches = active.filter(
        (o) =>
          o.officeTypeId === officeTypeId &&
          (officeTypeId !== 'statewide-executive-other' ||
            normaliseOfficeText(o.title).includes('lieutenant')),
      );
      if (matches.length === 1) return matches[0]?.slug ?? null;
    }
  }

  if (
    /\b(?:state\s+)?senat/iu.test(normOffice) ||
    /\b(?:state\s+)?(?:rep|house)/iu.test(normOffice)
  ) {
    const isSenate = /\bsenat/iu.test(normOffice);
    const officeTypeId = isSenate ? 'state-senate' : 'state-house';
    const distToken = (record.district ?? normOffice).replace(/\D+/gu, '');
    if (distToken === '') return null;
    const districtKey = `tiger:${isSenate ? 'sldu' : 'sldl'}:44${distToken.padStart(3, '0')}`;
    const matches = active.filter(
      (o) => o.officeTypeId === officeTypeId && o.districtKey === districtKey,
    );
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  if (record.municipality !== null) {
    const normMuni = normaliseOfficeText(record.municipality);
    const jurKeys = new Set(
      parse.jurisdictions
        .filter((j) => {
          const n = normaliseOfficeText(j.name);
          return n === normMuni || n === `${normMuni} city` || n === `${normMuni} town`;
        })
        .map((j) => j.key),
    );
    if (jurKeys.size > 0) {
      const localType = /\bmayor\b/iu.test(normOffice)
        ? 'mayor'
        : /\bschool\s+committee|school\s+board\b/iu.test(normOffice)
          ? 'school-board'
          : /\b(?:city|town)\s+council\b/iu.test(normOffice)
            ? 'city-council'
            : null;
      if (localType !== null) {
        const matches = active.filter(
          (o) => o.officeTypeId === localType && jurKeys.has(o.jurisdictionKey),
        );
        if (matches.length === 1) return matches[0]?.slug ?? null;
      }
    }
  }

  return null;
}

/** True only for even-year Rhode Island state or federal offices; never for local/municipal offices. */
function isRiStateOrFederalOffice(office: string, municipality: string | null): boolean {
  const norm = normaliseOfficeText(office);
  if (municipality !== null) return false;
  if (RI_LOCAL_OFFICE_RE.test(norm)) return false;
  return RI_STATE_OR_FEDERAL_OFFICE_RE.test(norm);
}

function extractRecordsFromTableRows(
  rows: readonly Readonly<Record<string, string>>[],
  minYear: number,
): RiCfCandidateRecord[] {
  const byKey = new Map<string, RiCfCandidateRecord>();

  for (const raw of rows) {
    const entityType = pickCell(raw, [
      'committee_type',
      'filer_type',
      'entity_type',
      'type',
    ]).toLowerCase();
    if (entityType !== '' && (entityType.includes('pac') || entityType.includes('party'))) {
      continue;
    }
    const status = pickCell(raw, ['status', 'committee_status', 'filer_status']).toLowerCase();
    if (
      status.includes('dissolved') ||
      status.includes('terminated') ||
      status.includes('inactive') ||
      status.includes('closed')
    ) {
      continue;
    }

    const office = pickCell(raw, ['office', 'office_sought', 'office_name', 'office_title']);
    if (office === '') continue;

    const first = pickCell(raw, ['first_name', 'candidate_first_name']);
    const last = pickCell(raw, ['last_name', 'candidate_last_name']);
    const candidateName =
      first !== '' && last !== ''
        ? `${first} ${last}`
        : pickCell(raw, ['candidate_name', 'filer_name', 'organization_name', 'name']);
    if (candidateName === '' || looksPersonal(candidateName)) continue;

    const orgId =
      pickCell(raw, ['org_id', 'committee_id', 'filer_id', 'candidate_id', 'id']) ||
      `RI-${candidateName.toLowerCase()}`;
    const district = pickCell(raw, ['district', 'district_number', 'ward']) || null;
    const municipality =
      pickCell(raw, ['municipality', 'city_town', 'town', 'jurisdiction']) || null;
    const party = pickCell(raw, ['party', 'party_affiliation']) || null;
    const registeredOn = parseRiDate(
      pickCell(raw, ['date_filed', 'filed_date', 'registration_date', 'organization_date']),
    );
    const yearRaw = pickCell(raw, ['election_year', 'election_cycle', 'cycle', 'year']);
    const yearMatch =
      YEAR_RE.exec(yearRaw) ?? (registeredOn !== null ? YEAR_RE.exec(registeredOn) : null);
    const parsedYear = yearMatch !== null ? Number(yearMatch[1]) : minYear;
    const electionYear =
      parsedYear % 2 === 0
        ? parsedYear
        : isRiStateOrFederalOffice(office, municipality)
          ? parsedYear + 1
          : parsedYear;
    if (electionYear < minYear) continue;

    const key = `${orgId}|${office.toUpperCase()}|${String(electionYear)}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        orgId,
        candidateName,
        office,
        district,
        municipality,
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

/**
 * Extracts contact-free candidate committee records from either a Rhode Island BOE CSV export or
 * an HTML filings table, stripping all address/phone/email/treasurer columns in memory.
 */
export function extractRiCfCandidates(bodyText: string, minYear: number): RiCfCandidateRecord[] {
  const trimmed = bodyText.trim();
  if (trimmed === '') {
    throw new FilingFormatError('empty RI campaign finance body');
  }

  if (trimmed.startsWith('<')) {
    const $ = loadHtml(trimmed);
    const tables = $('table').toArray();
    const rowObjects: Record<string, string>[] = [];
    for (const table of tables) {
      const trs = $(table).find('tr').toArray();
      if (trs.length < 2) continue;
      const headers = $(trs[0])
        .find('th, td')
        .toArray()
        .map((cell) => normaliseHeader($(cell).text()));
      if (
        !headers.some((h) => h.includes('office')) ||
        !headers.some((h) => h.includes('name') || h.includes('candidate'))
      ) {
        continue;
      }
      for (const tr of trs.slice(1)) {
        const cells = $(tr)
          .find('td')
          .toArray()
          .map((cell) => clean($(cell).text()));
        if (cells.length === 0) continue;
        const obj: Record<string, string> = {};
        headers.forEach((h, idx) => {
          if (h !== '') obj[h] = cells[idx] ?? '';
        });
        rowObjects.push(obj);
      }
    }
    if (rowObjects.length === 0) {
      throw new FilingFormatError('RI campaign finance HTML contains no candidate table');
    }
    return extractRecordsFromTableRows(rowObjects, minYear);
  }

  let records: Record<string, string>[];
  try {
    records = parseCsv<Record<string, string>>(bodyText, {
      columns: (header: string[]) => header.map(normaliseHeader),
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    throw new FilingFormatError('RI campaign finance response is not valid CSV');
  }
  return extractRecordsFromTableRows(records, minYear);
}

/** Parses sanitized Rhode Island candidate records into allow-listed `ParsedFiling` rows. */
export function parseRiCfRecords(
  records: readonly RiCfCandidateRecord[],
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
      rec.municipality !== null ? rec.municipality : null,
    ]
      .filter((part): part is string => part !== null)
      .join(', ');

    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.district,
      jurisdiction_text: rec.municipality,
      party: mapRiParty(rec.party),
      filed_on: rec.registeredOn,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: RI_CF_FILINGS_URL,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const officeHint = resolveRiCfOffice(rec, parse);
    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: RI_CF_FINANCE_STATE,
      source: RI_CF_FINANCE_SOURCE_ID,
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

/** Parses the sanitized v1 JSON snapshot written by `fetchRiCfFinance`. */
export function parseRiCfFinance(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('RI campaign finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('RI campaign finance snapshot does not match version 1 schema');
  }
  return parseRiCfRecords((parsed as SanitizedSnapshot).records, parse);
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

/**
 * Streams Rhode Island Board of Elections candidate committee registrations strictly in memory,
 * strips all contact/treasurer fields, and writes only the sanitized v1 JSON snapshot.
 */
export async function fetchRiCfFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const pipeline = fetcher as Partial<PipelineFetcher>;
  const host = new URL(RI_CF_FILINGS_URL).hostname.toLowerCase();
  if (typeof pipeline.isForbidden === 'function' && pipeline.isForbidden(host)) {
    throw new FilingFetchError('disallowed');
  }
  const minYear = Number(ctx.parse.today.slice(0, 4));
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  let result: StreamResult;
  try {
    result = await fetcher.stream(
      {
        url: RI_CF_FILINGS_URL,
        class: 'adapter',
        state: RI_CF_FINANCE_STATE,
        purpose: `stream:${RI_CF_FINANCE_SOURCE_ID}`,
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

  const bodyText = Buffer.concat(chunks).toString('utf8');
  const records = extractRiCfCandidates(bodyText, minYear);
  const payload: SanitizedSnapshot = { version: 1, records };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: RI_CF_FINANCE_STATE,
    source: RI_CF_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: RI_CF_FILINGS_URL,
    status: 200,
  });
}

export function createRiCfFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: RI_CF_FINANCE_SOURCE_ID,
    state: RI_CF_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchRiCfFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseRiCfFinance,
  };
}

export const riCfFinance: FilingAdapter = createRiCfFinance({ fetcher: null });
