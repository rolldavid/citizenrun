// Massachusetts Office of Campaign and Political Finance (OCPF) candidate registrations adapter
// (`ma-ocpf-finance`): reads OCPF public candidate committee registrations (from `ocpf.us` public
// candidate CSV/JSON feeds or `reports.txt` TSV candidate records) strictly in memory
// (`transientStream: true`), strips all private contact, address, phone, email, depository bank,
// reimbursee, and vendor columns before persisting a contact-free v1 JSON snapshot, and emits
// `committee_registered`.
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import { MA_OCPF_SOURCE_PAGE, resolveMaOcpfOffice } from '../../../sources/ma-ocpf.ts';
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

export const MA_OCPF_FINANCE_SOURCE_ID = 'ma-ocpf-finance';
export const MA_OCPF_FINANCE_STATE = 'MA';

export const MA_OCPF_HOME_URL = 'https://www.ocpf.us/Home/Index';
export const MA_OCPF_CANDIDATES_FEED_URL =
  'https://api.ocpf.us/filers/recentlyOrganized/C?category=C';

/** Private contact, bank, vendor, and officer columns stripped in memory and never stored. */
export const MA_OCPF_FORBIDDEN_COLUMNS: readonly string[] = [
  'Street_Address',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Email',
  'Treasurer_Name',
  'Treasurer_Address',
  'Chair_Name',
  'OCPF_Depository_Bank_Name',
  'Reimbursee',
  'Vendor_Name',
  'Account_Name',
];

const MAX_BYTES = 48_000_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/u;
const MDY_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const YEAR_RE = /\b(20\d{2})\b/u;
const MA_LOCAL_OFFICE_RE =
  /\b(?:mayor|city\s+council|town\s+council|council(?:or|lor|member)?|alderman|selectman|selectmen|select\s+board|board\s+of\s+selectmen|municipal|town|village|school\s+(?:board|committee)|county|sheriff|district\s+attorney|register\s+of\s+(?:deeds|probate)|clerk\s+of\s+courts|assessor|moderator|constable|library|water|fire|housing)\b/iu;
const MA_STATE_OR_FEDERAL_OFFICE_RE =
  /\b(?:statewide|governor|lieutenant\s+governor|lt\.?\s+governor|attorney\s+general|secretary\s+of\s+(?:state|the\s+commonwealth)|treasurer|auditor|governor'?s\s+council|state\s+senat(?:e|or)|state\s+rep(?:resentative)?|state\s+house|u\.?s\.?\s+(?:senat(?:e|or)|rep(?:resentative)?|house|congress)|representative\s+in\s+congress|united\s+states)\b|^(?:senate|senator|house|representative)$/iu;

/** One contact-free Massachusetts OCPF candidate registration record stored in the sanitized snapshot. */
export type MaOcpfCandidateRecord = {
  readonly cpfId: string;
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
  readonly records: readonly MaOcpfCandidateRecord[];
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
  green: 'green',
  'green-rainbow': 'green',
  u: 'independent',
  unenrolled: 'independent',
  independent: 'independent',
  nonpartisan: 'nonpartisan',
  'non-partisan': 'nonpartisan',
  '': null,
};

function clean(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/gu, ' ').trim();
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

function parseMaRegistrationDate(raw: string): string | null {
  const value = raw.trim();
  if (value === '') return null;
  const isoMatch = ISO_DATE_RE.exec(value);
  if (isoMatch !== null) {
    const iso = `${isoMatch[1] ?? ''}-${isoMatch[2] ?? ''}-${isoMatch[3] ?? ''}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  const mdy = MDY_DATE_RE.exec(value);
  if (mdy !== null) {
    const iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

/** True only for even-year Massachusetts state or federal offices; never for local/county offices. */
function isMaStateOrFederalOffice(office: string, municipality: string | null): boolean {
  const norm = normaliseOfficeText(office);
  if (/\bgovernor'?s\s+council\b/iu.test(norm)) return true;
  if (municipality !== null) return false;
  if (MA_LOCAL_OFFICE_RE.test(norm)) return false;
  return MA_STATE_OR_FEDERAL_OFFICE_RE.test(norm);
}

function mapMaParty(raw: string | null): string | null {
  if (raw === null) return null;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(PARTY_MAP, key) ? (PARTY_MAP[key] ?? null) : null;
}

/** Resolves a Massachusetts OCPF candidate record to a single `ParseContext` office slug, or null. */
export function resolveMaOcpfCandidateOffice(
  record: Pick<MaOcpfCandidateRecord, 'office' | 'district' | 'municipality'>,
  parse: ParseContext,
): string | null {
  const direct = resolveMaOcpfOffice(`${record.office}|${record.district ?? ''}`, parse.offices);
  if (direct !== null) return direct;

  // Also resolve Governor's Council and local/municipal offices when municipality is present.
  const normOffice = normaliseOfficeText(record.office);
  const active = parse.offices.filter((o) => !o.placeholder);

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
        : /\bcity\s+council|councilor|councillor\b/iu.test(normOffice)
          ? 'city-council'
          : /\bschool\s+committee\b/iu.test(normOffice)
            ? 'school-board'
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

function normaliseObjects(
  rawRows: readonly Record<string, string>[],
  minYear: number,
): MaOcpfCandidateRecord[] {
  const byKey = new Map<string, MaOcpfCandidateRecord>();

  for (const raw of rawRows) {
    const status = pickCell(raw, ['status', 'committee_status', 'filer_status']).toLowerCase();
    if (
      status.includes('dissolved') ||
      status.includes('terminated') ||
      status.includes('closed')
    ) {
      continue;
    }

    const office = pickCell(raw, [
      'ocpf_office',
      'office_sought_description',
      'office_description',
      'office_sought',
      'office_type',
      'office',
    ]);
    if (office === '') continue;

    const first = pickCell(raw, [
      'ocpf_candidate_first_name',
      'candidate_first_name',
      'first_name',
    ]);
    const last = pickCell(raw, ['ocpf_candidate_last_name', 'candidate_last_name', 'last_name']);
    const candidateName =
      first !== '' && last !== ''
        ? `${first} ${last}`
        : pickCell(raw, [
            'ocpf_full_name',
            'candidate_name',
            'full_name',
            'full_name_reverse',
            'filer_name',
            'name',
          ]);
    if (candidateName === '' || looksPersonal(candidateName)) continue;

    const cpfId =
      pickCell(raw, ['cpf_id', 'filer_cpf_id', 'filer_id', 'candidate_id', 'id']) ||
      `MA-${candidateName.toLowerCase()}`;
    const district =
      pickCell(raw, ['ocpf_district', 'district_name', 'district_sought', 'district']) || null;
    const municipality =
      pickCell(raw, ['municipality', 'city_town', 'city_or_town', 'jurisdiction']) || null;
    const party = pickCell(raw, ['party', 'party_affiliation']) || null;
    const registeredOn = parseMaRegistrationDate(
      pickCell(raw, ['organization_date', 'registration_date', 'filing_date', 'date_organized']),
    );

    const yearRaw = pickCell(raw, ['election_year', 'report_year', 'election_cycle', 'year']);
    const yearMatch =
      YEAR_RE.exec(yearRaw) ?? (registeredOn !== null ? YEAR_RE.exec(registeredOn) : null);
    const parsedYear = yearMatch !== null ? Number(yearMatch[1]) : minYear;
    const electionYear =
      parsedYear % 2 === 0
        ? parsedYear
        : isMaStateOrFederalOffice(office, municipality)
          ? parsedYear + 1
          : parsedYear;
    if (electionYear < minYear) continue;

    const key = `${cpfId}|${office.toUpperCase()}|${(district ?? '').toUpperCase()}|${String(electionYear)}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        cpfId,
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
      byteOrder(a.cpfId, b.cpfId) ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

/**
 * Extracts contact-free candidate registrations from Massachusetts OCPF public JSON, CSV, or TSV
 * (`reports.txt`) payloads strictly in memory, stripping all address/phone/email/bank columns.
 */
export function extractMaOcpfCandidates(
  bodyText: string,
  minYear: number,
): MaOcpfCandidateRecord[] {
  const trimmed = bodyText.trim();
  if (trimmed === '') {
    throw new FilingFormatError('empty MA OCPF candidate feed');
  }
  if (trimmed.startsWith('<')) {
    throw new FilingFormatError('expected MA OCPF JSON/CSV/TSV, received HTML');
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new FilingFormatError('MA OCPF JSON feed is not valid JSON');
    }
    const items: unknown[] | null = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' &&
          parsed !== null &&
          Array.isArray(
            (parsed as { items?: unknown; data?: unknown }).items ??
              (parsed as { data?: unknown }).data,
          )
        ? ((parsed as { items?: unknown[]; data?: unknown[] }).items ??
          (parsed as { data?: unknown[] }).data ??
          null)
        : null;
    if (items === null) {
      throw new FilingFormatError('MA OCPF JSON feed has no candidate array');
    }
    const rows: Record<string, string>[] = [];
    for (const item of items) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
      const normalised: Record<string, string> = {};
      for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
        const text = clean(v);
        if (text !== '') normalised[normaliseHeader(k)] = text;
      }
      rows.push(normalised);
    }
    return normaliseObjects(rows, minYear);
  }

  const firstLine = trimmed.split(/\r?\n/u, 1)[0] ?? '';
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  let records: Record<string, string>[];
  try {
    records = parseCsv<Record<string, string>>(bodyText, {
      delimiter,
      columns: (header: string[]) => header.map(normaliseHeader),
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    throw new FilingFormatError('MA OCPF feed is not valid CSV/TSV');
  }
  return normaliseObjects(records, minYear);
}

/** Parses sanitized Massachusetts OCPF candidate records into allow-listed `ParsedFiling` rows. */
export function parseMaOcpfRecords(
  records: readonly MaOcpfCandidateRecord[],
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
    const officeText =
      rec.office === 'Statewide' && rec.district !== null
        ? rec.district
        : [
            rec.office.trim(),
            rec.district !== null ? rec.district : null,
            rec.municipality !== null ? rec.municipality : null,
          ]
            .filter((part): part is string => part !== null)
            .join(', ');

    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.office === 'Statewide' ? null : rec.district,
      jurisdiction_text: rec.municipality,
      party: mapMaParty(rec.party),
      filed_on: rec.registeredOn,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: MA_OCPF_SOURCE_PAGE,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const officeHint = resolveMaOcpfCandidateOffice(rec, parse);
    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: MA_OCPF_FINANCE_STATE,
      source: MA_OCPF_FINANCE_SOURCE_ID,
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

/** Parses the sanitized v1 JSON snapshot written by `fetchMaOcpfFinance`. */
export function parseMaOcpfFinance(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('MA OCPF finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('MA OCPF finance snapshot does not match version 1 schema');
  }
  return parseMaOcpfRecords((parsed as SanitizedSnapshot).records, parse);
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
 * Streams Massachusetts OCPF public candidate registrations strictly in memory, strips all
 * contact/bank/vendor fields, and writes only the sanitized v1 JSON snapshot.
 */
export async function fetchMaOcpfFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const minYear = Number(ctx.parse.today.slice(0, 4));
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const result = await fetcher.stream(
    {
      url: MA_OCPF_CANDIDATES_FEED_URL,
      class: 'adapter',
      state: MA_OCPF_FINANCE_STATE,
      purpose: `stream:${MA_OCPF_FINANCE_SOURCE_ID}`,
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
  if (result.kind !== 'streamed') {
    throw streamError(result);
  }
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }

  const bodyText = Buffer.concat(chunks).toString('utf8');
  const records = extractMaOcpfCandidates(bodyText, minYear);
  const payload: SanitizedSnapshot = { version: 1, records };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: MA_OCPF_FINANCE_STATE,
    source: MA_OCPF_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: MA_OCPF_CANDIDATES_FEED_URL,
    status: 200,
  });
}

export function createMaOcpfFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MA_OCPF_FINANCE_SOURCE_ID,
    state: MA_OCPF_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMaOcpfFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseMaOcpfFinance,
  };
}

export const maOcpfFinance: FilingAdapter = createMaOcpfFinance({ fetcher: null });
