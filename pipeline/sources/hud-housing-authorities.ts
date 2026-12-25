// U.S. Department of Housing and Urban Development (HUD) Public Housing Authorities ArcGIS
// FeatureServer reader. Queries only office-level agency columns (name, HA_PHN_NUM, street
// address, city, state, ZIP) in 2,000-row pages and strictly excludes executive-director columns.
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { PhoneObservation } from '../contacts/confirm.ts';
import {
  buildContactPoint,
  formatUsPhone,
  isWithheldContactRole,
  normaliseUsPhone,
  privateOrCampaignProblem,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import type { RunContext } from '../lib/runner.ts';

export const HUD_PHA_SOURCE_ID = 'hud-housing-authorities';
export const SOURCE_IDS = ['hud-housing-authorities'] as const;

export const HUD_PHA_QUERY_ENDPOINT =
  'https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/Public_Housing_Authorities/FeatureServer/0/query';

/** Standard HUD FeatureServer page size (two queries of 2,000 rows cover the national register). */
export const HUD_PHA_PAGE_SIZE = 2000;
const MAX_PAGES = 20;
const MAX_BYTES = 15_000_000;

/**
 * Explicit allowlist of office-level ArcGIS attributes requested in `outFields`. Executive-director
 * name, phone, fax, and email columns are intentionally omitted.
 */
export const HUD_PHA_OUT_FIELDS = [
  'PARTICIPANT_CODE',
  'FORMAL_PARTICIPANT_NAME',
  'HA_PHN_NUM',
  'STD_ADDR',
  'STD_CITY',
  'STD_ST',
  'STD_ZIP5',
] as const;

/** Normalized office-level record for one HUD Public Housing Authority (zero director columns). */
export const HudHousingAuthorityRowSchema = z.strictObject({
  participant_code: z.string().min(1).max(40).nullable(),
  name: z.string().min(1).max(300),
  phone: z
    .string()
    .regex(/^\d{10}$/)
    .nullable(),
  address: z.string().min(1).max(300).nullable(),
  city: z.string().min(1).max(150).nullable(),
  state: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  zip: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
});
export type HudHousingAuthorityRow = z.infer<typeof HudHousingAuthorityRowSchema>;

export class HudPhaFormatError extends Error {
  override readonly name = 'HudPhaFormatError';
}

const RawFeatureSchema = z.object({
  attributes: z.record(z.string(), z.unknown()),
});

const RawArcGisResponseSchema = z.object({
  error: z.unknown().optional(),
  exceededTransferLimit: z.boolean().optional(),
  features: z.array(RawFeatureSchema),
});

/** Builds one paginated ArcGIS FeatureServer query URL requesting only office columns. */
export function hudPhaQueryUrl(offset: number, pageSize: number = HUD_PHA_PAGE_SIZE): string {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: HUD_PHA_OUT_FIELDS.join(','),
    returnGeometry: 'false',
    orderByFields: 'OBJECTID ASC',
    resultOffset: String(offset),
    resultRecordCount: String(pageSize),
    f: 'json',
  });
  return `${HUD_PHA_QUERY_ENDPOINT}?${params.toString()}`;
}

function readStringAttr(
  attrs: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = attrs[key];
    if (value === null || value === undefined) continue;
    if (typeof value === 'string' || typeof value === 'number') {
      const trimmed = String(value).replace(/\s+/g, ' ').trim();
      if (trimmed !== '' && !/^(?:null|n\/?a|none)$/i.test(trimmed)) {
        return trimmed;
      }
    }
  }
  return null;
}

function normaliseZip5(raw: string | null): string | null {
  if (raw === null) return null;
  const match = /^(\d{1,5})(?:-\d{4})?$/.exec(raw.trim());
  if (match?.[1] === undefined) return null;
  return match[1].padStart(5, '0');
}

function normaliseStateCode(raw: string | null): string | null {
  if (raw === null) return null;
  const clean = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(clean) ? clean : null;
}

/**
 * Parses one ArcGIS FeatureServer JSON page into office-only `HudHousingAuthorityRow` entries.
 * Any director or personal-contact attributes present in the raw payload are strictly dropped.
 */
export function parseHudPhaPage(jsonText: string): {
  readonly rows: readonly HudHousingAuthorityRow[];
  readonly exceededTransferLimit: boolean;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new HudPhaFormatError('HUD PHA response is not valid JSON');
  }
  const parsed = RawArcGisResponseSchema.safeParse(raw);
  if (!parsed.success || parsed.data.error !== undefined) {
    throw new HudPhaFormatError('HUD PHA response is not an ArcGIS FeatureServer feature set');
  }

  const rows: HudHousingAuthorityRow[] = [];
  for (const feature of parsed.data.features) {
    const attrs = feature.attributes;
    const name = readStringAttr(attrs, ['FORMAL_PARTICIPANT_NAME', 'HA_NAME', 'NAME', 'name']);
    if (name === null) continue;

    const rawPhone = readStringAttr(attrs, ['HA_PHN_NUM']);
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);
    const address = readStringAttr(attrs, ['STD_ADDR', 'ADDRESS', 'address']);
    const city = readStringAttr(attrs, ['STD_CITY', 'CITY', 'city']);
    const state = normaliseStateCode(readStringAttr(attrs, ['STD_ST', 'STATE', 'state']));
    const zip = normaliseZip5(readStringAttr(attrs, ['STD_ZIP5', 'ZIP', 'zip']));
    const participantCode = readStringAttr(attrs, ['PARTICIPANT_CODE']);

    rows.push({
      participant_code: participantCode,
      name,
      phone,
      address,
      city,
      state,
      zip,
    });
  }

  return {
    rows,
    exceededTransferLimit: parsed.data.exceededTransferLimit === true,
  };
}

/**
 * Fetches all pages of the HUD Public Housing Authorities FeatureServer through the run's fetcher
 * in `HUD_PHA_PAGE_SIZE`-row increments.
 */
export async function fetchHudHousingAuthorities(
  ctx: RunContext,
  opts: { readonly pageSize?: number; readonly maxPages?: number } = {},
): Promise<readonly HudHousingAuthorityRow[]> {
  const pageSize = opts.pageSize ?? HUD_PHA_PAGE_SIZE;
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const allRows: HudHousingAuthorityRow[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    const offset = page * pageSize;
    const url = hudPhaQueryUrl(offset, pageSize);
    const fetched = await ctx.fetcher.fetch({ url, class: 'api', maxBytes: MAX_BYTES });
    if (fetched.kind !== 'ok') {
      const reason =
        fetched.kind === 'error' || fetched.kind === 'disallowed' ? fetched.reason : fetched.kind;
      throw new HudPhaFormatError(`HUD PHA fetch failed at offset ${String(offset)}: ${reason}`);
    }
    const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) {
      throw new HudPhaFormatError(`HUD PHA cached response missing at offset ${String(offset)}`);
    }
    const text = new TextDecoder('utf-8').decode(bytes);
    const parsed = parseHudPhaPage(text);
    allRows.push(...parsed.rows);
    if (!parsed.exceededTransferLimit || parsed.rows.length === 0) {
      break;
    }
  }

  return allRows;
}

export type CensusUnitSummary = {
  readonly pid6: string;
  readonly unit_name: string;
  readonly state: string | null;
  readonly zip: string | null;
  readonly tab?: string;
  readonly function_name?: string | null;
  readonly active?: boolean;
};

export function isCensusHousingUnit(unit: CensusUnitSummary): boolean {
  if (unit.active === false) return false;
  if (unit.tab !== undefined && unit.tab !== 'Special District') return false;
  if (unit.function_name !== undefined && unit.function_name !== null) {
    if (/\bhousing\b/i.test(unit.function_name)) return true;
  }
  return /\bhousing\s+(?:authority|commission|agency|board|district)\b/i.test(unit.unit_name);
}

function normaliseAuthorityName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\bco\b/g, 'county')
    .replace(/\bst\b/g, 'saint')
    .replace(
      /\b(?:public\s+)?(?:housing\s+and\s+redevelopment|redevelopment\s+and\s+housing|housing)\s+(?:authority|commission|agency|board|district)\b/g,
      ' ',
    )
    .replace(/\b(?:the|of|for|city|town|village|borough|parish)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

export type HudPhaMatchResult = {
  readonly contacts: readonly ContactPoint[];
  readonly phoneObservations: readonly PhoneObservation[];
  readonly matchedUnits: number;
  readonly unmatchedRows: number;
};

/**
 * Matches HUD Public Housing Authority rows to active Census housing special districts by state
 * and normalized authority name (breaking ties with 5-digit ZIP), and emits unit phone and
 * postal-address contact points plus phone observations for cross-source confirmation.
 */
export function matchHudHousingAuthorities(
  rows: readonly HudHousingAuthorityRow[],
  censusUnits: readonly CensusUnitSummary[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): HudPhaMatchResult {
  if (!IsoDateSchema.safeParse(options.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  const sourceUrl = options.sourceUrl ?? HUD_PHA_QUERY_ENDPOINT;
  if (!SafeUrlSchema.safeParse(sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  const byStateAndName = new Map<string, CensusUnitSummary[]>();
  for (const unit of censusUnits) {
    if (!isCensusHousingUnit(unit) || unit.state === null) continue;
    const key = `${unit.state}|${normaliseAuthorityName(unit.unit_name)}`;
    const list = byStateAndName.get(key) ?? [];
    list.push(unit);
    byStateAndName.set(key, list);
  }

  const contacts: ContactPoint[] = [];
  const phoneObservations: PhoneObservation[] = [];
  const matchedPids = new Set<string>();
  let unmatchedRows = 0;

  for (const row of rows) {
    if (row.state === null) {
      unmatchedRows += 1;
      continue;
    }
    const candidates = byStateAndName.get(`${row.state}|${normaliseAuthorityName(row.name)}`);
    if (candidates === undefined || candidates.length === 0) {
      unmatchedRows += 1;
      continue;
    }

    let unit: CensusUnitSummary | undefined;
    if (candidates.length === 1) {
      unit = candidates[0];
    } else if (row.zip !== null) {
      const zipMatches = candidates.filter((c) => c.zip === row.zip);
      if (zipMatches.length === 1) unit = zipMatches[0];
    }
    if (unit === undefined || matchedPids.has(unit.pid6)) {
      unmatchedRows += 1;
      continue;
    }
    matchedPids.add(unit.pid6);

    const ownerKey = `census:${unit.pid6}`;
    if (
      isWithheldContactRole(row.name, unit.unit_name) ||
      privateOrCampaignProblem(row.name, unit.unit_name) !== null
    ) {
      continue;
    }
    if (row.phone !== null) {
      const formatted = formatUsPhone(row.phone);
      const quote = `${row.name}, ${formatted}`;
      contacts.push(
        buildContactPoint({
          owner_kind: 'unit',
          owner_key: ownerKey,
          official_role: null,
          kind: 'phone',
          value: formatted,
          label: 'housing authority office',
          source_id: HUD_PHA_SOURCE_ID,
          source_url: sourceUrl,
          quote,
          checked_at: options.checkedAt,
          confirmation: 'single_source',
          agreeing_sources: [HUD_PHA_SOURCE_ID],
          recipient_title: null,
        }),
      );
      phoneObservations.push({
        owner_kind: 'unit',
        owner_key: ownerKey,
        raw_phone: row.phone,
        source_id: HUD_PHA_SOURCE_ID,
        source_url: sourceUrl,
        quote,
        checked_at: options.checkedAt,
        label: 'housing authority office',
        source_tier: 'federal_register',
        unit_name: unit.unit_name,
      });
    }

    if (row.address !== null && row.city !== null && row.zip !== null) {
      const formattedAddress = `${row.address}, ${row.city}, ${row.state} ${row.zip}`;
      contacts.push(
        buildContactPoint({
          owner_kind: 'unit',
          owner_key: ownerKey,
          official_role: null,
          kind: 'postal_address',
          value: formattedAddress,
          label: 'housing authority office',
          source_id: HUD_PHA_SOURCE_ID,
          source_url: sourceUrl,
          quote: `${row.name}, ${formattedAddress}`,
          checked_at: options.checkedAt,
          confirmation: 'single_source',
          agreeing_sources: [HUD_PHA_SOURCE_ID],
          recipient_title: null,
        }),
      );
    }
  }

  return {
    contacts,
    phoneObservations,
    matchedUnits: matchedPids.size,
    unmatchedRows,
  };
}
