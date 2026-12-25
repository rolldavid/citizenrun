// Washington State Auditor's Office (SAO) Financial Intelligence Tool (FIT) Local Governments
// directory reader (`https://portal.sao.wa.gov/FIT/api/LocalGovernments`). Reads active taxing
// local government records, excludes inactive and non-taxing agencies, emits schema-rev-35-compliant
// PO Box and verified public-building postal addresses, and surfaces official website candidates.
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  buildVerifiedPostalAddress,
  cleanDirectoryField,
  createRefusalTally,
  fetchCachedContactFeed,
  normaliseCountyKey,
  normaliseZip5,
  sanitiseWebsiteCandidate,
} from '../contacts/feed-cache.ts';
import type { ContactFeedLoadResult } from '../contacts/feed-cache.ts';
import {
  buildContactPoint,
  isWithheldContactRole,
  privateOrCampaignProblem,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import type { RunContext } from '../lib/runner.ts';

export const WA_SAO_SOURCE_ID = 'wa-sao-local-governments';
export const SOURCE_IDS = ['wa-sao-local-governments'] as const;

export const WA_SAO_FIT_ENDPOINT = 'https://portal.sao.wa.gov/FIT/api/LocalGovernments';
export const WA_SAO_MIN_ROWS = 2000;
export const WA_SAO_MAX_DROP_FRACTION = 0.05;
const MAX_BYTES = 15_000_000;

/** Agency types in FIT that are not Census taxing local governments and must be skipped. */
const NON_TAXING_GOV_TYPE =
  /\b(?:state\s+agency|state\s+government|interlocal|risk\s+pool|insurance\s+pool|association|consortium|non-?profit|private|tribal|federal|university|college)\b/i;

const INACTIVE_STATUS = /\b(?:inactive|dissolved|merged|closed|terminated)\b/i;

export const WaSaoLocalGovRowSchema = z.strictObject({
  mcag: z.string().min(1).max(32).nullable(),
  common_name: z.string().min(1).max(300),
  gov_type: z.string().min(1).max(160).nullable(),
  county: z.string().min(1).max(120).nullable(),
  website: SafeUrlSchema.nullable(),
  street_address: z.string().min(1).max(300).nullable(),
  po_box: z.string().min(1).max(120).nullable(),
  city: z.string().min(1).max(150).nullable(),
  zip: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  governing_body_size: z.number().int().positive().max(200).nullable(),
});
export type WaSaoLocalGovRow = z.infer<typeof WaSaoLocalGovRowSchema>;

export class WaSaoFormatError extends Error {
  override readonly name = 'WaSaoFormatError';
}

function readFirst(
  record: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const val = cleanDirectoryField(record[key]);
    if (val !== null) return val;
  }
  return null;
}

function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= 200) return raw;
  if (typeof raw === 'string' && /^\d{1,3}$/.test(raw.trim())) {
    const n = Number(raw.trim());
    return n > 0 && n <= 200 ? n : null;
  }
  return null;
}

/**
 * Parses the Washington SAO FIT `LocalGovernments` JSON array into active, local-government-only
 * `WaSaoLocalGovRow` entries. Skips inactive rows and non-taxing agencies.
 */
export function parseWaSaoLocalGovernments(jsonText: string): readonly WaSaoLocalGovRow[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new WaSaoFormatError('WA SAO FIT response is not valid JSON');
  }
  if (!Array.isArray(raw)) {
    throw new WaSaoFormatError('WA SAO FIT response is not a JSON array');
  }

  const rows: WaSaoLocalGovRow[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Readonly<Record<string, unknown>>;

    const status = readFirst(record, ['status', 'Status', 'entityStatus']);
    if (status !== null && INACTIVE_STATUS.test(status)) continue;
    if (record['isActive'] === false || record['active'] === false) continue;

    const govType = readFirst(record, [
      'govType',
      'governmentType',
      'governmentTypeDescription',
      'type',
    ]);
    if (govType !== null && NON_TAXING_GOV_TYPE.test(govType)) continue;

    const commonName = readFirst(record, ['commonName', 'CommonName', 'name', 'entityName']);
    if (commonName === null) continue;

    const mcag = readFirst(record, ['mcag', 'MCAG', 'mcagNumber']);
    const county = readFirst(record, ['county', 'County', 'countyName']);
    const website = sanitiseWebsiteCandidate(
      readFirst(record, ['website', 'Website', 'webAddress']),
    );
    const streetAddress = readFirst(record, ['streetAddress', 'StreetAddress', 'physicalAddress']);
    const poBox = readFirst(record, ['poBox', 'POBox', 'poBoxAddress', 'mailingPoBox']);
    const city = readFirst(record, ['city', 'City', 'mailingCity']);
    const zip = normaliseZip5(readFirst(record, ['zip', 'Zip', 'zipCode', 'postalCode']));
    const governingBodySize = parsePositiveInt(
      record['governingBodySize'] ?? record['GoverningBodySize'],
    );

    rows.push({
      mcag,
      common_name: commonName,
      gov_type: govType,
      county,
      website,
      street_address: streetAddress,
      po_box: poBox,
      city,
      zip,
      governing_body_size: governingBodySize,
    });
  }

  return rows;
}

/**
 * Fetches the Washington SAO FIT LocalGovernments JSON with ETag/Last-Modified conditional headers,
 * SHA-256 change detection, row-count alarms (`WA_SAO_MIN_ROWS`), and last-good retention.
 */
export async function fetchWaSaoLocalGovernments(
  ctx: RunContext,
  opts: { readonly minRows?: number; readonly maxDropFraction?: number } = {},
): Promise<ContactFeedLoadResult<WaSaoLocalGovRow>> {
  return fetchCachedContactFeed(ctx, {
    sourceId: WA_SAO_SOURCE_ID,
    url: WA_SAO_FIT_ENDPOINT,
    fetchClass: 'api',
    rowSchema: WaSaoLocalGovRowSchema,
    parse: parseWaSaoLocalGovernments,
    maxBytes: MAX_BYTES,
    minRows: opts.minRows ?? WA_SAO_MIN_ROWS,
    maxDropFraction: opts.maxDropFraction ?? WA_SAO_MAX_DROP_FRACTION,
  });
}

export type WaCensusUnit = {
  readonly pid6: string;
  readonly unit_name: string;
  readonly kind: string;
  readonly state: string | null;
  readonly county_name?: string | null;
  readonly zip?: string | null;
  readonly website?: string | null;
  readonly active?: boolean;
};

export type WaWebsiteCandidate = {
  readonly owner_key: string;
  readonly url: string;
  readonly source_id: string;
};

export type WaSaoMatchResult = {
  readonly contacts: readonly ContactPoint[];
  readonly websiteCandidates: readonly WaWebsiteCandidate[];
  readonly matchedUnits: number;
  readonly unmatchedRows: number;
  readonly refusedByReason: Readonly<Record<string, number>>;
};

export function normaliseWaGovName(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,]/g, '')
    .replace(/\bno\.?\s*(\d+)\b/g, '$1')
    .replace(/\bnumber\s+(\d+)\b/g, '$1')
    .replace(/\b(?:city|town)\s+of\s+/g, '')
    .replace(/\b(?:city|town|the|of)\b/g, ' ')
    .replace(/\bdist\b/g, 'district')
    .replace(/\bfpd\b/g, 'fire protection district')
    .replace(/\bpud\b/g, 'public utility district')
    .replace(/\bco\b/g, 'county')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Matches Washington SAO FIT records against active Washington Census units, emitting verified
 * PO Box / public-building postal addresses (skipping shared streets and unverified residential
 * streets) and single-unit official website candidates.
 */
export function matchWaSaoContacts(
  rows: readonly WaSaoLocalGovRow[],
  censusUnits: readonly WaCensusUnit[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): WaSaoMatchResult {
  if (!IsoDateSchema.safeParse(options.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  const sourceUrl = options.sourceUrl ?? WA_SAO_FIT_ENDPOINT;
  if (!SafeUrlSchema.safeParse(sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  const tally = createRefusalTally();
  const byName = new Map<string, WaCensusUnit[]>();
  for (const unit of censusUnits) {
    if (unit.active === false || unit.state !== 'WA') continue;
    const key = normaliseWaGovName(unit.unit_name);
    if (key === '') continue;
    const list = byName.get(key) ?? [];
    list.push(unit);
    byName.set(key, list);
  }

  // First pass: resolve matches and count shared hosts & shared streets.
  type MatchedWa = {
    readonly row: WaSaoLocalGovRow;
    readonly unit: WaCensusUnit;
    readonly ownerKey: string;
  };
  const matched: MatchedWa[] = [];
  const matchedPids = new Set<string>();
  const siteHostCounts = new Map<string, number>();
  const streetOwners = new Map<string, Set<string>>();
  let unmatchedRows = 0;

  for (const row of rows) {
    const key = normaliseWaGovName(row.common_name);
    const candidates = byName.get(key);
    if (candidates === undefined || candidates.length === 0) {
      unmatchedRows += 1;
      tally.add('unmatched_unit');
      continue;
    }

    let unit: WaCensusUnit | undefined;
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
    matched.push({ row, unit, ownerKey });

    if (row.website !== null) {
      try {
        const host = new URL(row.website).hostname.toLowerCase().replace(/^www\d?\./, '');
        siteHostCounts.set(host, (siteHostCounts.get(host) ?? 0) + 1);
      } catch {
        // Already filtered by sanitiseWebsiteCandidate.
      }
    }

    const preview = buildVerifiedPostalAddress({
      unitName: unit.unit_name,
      poBox: row.po_box,
      street: row.street_address,
      city: row.city,
      state: 'WA',
      zip: row.zip,
      allowStreet: unit.website !== undefined && unit.website !== null,
    });
    if (preview?.streetDedupeKey !== null && preview?.streetDedupeKey !== undefined) {
      const owners = streetOwners.get(preview.streetDedupeKey) ?? new Set<string>();
      owners.add(ownerKey);
      streetOwners.set(preview.streetDedupeKey, owners);
    }
  }

  const contacts: ContactPoint[] = [];
  const websiteCandidates: WaWebsiteCandidate[] = [];

  for (const { row, unit, ownerKey } of matched) {
    if (
      isWithheldContactRole(row.common_name) ||
      isWithheldContactRole(row.gov_type, unit.unit_name) ||
      isWithheldContactRole(unit.unit_name)
    ) {
      tally.add('office_withheld');
      continue;
    }
    const privacyIssue =
      privateOrCampaignProblem(row.common_name) ?? privateOrCampaignProblem(unit.unit_name);
    if (privacyIssue !== null) {
      tally.add(privacyIssue);
      continue;
    }

    // 1. Verified PO Box or public-building street address.
    if (row.po_box !== null || row.street_address !== null) {
      const verified = buildVerifiedPostalAddress({
        unitName: unit.unit_name,
        poBox: row.po_box,
        street: row.street_address,
        city: row.city,
        state: 'WA',
        zip: row.zip,
        allowStreet: unit.website !== undefined && unit.website !== null,
      });
      if (verified === null) {
        tally.add('no_public_building');
      } else if (
        verified.streetDedupeKey !== null &&
        (streetOwners.get(verified.streetDedupeKey)?.size ?? 0) > 1
      ) {
        tally.add('shared_street');
      } else {
        contacts.push(
          buildContactPoint({
            owner_kind: 'unit',
            owner_key: ownerKey,
            official_role: null,
            kind: 'postal_address',
            value: verified.value,
            label: verified.kind === 'po_box' ? 'mailing address' : 'main office',
            source_id: WA_SAO_SOURCE_ID,
            source_url: sourceUrl,
            quote: verified.quote,
            checked_at: options.checkedAt,
            confirmation: 'single_source',
            agreeing_sources: [WA_SAO_SOURCE_ID],
            recipient_title: null,
          }),
        );
      }
    }

    // 2. Website candidate for units currently lacking a validated website.
    if (row.website !== null && (unit.website === undefined || unit.website === null)) {
      let host = '';
      try {
        host = new URL(row.website).hostname.toLowerCase().replace(/^www\d?\./, '');
      } catch {
        host = '';
      }
      if (host !== '' && (siteHostCounts.get(host) ?? 0) === 1) {
        websiteCandidates.push({
          owner_key: ownerKey,
          url: row.website,
          source_id: WA_SAO_SOURCE_ID,
        });
      } else {
        tally.add('shared_management_host');
      }
    }
  }

  return {
    contacts,
    websiteCandidates,
    matchedUnits: matchedPids.size,
    unmatchedRows,
    refusedByReason: tally.snapshot(),
  };
}
