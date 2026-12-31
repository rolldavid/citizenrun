// Maine Commission on Governmental Ethics and Election Practices candidate registrations adapter
// (`me-ethics-finance`): reads the Commission's public campaign-finance candidate registration
// CSV exports (reusing the public Confluence attachment discovery from `me-summary.ts` strictly
// filtered to candidate registration reports — excluding `Transactions` dumps and `Primary
// Cash-on-Hand` summaries) strictly in memory (`transientStream: true`), strips all address,
// phone, email, and treasurer columns before persisting a contact-free v1 JSON snapshot, and emits
// `committee_registered`.
//
// Fails visibly on blocked cross-host redirects or zero usable registration files so the runner
// preserves the last good snapshot instead of writing an empty `records: []` snapshot.
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import {
  ME_ATTACHMENTS_URL,
  ME_BASE_URL,
  ME_MIN_ATTACHMENT_BYTES,
  parseMeEditionTimestamp,
  parseMeVersionWhen,
  resolveMeFinanceOffice,
} from '../../../sources/finance/me-summary.ts';
import type { MeAttachment } from '../../../sources/finance/me-summary.ts';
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

export const ME_ETHICS_FINANCE_SOURCE_ID = 'me-ethics-finance';
export const ME_ETHICS_FINANCE_STATE = 'ME';

export const ME_ETHICS_DATA_DOWNLOAD_URL =
  'https://mainecampaignfinance.com/index.html#/dataDownload';

/** Hosts allowed for Maine Ethics candidate-registration attachment downloads (including Confluence media CDN). */
export const ME_ETHICS_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'maplight.atlassian.net',
  'api.media.atlassian.com',
  'mainecampaignfinance.com',
]);

/** Private contact / treasurer columns stripped in memory and never stored. */
export const ME_ETHICS_FORBIDDEN_COLUMNS: readonly string[] = [
  'Address',
  'Street',
  'StreetAddress',
  'MailingAddress',
  'City',
  'State',
  'Zip',
  'Phone',
  'Telephone',
  'Email',
  'TreasurerName',
  'TreasurerAddress',
  'TreasurerEmail',
  'TreasurerPhone',
];

const MAX_BYTES = 48_000_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/u;
const MDY_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const YEAR_RE = /\b(20\d{2})\b/u;
const NON_CANDIDATE_ATTACHMENT_RE =
  /\b(?:transactions|independent\s+expenditures?|cash[- ]on[- ]hand)\b/iu;
const ME_LOCAL_OFFICE_RE =
  /\b(?:mayor|city\s+council|town\s+council|council(?:or|lor|member)?|selectman|selectmen|select\s+board|board\s+of\s+selectmen|municipal|city|town|village|school\s+(?:board|committee)|board\s+of\s+education|county|sheriff|district\s+attorney|probate|register\s+of\s+(?:deeds|probate)|treasurer|assessor|trustee|water|fire|sewer)\b/iu;
const ME_STATE_OR_FEDERAL_OFFICE_RE =
  /\b(?:governor|state\s+senat(?:e|or)|state\s+(?:house|rep(?:resentative)?)|legislat(?:or|ure)|u\.?s\.?\s+(?:senat(?:e|or)|rep(?:resentative)?|house|congress)|united\s+states)\b|^(?:senate|senator|house|representative)$/iu;

/** One contact-free Maine Ethics candidate registration record stored in the sanitized snapshot. */
export type MeEthicsCandidateRecord = {
  readonly filerId: string;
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
  readonly records: readonly MeEthicsCandidateRecord[];
};

const PARTY_MAP: Readonly<Record<string, string | null>> = {
  dem: 'democratic',
  democrat: 'democratic',
  democratic: 'democratic',
  d: 'democratic',
  rep: 'republican',
  republican: 'republican',
  r: 'republican',
  grn: 'green',
  green: 'green',
  'green independent': 'green',
  lib: 'libertarian',
  libertarian: 'libertarian',
  unenrolled: 'independent',
  independent: 'independent',
  ind: 'independent',
  nonpartisan: 'nonpartisan',
  'non-partisan': 'nonpartisan',
  '': null,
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

function parseMeDate(raw: string): string | null {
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

/**
 * Selects Maine Ethics Commission candidate-registration CSV attachments from the Confluence
 * attachment index, preferring `All Active Filers` (which carries `Created Date`), then
 * `All Active Candidates`, then generic `All Filers` exports, and skipping transaction ledgers,
 * independent expenditure files, cash-on-hand summaries, and 1-byte placeholders.
 */
export function selectMeCandidateAttachments(text: string, today: string): MeAttachment[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof raw !== 'object' || raw === null) {
    return [];
  }
  const results = (raw as { results?: unknown }).results;
  if (!Array.isArray(results)) {
    return [];
  }
  const ranked: { readonly priority: number; readonly attachment: MeAttachment }[] = [];
  for (const item of results) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const obj = item as Record<string, unknown>;
    const id = typeof obj['id'] === 'string' ? obj['id'].trim() : '';
    const title = typeof obj['title'] === 'string' ? clean(obj['title']) : '';
    if (id === '' || title === '' || !/\.csv$/iu.test(title)) {
      continue;
    }
    if (NON_CANDIDATE_ATTACHMENT_RE.test(title)) {
      continue;
    }
    const priority = /\ball\s+active\s+filers\b/iu.test(title)
      ? 0
      : /\ball\s+active\s+candidates\b/iu.test(title)
        ? 1
        : /\ball\s+filers\b/iu.test(title)
          ? 2
          : -1;
    if (priority < 0) {
      continue;
    }
    const extensions =
      typeof obj['extensions'] === 'object' && obj['extensions'] !== null
        ? (obj['extensions'] as Record<string, unknown>)
        : {};
    const fileSize = typeof extensions['fileSize'] === 'number' ? extensions['fileSize'] : 0;
    if (fileSize < ME_MIN_ATTACHMENT_BYTES) {
      continue;
    }
    const links =
      typeof obj['_links'] === 'object' && obj['_links'] !== null
        ? (obj['_links'] as Record<string, unknown>)
        : {};
    const downloadPath = typeof links['download'] === 'string' ? links['download'].trim() : '';
    if (downloadPath === '') {
      continue;
    }
    const downloadUrl = downloadPath.startsWith('http')
      ? downloadPath
      : `${ME_BASE_URL}${downloadPath.startsWith('/') ? '' : '/'}${downloadPath}`;
    const version =
      typeof obj['version'] === 'object' && obj['version'] !== null
        ? (obj['version'] as Record<string, unknown>)
        : {};
    const whenRaw = typeof version['when'] === 'string' ? version['when'] : '';
    const editionTimestamp = parseMeEditionTimestamp(title, today);
    const versionWhen = parseMeVersionWhen(whenRaw, today);
    const parsedDate = parseMeDate(whenRaw);
    const versionDate =
      versionWhen !== null
        ? versionWhen.slice(0, 10)
        : parsedDate !== null && parsedDate <= today
          ? parsedDate
          : null;
    ranked.push({
      priority,
      attachment: {
        id,
        title,
        family: 'candidate_registrations',
        downloadUrl,
        fileSize,
        editionTimestamp,
        versionWhen,
        versionDate,
      },
    });
  }
  return ranked
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        byteOrder(b.attachment.versionDate ?? '', a.attachment.versionDate ?? '') ||
        byteOrder(a.attachment.title, b.attachment.title),
    )
    .map((entry) => entry.attachment);
}

function mapMeParty(raw: string | null): string | null {
  if (raw === null) return null;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(PARTY_MAP, key) ? (PARTY_MAP[key] ?? null) : null;
}

/** True only when `rawUrl` stays on HTTPS within `ME_ETHICS_ALLOWED_HOSTS`. */
export function isAllowedMeDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' && ME_ETHICS_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/** Resolves a Maine Ethics candidate record against `ParseContext` offices (statewide, legislative, county). */
export function resolveMeEthicsOffice(
  record: Pick<MeEthicsCandidateRecord, 'office' | 'district' | 'county'>,
  parse: ParseContext,
): string | null {
  const trimmedOffice = record.office.trim();
  const mappedOffice = /^senator$/iu.test(trimmedOffice)
    ? 'State Senator'
    : /^representative$/iu.test(trimmedOffice)
      ? 'State Representative'
      : trimmedOffice;
  const fromSummary = resolveMeFinanceOffice(
    `${mappedOffice}|${record.district ?? ''}|${record.county ?? ''}`,
    parse.offices,
    parse.jurisdictions,
  );
  if (fromSummary !== null) return fromSummary;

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
      const normOffice = normaliseOfficeText(record.office);
      const localType = /\bsheriff\b/iu.test(normOffice)
        ? 'sheriff'
        : /\bcounty\s+commission/iu.test(normOffice)
          ? 'county-commission'
          : /\bdistrict\s+attorney\b/iu.test(normOffice)
            ? 'district-attorney'
            : /\bcounty\s+treasurer\b/iu.test(normOffice)
              ? 'county-treasurer'
              : /\bjudge\s+of\s+probate|probate\s+judge\b/iu.test(normOffice)
                ? 'trial-judge'
                : /\bregister\s+of\s+(?:deeds|probate)\b/iu.test(normOffice)
                  ? 'county-row-other'
                  : null;
      if (localType !== null) {
        const matches = parse.offices.filter(
          (o) => !o.placeholder && o.officeTypeId === localType && jurKeys.has(o.jurisdictionKey),
        );
        if (matches.length === 1) return matches[0]?.slug ?? null;
      }
    }
  }
  return null;
}

/** True only for even-year Maine state or federal offices; never for local/county offices. */
function isMeStateOrFederalOffice(office: string, county: string | null): boolean {
  const norm = normaliseOfficeText(office);
  if (county !== null) return false;
  if (ME_LOCAL_OFFICE_RE.test(norm)) return false;
  return ME_STATE_OR_FEDERAL_OFFICE_RE.test(norm);
}

/**
 * Extracts contact-free Maine candidate registration rows from an Ethics Commission CSV export
 * strictly in memory, stripping all address/phone/email/treasurer columns.
 */
export function extractMeEthicsCandidatesFromCsv(
  csvText: string,
  minYear: number,
): MeEthicsCandidateRecord[] {
  if (Buffer.byteLength(csvText, 'utf8') < ME_MIN_ATTACHMENT_BYTES) {
    throw new FilingFormatError('ME Ethics CSV body is below minimum attachment size');
  }
  if (csvText.trimStart().startsWith('<')) {
    throw new FilingFormatError('expected ME Ethics CSV, received HTML');
  }
  let headers: string[] = [];
  let records: Record<string, string>[];
  try {
    records = parseCsv<Record<string, string>>(csvText, {
      columns: (header: string[]) => {
        headers = header.map(normaliseHeader);
        return headers;
      },
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    throw new FilingFormatError('ME Ethics response is not valid CSV');
  }

  const headerSet = new Set(headers);
  const looksLikeTransactionDump =
    (headerSet.has('transaction_amount') ||
      headerSet.has('contributor_name') ||
      headerSet.has('payee_name')) &&
    !headerSet.has('registration_date') &&
    !headerSet.has('registered_date');
  if (looksLikeTransactionDump) {
    throw new FilingFormatError(
      'ME Ethics CSV appears to be a transactions dump, not registrations',
    );
  }
  if (
    !headerSet.has('office') &&
    !headerSet.has('office_sought') &&
    !headerSet.has('office_name')
  ) {
    throw new FilingFormatError('ME Ethics CSV is missing required office column');
  }

  const byKey = new Map<string, MeEthicsCandidateRecord>();
  for (const raw of records) {
    const filerType = pickCell(raw, ['filer_type', 'committee_type', 'record_type']).toLowerCase();
    if (
      filerType !== '' &&
      (filerType.includes('pac') ||
        filerType.includes('political action') ||
        filerType.includes('party') ||
        filerType.includes('ballot question') ||
        filerType.includes('personal financial') ||
        filerType.includes('legislative personal') ||
        filerType.includes('transition') ||
        filerType.includes('inaugural'))
    ) {
      continue;
    }
    const status = pickCell(raw, [
      'status',
      'registration_status',
      'filer_status',
      'active_status',
    ]).toLowerCase();
    if (
      status.includes('terminated') ||
      status.includes('dissolved') ||
      status.includes('withdrawn')
    ) {
      continue;
    }

    const office = pickCell(raw, ['office', 'office_sought', 'office_name']);
    if (office === '') continue;

    const first = pickCell(raw, ['first_name', 'candidate_first_name']);
    const last = pickCell(raw, ['last_name', 'candidate_last_name']);
    const candidateName =
      first !== '' && last !== ''
        ? `${first} ${last}`
        : pickCell(raw, ['candidate_name', 'filer_name', 'name']);
    if (candidateName === '' || looksPersonal(candidateName)) continue;

    const filerId =
      pickCell(raw, ['filer_id', 'candidate_id', 'committee_id', 'id']) ||
      `ME-${candidateName.toLowerCase()}`;
    const district = pickCell(raw, ['district', 'district_number', 'legislative_district']) || null;
    const county = pickCell(raw, ['county', 'jurisdiction']) || null;
    const party = pickCell(raw, ['party', 'political_party', 'party_affiliation']) || null;
    const registeredOn = parseMeDate(
      pickCell(raw, [
        'registration_date',
        'registered_date',
        'date_registered',
        'filed_date',
        'created_date',
      ]),
    );
    const yearRaw = pickCell(raw, ['election_year', 'election_cycle', 'cycle', 'year']);
    const yearMatch =
      YEAR_RE.exec(yearRaw) ?? (registeredOn !== null ? YEAR_RE.exec(registeredOn) : null);
    const parsedYear = yearMatch !== null ? Number(yearMatch[1]) : minYear;
    const electionYear =
      parsedYear % 2 === 0
        ? parsedYear
        : isMeStateOrFederalOffice(office, county)
          ? parsedYear + 1
          : parsedYear;
    if (electionYear < minYear) continue;

    const key = `${filerId}|${office.toUpperCase()}|${String(electionYear)}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        filerId,
        candidateName,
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
      byteOrder(a.filerId, b.filerId) ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

/** Parses sanitized Maine Ethics candidate records into allow-listed `ParsedFiling` rows. */
export function parseMeEthicsRecords(
  records: readonly MeEthicsCandidateRecord[],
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
      party: mapMeParty(rec.party),
      filed_on: rec.registeredOn,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: ME_ETHICS_DATA_DOWNLOAD_URL,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const officeHint = resolveMeEthicsOffice(rec, parse);
    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: ME_ETHICS_FINANCE_STATE,
      source: ME_ETHICS_FINANCE_SOURCE_ID,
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

/** Parses the sanitized v1 JSON snapshot written by `fetchMeEthicsFinance`. */
export function parseMeEthicsFinance(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('ME Ethics finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('ME Ethics finance snapshot does not match version 1 schema');
  }
  return parseMeEthicsRecords((parsed as SanitizedSnapshot).records, parse);
}

function streamError(result: Exclude<StreamResult, { kind: 'streamed' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
      if (result.reason === 'redirect_refused') {
        return new FilingFetchError('disallowed', 'ME Ethics blocked cross-host redirect');
      }
      return new FilingFetchError('fetch_failed');
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

async function readTransientText(fetcher: Fetcher, url: string): Promise<string> {
  if (!isAllowedMeDownloadUrl(url)) {
    throw new FilingFetchError('disallowed', 'ME Ethics attachment URL is on a disallowed host');
  }
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const result = await fetcher.stream(
    {
      url,
      class: 'adapter',
      state: ME_ETHICS_FINANCE_STATE,
      purpose: `stream:${ME_ETHICS_FINANCE_SOURCE_ID}`,
      maxBytes: MAX_BYTES,
      transientStream: true,
      followRedirect: isAllowedMeDownloadUrl,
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
  if (!isAllowedMeDownloadUrl(result.finalUrl)) {
    throw new FilingFetchError('disallowed', 'ME Ethics blocked cross-host redirect');
  }
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Fetches Maine Ethics Commission weekly candidate-registration attachments strictly in memory,
 * excluding `Transactions` dumps and `Primary Cash-on-Hand` summaries, strips all personal contact
 * columns, and writes only the sanitized v1 JSON snapshot.
 *
 * Fails visibly on blocked cross-host redirects or zero usable registration files rather than
 * persisting an empty `records: []` snapshot.
 */
export async function fetchMeEthicsFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const minYear = Number(ctx.parse.today.slice(0, 4));
  const listText = await readTransientText(fetcher, ME_ATTACHMENTS_URL);
  const attachments = selectMeCandidateAttachments(listText, ctx.parse.today);
  if (attachments.length === 0) {
    throw new FilingFormatError(
      'ME Ethics attachment list contains no usable candidate registration CSV attachments',
    );
  }

  let records: MeEthicsCandidateRecord[] = [];
  let chosenUrl: string | null = null;
  for (const attachment of attachments) {
    const csvText = await readTransientText(fetcher, attachment.downloadUrl);
    if (Buffer.byteLength(csvText, 'utf8') < ME_MIN_ATTACHMENT_BYTES) continue;
    const extracted = extractMeEthicsCandidatesFromCsv(csvText, minYear);
    if (extracted.length > 0) {
      records = extracted;
      chosenUrl = attachment.downloadUrl;
      break;
    }
  }

  if (chosenUrl === null || records.length === 0) {
    throw new FilingFormatError(
      'ME Ethics fetch found zero usable candidate registration records; refusing to persist empty snapshot',
    );
  }

  const payload: SanitizedSnapshot = { version: 1, records };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: ME_ETHICS_FINANCE_STATE,
    source: ME_ETHICS_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: chosenUrl,
    status: 200,
    parts: [ME_ATTACHMENTS_URL, chosenUrl],
  });
}

export function createMeEthicsFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: ME_ETHICS_FINANCE_SOURCE_ID,
    state: ME_ETHICS_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMeEthicsFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseMeEthicsFinance,
  };
}

export const meEthicsFinance: FilingAdapter = createMeEthicsFinance({ fetcher: null });
