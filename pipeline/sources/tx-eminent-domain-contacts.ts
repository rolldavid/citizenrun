// Texas Comptroller Eminent Domain Reporting Database (`data.texas.gov/resource/cvjb-eurw.json`)
// official contact reader. Queries strictly entity-level columns (never contact-person columns),
// keeps only the newest active report per entity, drops placeholders and shared management-company
// portals, holds manager phones shared across more than three entities as proof-only, and emits
// schema-rev-35-compliant Texas unit phones and verified website candidates.
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { PhoneObservation } from '../contacts/confirm.ts';
import {
  checkRowCountAlarm,
  cleanDirectoryField,
  contactFeedSnapshotKey,
  createContactFeedSnapshotSchema,
  createRefusalTally,
  normaliseCountyKey,
  normaliseZip5,
  sanitiseWebsiteCandidate,
  sha256Digest,
} from '../contacts/feed-cache.ts';
import type { ContactFeedLoadResult } from '../contacts/feed-cache.ts';
import {
  buildContactPoint,
  formatUsPhone,
  isWithheldContactRole,
  normaliseUsPhone,
  privateOrCampaignProblem,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import type { RunContext } from '../lib/runner.ts';

export const TX_EMINENT_DOMAIN_SOURCE_ID = 'tx-eminent-domain';
export const SOURCE_IDS = ['tx-eminent-domain'] as const;

export const TX_EMINENT_DOMAIN_ENDPOINT = 'https://data.texas.gov/resource/cvjb-eurw.json';
export const TX_EMINENT_DOMAIN_PAGE_SIZE = 5000;
export const TX_EMINENT_DOMAIN_MIN_ROWS = 5000;
export const TX_EMINENT_DOMAIN_MAX_DROP_FRACTION = 0.05;
/** Numbers shared by more than this many distinct entities belong to a management firm, not one unit. */
export const TX_SHARED_MANAGER_PHONE_THRESHOLD = 3;
const MAX_PAGES = 20;
const MAX_PAGE_BYTES = 15_000_000;

/**
 * Explicit entity-only column allowlist requested via Socrata `$select`. Contact-person name,
 * phone, and email columns are intentionally never requested.
 */
export const TX_EMINENT_DOMAIN_SELECT_FIELDS = [
  'entity_id',
  'entity_name',
  'entity_type',
  'entity_phone',
  'entity_website',
  'county',
  'city',
  'zip',
  'report_year',
  'status',
] as const;

export const TxEminentDomainRowSchema = z.strictObject({
  entity_id: z.string().min(1).max(80).nullable(),
  entity_name: z.string().min(1).max(300),
  entity_type: z.string().min(1).max(160).nullable(),
  phone: z
    .string()
    .regex(/^\d{10}$/)
    .nullable(),
  website: SafeUrlSchema.nullable(),
  county: z.string().min(1).max(120).nullable(),
  city: z.string().min(1).max(150).nullable(),
  zip: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  report_year: z.number().int().min(2000).max(2100).nullable(),
});
export type TxEminentDomainRow = z.infer<typeof TxEminentDomainRowSchema>;

export class TxEminentDomainFormatError extends Error {
  override readonly name = 'TxEminentDomainFormatError';
}

const INACTIVE_STATUS = /\b(?:inactive|dissolved|abolished|terminated|merged|closed)\b/i;

/** Builds one paginated Socrata query URL requesting strictly entity-level columns. */
export function txEminentDomainPageUrl(
  offset: number,
  limit: number = TX_EMINENT_DOMAIN_PAGE_SIZE,
): string {
  const params = new URLSearchParams({
    $select: TX_EMINENT_DOMAIN_SELECT_FIELDS.join(','),
    $order: 'report_year DESC, entity_name ASC',
    $limit: String(limit),
    $offset: String(offset),
  });
  return `${TX_EMINENT_DOMAIN_ENDPOINT}?${params.toString()}`;
}

function readFirstField(
  record: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const val = cleanDirectoryField(record[key]);
    if (val !== null) return val;
  }
  return null;
}

function parseReportYear(raw: string | null): number | null {
  if (raw === null) return null;
  const match = /\b(20\d{2})\b/.exec(raw);
  if (match?.[1] === undefined) return null;
  const year = Number(match[1]);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null;
}

function entityDedupeKey(
  row: Pick<TxEminentDomainRow, 'entity_id' | 'entity_name' | 'county'>,
): string {
  if (row.entity_id !== null) return `id:${row.entity_id.toLowerCase()}`;
  return `name:${normaliseTxUnitName(row.entity_name)}|${normaliseCountyKey(row.county)}`;
}

/**
 * Parses one Socrata JSON page into active, entity-only `TxEminentDomainRow` entries. Any
 * contact-person fields present in a raw payload are strictly ignored, placeholders are dropped,
 * and shared management-company websites are refused.
 */
export function parseTxEminentDomainPage(jsonText: string): {
  readonly rows: readonly TxEminentDomainRow[];
  readonly rawRowCount: number;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new TxEminentDomainFormatError('Texas eminent domain response is not valid JSON');
  }
  if (!Array.isArray(raw)) {
    throw new TxEminentDomainFormatError('Texas eminent domain response is not a JSON array');
  }

  const rows: TxEminentDomainRow[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Readonly<Record<string, unknown>>;

    const status = readFirstField(record, ['status', 'entity_status', 'active_status']);
    if (status !== null && INACTIVE_STATUS.test(status)) continue;

    const entityName = readFirstField(record, ['entity_name', 'name']);
    if (entityName === null) continue;

    const entityId = readFirstField(record, ['entity_id', 'ed_id', 'id']);
    const entityType = readFirstField(record, ['entity_type', 'type', 'government_type']);
    const rawPhone = readFirstField(record, ['entity_phone', 'phone', 'telephone']);
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);
    const rawWebsite = readFirstField(record, ['entity_website', 'website', 'web_address']);
    const website = sanitiseWebsiteCandidate(rawWebsite);
    const county = readFirstField(record, ['county', 'county_name']);
    const city = readFirstField(record, ['city', 'entity_city']);
    const zip = normaliseZip5(readFirstField(record, ['zip', 'zip_code', 'zipcode']));
    const reportYear = parseReportYear(
      readFirstField(record, ['report_year', 'reporting_year', 'year']),
    );

    rows.push({
      entity_id: entityId,
      entity_name: entityName,
      entity_type: entityType,
      phone,
      website,
      county,
      city,
      zip,
      report_year: reportYear,
    });
  }

  return { rows, rawRowCount: raw.length };
}

/** Keeps only the newest filing year per distinct entity. */
export function deduplicateNewestTxEntities(
  rows: readonly TxEminentDomainRow[],
): readonly TxEminentDomainRow[] {
  const best = new Map<string, TxEminentDomainRow>();
  for (const row of rows) {
    const key = entityDedupeKey(row);
    const existing = best.get(key);
    if (existing === undefined) {
      best.set(key, row);
      continue;
    }
    const curYear = existing.report_year ?? -1;
    const nextYear = row.report_year ?? -1;
    if (
      nextYear > curYear ||
      (nextYear === curYear && existing.phone === null && row.phone !== null)
    ) {
      best.set(key, row);
    }
  }
  return [...best.values()];
}

/**
 * Fetches all pages of the Texas Eminent Domain Reporting Database with conditional caching,
 * SHA-256 change detection, row-count drop alarms, and last-good snapshot retention.
 */
export async function fetchTxEminentDomain(
  ctx: RunContext,
  opts: {
    readonly pageSize?: number;
    readonly maxPages?: number;
    readonly minRows?: number;
    readonly maxDropFraction?: number;
  } = {},
): Promise<ContactFeedLoadResult<TxEminentDomainRow>> {
  const pageSize = opts.pageSize ?? TX_EMINENT_DOMAIN_PAGE_SIZE;
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const minRows = opts.minRows ?? TX_EMINENT_DOMAIN_MIN_ROWS;
  const maxDropFraction = opts.maxDropFraction ?? TX_EMINENT_DOMAIN_MAX_DROP_FRACTION;

  const snapshotKey = contactFeedSnapshotKey(TX_EMINENT_DOMAIN_SOURCE_ID);
  const snapshotSchema = createContactFeedSnapshotSchema(TxEminentDomainRowSchema);
  const previous = await ctx.bucket.readIndexFile(snapshotKey, snapshotSchema);

  const retainError = (reason: string): ContactFeedLoadResult<TxEminentDomainRow> => {
    ctx.log.warn('contacts.feed.retained_last_good', {
      source_id: TX_EMINENT_DOMAIN_SOURCE_ID,
      reason,
      has_last_good: previous !== null,
      previous_rows: previous?.row_count ?? 0,
    });
    if (previous !== null) {
      return {
        status: 'retained_on_error',
        rows: previous.rows,
        checkedAt: previous.checked_at,
        sha256: previous.sha256,
        etag: previous.etag,
        lastModified: previous.last_modified,
        alarmReason: reason,
      };
    }
    return {
      status: 'unavailable',
      rows: [],
      checkedAt: ctx.today,
      sha256: null,
      etag: null,
      lastModified: null,
      alarmReason: reason,
    };
  };

  const collected: TxEminentDomainRow[] = [];
  const pageHashes: string[] = [];
  let firstEtag: string | null = null;
  let firstLastModified: string | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    const offset = page * pageSize;
    const url = txEminentDomainPageUrl(offset, pageSize);
    const fetched = await ctx.fetcher.fetch({
      url,
      class: 'api',
      maxBytes: MAX_PAGE_BYTES,
      ...(page === 0 && previous !== null
        ? { conditional: { etag: previous.etag, lastModified: previous.last_modified } }
        : {}),
    });

    if (page === 0 && fetched.kind === 'not_modified' && previous !== null) {
      return {
        status: 'not_modified',
        rows: previous.rows,
        checkedAt: previous.checked_at,
        sha256: previous.sha256,
        etag: previous.etag,
        lastModified: previous.last_modified,
        alarmReason: null,
      };
    }

    if (fetched.kind !== 'ok') {
      const reason =
        fetched.kind === 'error' || fetched.kind === 'disallowed' ? fetched.reason : fetched.kind;
      return retainError(reason);
    }

    const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) return retainError('cache_missing');

    if (page === 0) {
      firstEtag = fetched.etag;
      firstLastModified = fetched.lastModified;
    }
    pageHashes.push(sha256Digest(bytes));

    let parsed: { readonly rows: readonly TxEminentDomainRow[]; readonly rawRowCount: number };
    try {
      parsed = parseTxEminentDomainPage(new TextDecoder('utf-8').decode(bytes));
    } catch {
      return retainError('parse_error');
    }
    collected.push(...parsed.rows);
    if (parsed.rawRowCount < pageSize) break;
  }

  const combinedSha = sha256Digest(pageHashes.join('\n'));
  if (previous !== null && combinedSha === previous.sha256) {
    return {
      status: 'unchanged',
      rows: previous.rows,
      checkedAt: previous.checked_at,
      sha256: previous.sha256,
      etag: firstEtag ?? previous.etag,
      lastModified: firstLastModified ?? previous.last_modified,
      alarmReason: null,
    };
  }

  const deduped = deduplicateNewestTxEntities(collected);
  const alarmReason = checkRowCountAlarm(deduped.length, previous?.row_count ?? null, {
    minRows,
    maxDropFraction,
  });
  if (alarmReason !== null) {
    ctx.log.warn('contacts.feed.row_drop_alarm', {
      source_id: TX_EMINENT_DOMAIN_SOURCE_ID,
      reason: alarmReason,
      observed_rows: deduped.length,
      previous_rows: previous?.row_count ?? 0,
    });
    if (previous !== null) {
      return {
        status: 'retained_on_alarm',
        rows: previous.rows,
        checkedAt: previous.checked_at,
        sha256: previous.sha256,
        etag: previous.etag,
        lastModified: previous.last_modified,
        alarmReason,
      };
    }
    return {
      status: 'unavailable',
      rows: [],
      checkedAt: ctx.today,
      sha256: null,
      etag: null,
      lastModified: null,
      alarmReason,
    };
  }

  await ctx.bucket.putJson(
    snapshotKey,
    {
      source_id: TX_EMINENT_DOMAIN_SOURCE_ID,
      url: TX_EMINENT_DOMAIN_ENDPOINT,
      etag: firstEtag,
      last_modified: firstLastModified,
      sha256: combinedSha,
      checked_at: ctx.today,
      row_count: deduped.length,
      rows: [...deduped],
    },
    snapshotSchema,
  );

  return {
    status: 'updated',
    rows: deduped,
    checkedAt: ctx.today,
    sha256: combinedSha,
    etag: firstEtag,
    lastModified: firstLastModified,
    alarmReason: null,
  };
}

export type TxCensusUnit = {
  readonly pid6: string;
  readonly unit_name: string;
  readonly kind: string;
  readonly state: string | null;
  readonly county_name?: string | null;
  readonly zip?: string | null;
  readonly website?: string | null;
  readonly active?: boolean;
};

export type TxWebsiteCandidate = {
  readonly owner_key: string;
  readonly url: string;
  readonly source_id: string;
};

export type TxEminentDomainMatchResult = {
  readonly contacts: readonly ContactPoint[];
  readonly phoneObservations: readonly PhoneObservation[];
  readonly websiteCandidates: readonly TxWebsiteCandidate[];
  readonly matchedUnits: number;
  readonly unmatchedRows: number;
  readonly refusedByReason: Readonly<Record<string, number>>;
};

export function normaliseTxUnitName(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,]/g, '')
    .replace(/\bm\.?u\.?d\.?\b/g, 'municipal utility district')
    .replace(/\bw\.?c\.?i\.?d\.?\b/g, 'water control and improvement district')
    .replace(/\bf\.?w\.?s\.?d\.?\b/g, 'fresh water supply district')
    .replace(/\be\.?s\.?d\.?\b/g, 'emergency services district')
    .replace(/\bi\.?s\.?d\.?\b/g, 'independent school district')
    .replace(/\bno\.?\s*(\d+)\b/g, '$1')
    .replace(/\bnumber\s+(\d+)\b/g, '$1')
    .replace(/\b(?:city|town|village)\s+of\s+/g, '')
    .replace(/\b(?:the|of)\b/g, ' ')
    .replace(/\bdist\b/g, 'district')
    .replace(/\bco\b/g, 'county')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function deskLabelForTxEntity(
  entityType: string | null,
  entityName: string,
  unitKind: string,
): { readonly label: string; readonly quoteTitle: string } {
  const combined = `${entityType ?? ''} ${entityName}`.toLowerCase();
  if (unitKind === 'county') return { label: 'county office', quoteTitle: 'County Office' };
  if (unitKind === 'city') return { label: 'municipal office', quoteTitle: 'Municipal Office' };
  if (unitKind === 'school_district' || /\bschool\s+district\b/.test(combined)) {
    return { label: 'school district office', quoteTitle: 'School District Office' };
  }
  if (/\b(?:fire|emergency\s+services)\b/.test(combined)) {
    return { label: 'fire district', quoteTitle: 'Fire District' };
  }
  if (/\b(?:water|utility|mud|wcid|fresh\s+water)\b/.test(combined)) {
    return { label: 'water district', quoteTitle: 'Water District' };
  }
  if (/\b(?:drainage|levee|flood)\b/.test(combined)) {
    return { label: 'drainage district', quoteTitle: 'Drainage District' };
  }
  if (/\birrigation\b/.test(combined)) {
    return { label: 'irrigation district', quoteTitle: 'Irrigation District' };
  }
  if (/\bhousing\b/.test(combined)) {
    return { label: 'housing authority', quoteTitle: 'Housing Authority' };
  }
  if (/\blibrary\b/.test(combined)) {
    return { label: 'public library', quoteTitle: 'Public Library' };
  }
  if (/\b(?:conservation|soil)\b/.test(combined)) {
    return { label: 'conservation district', quoteTitle: 'Conservation District' };
  }
  if (/\b(?:port|navigation)\b/.test(combined)) {
    return { label: 'port authority', quoteTitle: 'Port Authority' };
  }
  if (/\btransit\b/.test(combined)) {
    return { label: 'transit authority', quoteTitle: 'Transit Authority' };
  }
  if (/\bairport\b/.test(combined)) {
    return { label: 'airport authority', quoteTitle: 'Airport Authority' };
  }
  return { label: 'district office', quoteTitle: 'District Office' };
}

/**
 * Matches Texas Eminent Domain Reporting Database entities against active Texas Census units,
 * emitting verified office phones (with shared-manager phone holding), cross-source phone
 * observations, and unique website candidates.
 */
export function matchTxEminentDomainContacts(
  rows: readonly TxEminentDomainRow[],
  censusUnits: readonly TxCensusUnit[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): TxEminentDomainMatchResult {
  if (!IsoDateSchema.safeParse(options.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  const sourceUrl = options.sourceUrl ?? TX_EMINENT_DOMAIN_ENDPOINT;
  if (!SafeUrlSchema.safeParse(sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  const tally = createRefusalTally();
  const deduped = deduplicateNewestTxEntities(rows);

  // Count how many distinct entities share each phone number or website host.
  const phoneEntityCounts = new Map<string, number>();
  const siteHostCounts = new Map<string, number>();
  for (const row of deduped) {
    if (row.phone !== null) {
      phoneEntityCounts.set(row.phone, (phoneEntityCounts.get(row.phone) ?? 0) + 1);
    }
    if (row.website !== null) {
      try {
        const host = new URL(row.website).hostname.toLowerCase().replace(/^www\d?\./, '');
        siteHostCounts.set(host, (siteHostCounts.get(host) ?? 0) + 1);
      } catch {
        // Invalid URLs already rejected by sanitiseWebsiteCandidate.
      }
    }
  }

  const byName = new Map<string, TxCensusUnit[]>();
  for (const unit of censusUnits) {
    if (unit.active === false || unit.state !== 'TX') continue;
    const key = normaliseTxUnitName(unit.unit_name);
    if (key === '') continue;
    const list = byName.get(key) ?? [];
    list.push(unit);
    byName.set(key, list);
  }

  const contacts: ContactPoint[] = [];
  const phoneObservations: PhoneObservation[] = [];
  const websiteCandidates: TxWebsiteCandidate[] = [];
  const matchedPids = new Set<string>();
  let unmatchedRows = 0;

  for (const row of deduped) {
    const key = normaliseTxUnitName(row.entity_name);
    const candidates = byName.get(key);
    if (candidates === undefined || candidates.length === 0) {
      unmatchedRows += 1;
      tally.add('unmatched_unit');
      continue;
    }

    let unit: TxCensusUnit | undefined;
    if (candidates.length === 1) {
      const only = candidates[0];
      if (
        only !== undefined &&
        (row.county === null ||
          only.county_name === undefined ||
          only.county_name === null ||
          normaliseCountyKey(row.county) === normaliseCountyKey(only.county_name))
      ) {
        unit = only;
      }
    } else {
      let narrowed = candidates;
      if (row.county !== null) {
        const wantCounty = normaliseCountyKey(row.county);
        const byCounty = narrowed.filter(
          (c) => c.county_name !== undefined && normaliseCountyKey(c.county_name) === wantCounty,
        );
        if (byCounty.length > 0) narrowed = byCounty;
      }
      if (narrowed.length > 1 && row.zip !== null) {
        const byZip = narrowed.filter((c) => c.zip === row.zip);
        if (byZip.length > 0) narrowed = byZip;
      }
      if (narrowed.length === 1) unit = narrowed[0];
    }

    if (unit === undefined || matchedPids.has(unit.pid6)) {
      unmatchedRows += 1;
      tally.add('unmatched_unit');
      continue;
    }
    matchedPids.add(unit.pid6);

    const ownerKey = `census:${unit.pid6}`;
    if (
      isWithheldContactRole(row.entity_name) ||
      isWithheldContactRole(row.entity_type, unit.unit_name) ||
      isWithheldContactRole(unit.unit_name)
    ) {
      tally.add('office_withheld');
      continue;
    }
    const privacyIssue =
      privateOrCampaignProblem(row.entity_name) ?? privateOrCampaignProblem(unit.unit_name);
    if (privacyIssue !== null) {
      tally.add(privacyIssue);
      continue;
    }

    const { label, quoteTitle } = deskLabelForTxEntity(row.entity_type, row.entity_name, unit.kind);

    if (row.phone !== null) {
      const formatted = formatUsPhone(row.phone);
      const quote = `${unit.unit_name}, ${quoteTitle} ${formatted}`;
      const sharedCount = phoneEntityCounts.get(row.phone) ?? 1;
      const isSharedManager = sharedCount > TX_SHARED_MANAGER_PHONE_THRESHOLD;

      phoneObservations.push({
        owner_kind: 'unit',
        owner_key: ownerKey,
        raw_phone: row.phone,
        source_id: TX_EMINENT_DOMAIN_SOURCE_ID,
        source_url: sourceUrl,
        quote,
        checked_at: options.checkedAt,
        label,
        source_tier: 'state_register',
        publish_alone: !isSharedManager,
        unit_name: unit.unit_name,
        homepage_url: unit.website ?? null,
      });

      if (isSharedManager) {
        tally.add('shared_manager_phone');
      } else {
        contacts.push(
          buildContactPoint({
            owner_kind: 'unit',
            owner_key: ownerKey,
            official_role: null,
            kind: 'phone',
            value: formatted,
            label,
            source_id: TX_EMINENT_DOMAIN_SOURCE_ID,
            source_url: sourceUrl,
            quote,
            checked_at: options.checkedAt,
            confirmation: 'single_source',
            agreeing_sources: [TX_EMINENT_DOMAIN_SOURCE_ID],
            recipient_title: null,
          }),
        );
      }
    }

    if (row.website !== null && (unit.website === undefined || unit.website === null)) {
      let host = '';
      let hasPath = false;
      try {
        const parsed = new URL(row.website);
        host = parsed.hostname.toLowerCase().replace(/^www\d?\./, '');
        hasPath = parsed.pathname !== '/' && parsed.pathname !== '';
      } catch {
        host = '';
      }
      const hostUses = siteHostCounts.get(host) ?? 0;
      if (host !== '' && (hostUses === 1 || hasPath)) {
        websiteCandidates.push({
          owner_key: ownerKey,
          url: row.website,
          source_id: TX_EMINENT_DOMAIN_SOURCE_ID,
        });
      } else {
        tally.add('shared_management_host');
      }
    }
  }

  return {
    contacts,
    phoneObservations,
    websiteCandidates,
    matchedUnits: matchedPids.size,
    unmatchedRows,
    refusedByReason: tally.snapshot(),
  };
}
