// USGS National Structures MapServer reader for official city/town halls (layer 39) and county
// courthouses (layer 40). Paginates both layers in 2,000-row increments, stores
// `PERMANENT_IDENTIFIER` beside `OBJECTID` (because `OBJECTID` can change across map
// republications), matches active Census units strictly on name, kind, and ZIP, and holds any
// map row whose street address conflicts with another authoritative source for the same unit.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  contactFeedSnapshotKey,
  createContactFeedSnapshotSchema,
  createRefusalTally,
  sha256Digest,
} from '../contacts/feed-cache.ts';
import type { ContactFeedLoadResult, ContactFeedSnapshot } from '../contacts/feed-cache.ts';
import {
  buildContactPoint,
  hasPublicBuildingBeforeStreet,
  isPoBoxAddress,
  isStreetAddress,
  isWithheldContactRole,
  privateOrCampaignProblem,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import type { RunContext } from '../lib/runner.ts';

export const USGS_TOWN_HALLS_SOURCE_ID = 'usgs-national-structures' as const;
export const SOURCE_IDS = [USGS_TOWN_HALLS_SOURCE_ID] as const;

export const USGS_TOWN_HALLS_LAYER = 39 as const;
export const USGS_COURTHOUSES_LAYER = 40 as const;
export const USGS_STRUCTURE_LAYERS = [USGS_TOWN_HALLS_LAYER, USGS_COURTHOUSES_LAYER] as const;
export type UsgsStructureLayer = (typeof USGS_STRUCTURE_LAYERS)[number];

export const USGS_STRUCTURES_BASE_URL =
  'https://carto.nationalmap.gov/arcgis/rest/services/structures/MapServer';

/** Standard USGS National Structures MapServer page size (about 13 pages cover layers 39 and 40). */
export const USGS_STRUCTURES_PAGE_SIZE = 2000;
const MAX_PAGES_PER_LAYER = 30;
const MAX_BYTES = 15_000_000;
const MAX_DROP_FRACTION = 0.05;

/** Explicit allowlist of structure attributes requested in `outFields`. */
export const USGS_STRUCTURES_OUT_FIELDS = [
  'OBJECTID',
  'PERMANENT_IDENTIFIER',
  'NAME',
  'ADDRESS',
  'CITY',
  'STATE',
  'ZIPCODE',
  'FTYPE',
  'FCODE',
  'LOADDATE',
] as const;

export const UsgsStructureRowSchema = z.strictObject({
  layer: z.union([z.literal(USGS_TOWN_HALLS_LAYER), z.literal(USGS_COURTHOUSES_LAYER)]),
  building_kind: z.enum(['town_hall', 'courthouse']),
  /** Durable identifier that survives map republications where `object_id` may shift. */
  permanent_identifier: z.string().min(1).max(120),
  /** ArcGIS layer `OBJECTID` stored beside `permanent_identifier` for traceability. */
  object_id: z.int().nonnegative().nullable(),
  name: z.string().min(1).max(300),
  address: z.string().min(1).max(300),
  city: z.string().min(1).max(150),
  state: z.string().regex(/^[A-Z]{2}$/),
  zip: z.string().regex(/^\d{5}$/),
  ftype: z.int().nullable(),
  fcode: z.int().nullable(),
  load_date: IsoDateSchema.nullable(),
});
export type UsgsStructureRow = z.infer<typeof UsgsStructureRowSchema>;

export class UsgsStructuresFormatError extends Error {
  override readonly name = 'UsgsStructuresFormatError';
}

const RawFeatureSchema = z.object({
  attributes: z.record(z.string(), z.unknown()),
});

const RawArcGisResponseSchema = z.object({
  error: z.unknown().optional(),
  exceededTransferLimit: z.boolean().optional(),
  features: z.array(RawFeatureSchema),
});

/** Endpoint URL for one USGS National Structures MapServer layer query. */
export function usgsLayerEndpoint(layer: UsgsStructureLayer): string {
  return `${USGS_STRUCTURES_BASE_URL}/${String(layer)}/query`;
}

/** Builds one paginated ArcGIS MapServer query URL for a structures layer. */
export function usgsStructuresQueryUrl(
  layer: UsgsStructureLayer,
  offset: number,
  pageSize: number = USGS_STRUCTURES_PAGE_SIZE,
): string {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: USGS_STRUCTURES_OUT_FIELDS.join(','),
    returnGeometry: 'false',
    orderByFields: 'OBJECTID ASC',
    resultOffset: String(offset),
    resultRecordCount: String(pageSize),
    f: 'json',
  });
  return `${usgsLayerEndpoint(layer)}?${params.toString()}`;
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
      if (trimmed !== '' && !/^(?:null|n\/?a|none|unknown)$/i.test(trimmed)) {
        return trimmed;
      }
    }
  }
  return null;
}

function readIntAttr(
  attrs: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): number | null {
  for (const key of keys) {
    const value = attrs[key];
    if (typeof value === 'number' && Number.isInteger(value)) return value;
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
      return Number(value.trim());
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

function parseLoadDate(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      const iso = d.toISOString().slice(0, 10);
      return IsoDateSchema.safeParse(iso).success ? iso : null;
    }
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      const iso = trimmed.slice(0, 10);
      return IsoDateSchema.safeParse(iso).success ? iso : null;
    }
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) {
      const iso = new Date(ms).toISOString().slice(0, 10);
      return IsoDateSchema.safeParse(iso).success ? iso : null;
    }
  }
  return null;
}

/**
 * Parses one ArcGIS MapServer JSON page from layer 39 (town halls) or layer 40 (courthouses).
 * Rows missing `PERMANENT_IDENTIFIER`, `NAME`, `ADDRESS`, `CITY`, `STATE`, or 5-digit `ZIPCODE`
 * are skipped cleanly.
 */
export function parseUsgsStructuresPage(
  jsonText: string,
  layer: UsgsStructureLayer,
): {
  readonly rows: readonly UsgsStructureRow[];
  readonly exceededTransferLimit: boolean;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new UsgsStructuresFormatError('USGS structures response is not valid JSON');
  }
  const parsed = RawArcGisResponseSchema.safeParse(raw);
  if (!parsed.success || parsed.data.error !== undefined) {
    throw new UsgsStructuresFormatError(
      'USGS structures response is not an ArcGIS MapServer feature set',
    );
  }

  const buildingKind = layer === USGS_TOWN_HALLS_LAYER ? 'town_hall' : 'courthouse';
  const rows: UsgsStructureRow[] = [];

  for (const feature of parsed.data.features) {
    const attrs = feature.attributes;
    const permanentId = readStringAttr(attrs, ['PERMANENT_IDENTIFIER', 'permanent_identifier']);
    const name = readStringAttr(attrs, ['NAME', 'name']);
    const address = readStringAttr(attrs, ['ADDRESS', 'address']);
    const city = readStringAttr(attrs, ['CITY', 'city']);
    const state = normaliseStateCode(readStringAttr(attrs, ['STATE', 'state']));
    const zip = normaliseZip5(readStringAttr(attrs, ['ZIPCODE', 'ZIP', 'zipcode', 'zip']));
    if (
      permanentId === null ||
      name === null ||
      address === null ||
      city === null ||
      state === null ||
      zip === null
    ) {
      continue;
    }
    const objectId = readIntAttr(attrs, ['OBJECTID', 'objectid']);
    const ftype = readIntAttr(attrs, ['FTYPE', 'ftype']);
    const fcode = readIntAttr(attrs, ['FCODE', 'fcode']);
    const loadDate = parseLoadDate(attrs['LOADDATE'] ?? attrs['loaddate']);

    rows.push({
      layer,
      building_kind: buildingKind,
      permanent_identifier: permanentId,
      object_id: objectId !== null && objectId >= 0 ? objectId : null,
      name,
      address,
      city,
      state,
      zip,
      ftype,
      fcode,
      load_date: loadDate,
    });
  }

  return {
    rows,
    exceededTransferLimit: parsed.data.exceededTransferLimit === true,
  };
}

/**
 * Fetches all paginated pages of USGS National Structures layers 39 (town halls) and 40
 * (courthouses) with snapshot retention and a 5% / zero-row drop alarm.
 */
export async function fetchUsgsTownHalls(
  ctx: RunContext,
  opts: {
    readonly pageSize?: number;
    readonly maxPagesPerLayer?: number;
    readonly minRows?: number;
    readonly maxDropFraction?: number;
  } = {},
): Promise<ContactFeedLoadResult<UsgsStructureRow>> {
  const pageSize = opts.pageSize ?? USGS_STRUCTURES_PAGE_SIZE;
  const maxPages = opts.maxPagesPerLayer ?? MAX_PAGES_PER_LAYER;
  const maxDropFraction = opts.maxDropFraction ?? MAX_DROP_FRACTION;
  const snapshotKey = contactFeedSnapshotKey(USGS_TOWN_HALLS_SOURCE_ID);
  const snapshotSchema = createContactFeedSnapshotSchema(UsgsStructureRowSchema);
  const previous = await ctx.bucket.readIndexFile(snapshotKey, snapshotSchema);

  const collected: UsgsStructureRow[] = [];
  const seenPermanentIds = new Set<string>();
  const rawChunks: string[] = [];

  try {
    for (const layer of USGS_STRUCTURE_LAYERS) {
      for (let page = 0; page < maxPages; page += 1) {
        const offset = page * pageSize;
        const url = usgsStructuresQueryUrl(layer, offset, pageSize);
        const fetched = await ctx.fetcher.fetch({ url, class: 'api', maxBytes: MAX_BYTES });
        if (fetched.kind !== 'ok') {
          const reason =
            fetched.kind === 'error' || fetched.kind === 'disallowed'
              ? fetched.reason
              : fetched.kind;
          throw new UsgsStructuresFormatError(
            `USGS layer ${String(layer)} fetch failed at offset ${String(offset)}: ${reason}`,
          );
        }
        const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
        if (bytes === null) {
          throw new UsgsStructuresFormatError(
            `USGS layer ${String(layer)} cached response missing at offset ${String(offset)}`,
          );
        }
        const text = new TextDecoder('utf-8').decode(bytes);
        rawChunks.push(text);
        const parsed = parseUsgsStructuresPage(text, layer);
        for (const row of parsed.rows) {
          const dedupeKey = `${String(row.layer)}:${row.permanent_identifier}`;
          if (!seenPermanentIds.has(dedupeKey)) {
            seenPermanentIds.add(dedupeKey);
            collected.push(row);
          }
        }
        if (!parsed.exceededTransferLimit || parsed.rows.length === 0) {
          break;
        }
      }
    }
  } catch (error) {
    ctx.log.warn('contacts.feed.fetch_error', {
      source_id: USGS_TOWN_HALLS_SOURCE_ID,
      error_class: error instanceof Error ? error.name.slice(0, 80) : 'UnknownError',
      retained_previous: previous !== null,
      retained_rows: previous?.row_count ?? 0,
    });
    if (previous !== null) {
      return {
        status: 'retained_on_error',
        rows: previous.rows,
        checkedAt: previous.checked_at,
        sha256: previous.sha256,
        etag: previous.etag,
        lastModified: previous.last_modified,
        alarmReason: 'fetch_error',
      };
    }
    return {
      status: 'unavailable',
      rows: [],
      checkedAt: ctx.today,
      sha256: null,
      etag: null,
      lastModified: null,
      alarmReason: 'fetch_error',
    };
  }

  let alarmReason: string | null = null;
  if (collected.length === 0) {
    alarmReason = 'zero_rows';
  } else if (opts.minRows !== undefined && collected.length < opts.minRows) {
    alarmReason = 'below_min_rows';
  } else if (previous !== null && previous.row_count > 0) {
    const dropFraction = (previous.row_count - collected.length) / previous.row_count;
    if (dropFraction > maxDropFraction) {
      alarmReason = 'row_count_drop';
    }
  }

  if (alarmReason !== null) {
    ctx.log.warn('contacts.feed.row_drop_alarm', {
      source_id: USGS_TOWN_HALLS_SOURCE_ID,
      reason: alarmReason,
      observed_rows: collected.length,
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

  const sha256 = sha256Digest(rawChunks.join('\n'));
  if (previous !== null && sha256 === previous.sha256) {
    return {
      status: 'unchanged',
      rows: previous.rows,
      checkedAt: previous.checked_at,
      sha256: previous.sha256,
      etag: previous.etag,
      lastModified: previous.last_modified,
      alarmReason: null,
    };
  }

  const nextSnapshot: ContactFeedSnapshot<UsgsStructureRow> = {
    source_id: USGS_TOWN_HALLS_SOURCE_ID,
    url: usgsLayerEndpoint(USGS_TOWN_HALLS_LAYER),
    etag: null,
    last_modified: null,
    sha256,
    checked_at: ctx.today,
    row_count: collected.length,
    rows: collected,
  };
  await ctx.bucket.putJson(snapshotKey, nextSnapshot, snapshotSchema);

  return {
    status: 'updated',
    rows: collected,
    checkedAt: ctx.today,
    sha256,
    etag: null,
    lastModified: null,
    alarmReason: null,
  };
}

export type UsgsCensusUnit = {
  readonly pid6: string;
  readonly unit_name: string;
  readonly kind: string;
  readonly state: string | null;
  readonly zip: string | null;
  readonly active?: boolean;
};

const FEDERAL_OR_STATE_COURT =
  /\b(?:united\s+states|u\.?\s*s\.?|federal|supreme\s+court|appellate|court\s+of\s+appeals|bankruptcy|tax\s+court|district\s+court\s+of\s+the\s+united\s+states)\b/i;

const DIRECTION_WORDS: Readonly<Record<string, string>> = {
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  northeast: 'ne',
  northwest: 'nw',
  southeast: 'se',
  southwest: 'sw',
};

const STREET_SUFFIXES: Readonly<Record<string, string>> = {
  street: 'st',
  avenue: 'ave',
  boulevard: 'blvd',
  road: 'rd',
  drive: 'dr',
  lane: 'ln',
  court: 'ct',
  place: 'pl',
  parkway: 'pkwy',
  highway: 'hwy',
  terrace: 'ter',
  circle: 'cir',
  trail: 'trl',
  way: 'way',
  square: 'sq',
  plaza: 'plz',
};

/**
 * Extracts a normalized house-number + street comparison signature from a street postal address,
 * or returns null for PO boxes / non-street strings.
 */
export function streetAddressSignature(addressText: string): {
  readonly houseNumber: string;
  readonly canonicalStreet: string;
} | null {
  if (isPoBoxAddress(addressText) || !isStreetAddress(addressText)) return null;
  const segments = addressText
    .split(/[,\n]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const streetSegment = segments.find((seg) => /^\d{1,6}[a-z]?\s+\S/i.test(seg));
  if (streetSegment === undefined) return null;
  const cleaned = streetSegment
    .toLowerCase()
    .replace(/[.'\u2019#]/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = cleaned.split(' ').filter((t) => t !== '');
  const houseNumber = tokens[0];
  if (houseNumber === undefined || !/^\d{1,6}[a-z]?$/.test(houseNumber)) return null;
  const rest = tokens
    .slice(1)
    .map((token) => DIRECTION_WORDS[token] ?? STREET_SUFFIXES[token] ?? token);
  if (rest.length === 0) return null;
  return {
    houseNumber,
    canonicalStreet: `${houseNumber} ${rest.join(' ')}`,
  };
}

/** True when two street addresses agree on house number and normalized street. */
export function streetAddressesAgree(first: string, second: string): boolean {
  const sigA = streetAddressSignature(first);
  const sigB = streetAddressSignature(second);
  if (sigA === null || sigB === null) return false;
  if (sigA.canonicalStreet === sigB.canonicalStreet) return true;
  // Agree when house numbers match and leading street name token matches (ignoring trailing suite/unit).
  const firstStreetWordA = sigA.canonicalStreet.split(' ')[1];
  const firstStreetWordB = sigB.canonicalStreet.split(' ')[1];
  return (
    sigA.houseNumber === sigB.houseNumber &&
    firstStreetWordA !== undefined &&
    firstStreetWordA === firstStreetWordB
  );
}

function normaliseLocalityCore(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,-]/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\bst\b/g, 'saint')
    .replace(
      /\b(?:city|town|village|borough|township|twp|municipality|charter|county|parish|hall|courthouse|court\s+house|municipal\s+(?:building|center|hall|complex|offices?)|government\s+center|civic\s+center|annex|old|historic|new|the|of)\b/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function expectedKindGroupForUnit(kind: string): 'municipal' | 'county' | null {
  if (kind === 'city' || kind === 'township') return 'municipal';
  if (kind === 'county') return 'county';
  return null;
}

function labelForUsgsRow(row: UsgsStructureRow): string {
  if (row.building_kind === 'courthouse') return 'courthouse';
  if (/\bcity\s+hall\b/i.test(row.name)) return 'city hall';
  if (/\bvillage\s+hall\b/i.test(row.name)) return 'village hall';
  if (/\bborough\s+hall\b/i.test(row.name)) return 'borough hall';
  if (/\btownship\s+hall\b/i.test(row.name)) return 'township hall';
  return 'town hall';
}

function buildingPrefixForQuote(row: UsgsStructureRow): string {
  const name = row.name.trim();
  const sampleQuote = `${name}, ${row.address}, ${row.city}, ${row.state} ${row.zip}`;
  const streetPart = `${row.address}, ${row.city}, ${row.state} ${row.zip}`;
  if (hasPublicBuildingBeforeStreet(sampleQuote, streetPart, 'government')) {
    return name;
  }
  return row.building_kind === 'courthouse' ? `${name} Courthouse` : `${name} Town Hall`;
}

export type UsgsTownHallsMatchOptions = {
  /** ISO date (`YYYY-MM-DD`) stamped on emitted contact points. */
  readonly checkedAt: string;
  /**
   * Authoritative contacts already collected from other feeds. Whenever another authoritative
   * source already holds a DIFFERENT street address for a unit, the USGS map row is HELD
   * (never overwriting or competing with it).
   */
  readonly existingContacts?: readonly ContactPoint[];
};

export type UsgsTownHallsMatchResult = {
  readonly contacts: readonly ContactPoint[];
  readonly matchedUnits: number;
  readonly heldConflicts: number;
  readonly unmatchedRows: number;
  readonly refusedByReason: Readonly<Record<string, number>>;
  /** Map from matched `census:<pid6>` owner_key to `{ permanent_identifier, object_id, layer }`. */
  readonly provenanceByUnit: ReadonlyMap<
    string,
    {
      readonly permanent_identifier: string;
      readonly object_id: number | null;
      readonly layer: UsgsStructureLayer;
    }
  >;
};

/**
 * Matches USGS National Structures town halls (layer 39) and courthouses (layer 40) against
 * active Census units strictly on name, kind, state, and 5-digit ZIP.
 *
 * Critical conflict-hold guard: when another authoritative source already provides a different
 * street address for the matched unit, the USGS row is held (not emitted). Existing PO Box
 * mailing addresses do NOT conflict with a physical town hall or courthouse street address.
 */
export function matchUsgsTownHalls(
  rows: readonly UsgsStructureRow[],
  units: readonly UsgsCensusUnit[],
  options: UsgsTownHallsMatchOptions,
): UsgsTownHallsMatchResult {
  if (!IsoDateSchema.safeParse(options.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }

  const refusals = createRefusalTally();

  // Index existing authoritative street addresses by owner_key (`census:<pid6>`).
  const existingStreetsByOwner = new Map<string, string[]>();
  for (const contact of options.existingContacts ?? []) {
    if (
      contact.owner_kind !== 'unit' ||
      contact.kind !== 'postal_address' ||
      contact.source_id === USGS_TOWN_HALLS_SOURCE_ID
    ) {
      continue;
    }
    if (streetAddressSignature(contact.value) === null) continue;
    const list = existingStreetsByOwner.get(contact.owner_key) ?? [];
    list.push(contact.value);
    existingStreetsByOwner.set(contact.owner_key, list);
  }

  // Index active Census units by (state, kindGroup, zip, normalizedCoreName).
  const unitsByExactKey = new Map<string, UsgsCensusUnit[]>();
  for (const unit of units) {
    if (unit.active === false || unit.state === null || unit.zip === null) continue;
    const group = expectedKindGroupForUnit(unit.kind);
    if (group === null) continue;
    const core = normaliseLocalityCore(unit.unit_name);
    if (core === '') continue;
    const key = `${unit.state}|${group}|${unit.zip}|${core}`;
    const list = unitsByExactKey.get(key) ?? [];
    list.push(unit);
    unitsByExactKey.set(key, list);
  }

  const contacts: ContactPoint[] = [];
  const provenanceByUnit = new Map<
    string,
    {
      readonly permanent_identifier: string;
      readonly object_id: number | null;
      readonly layer: UsgsStructureLayer;
    }
  >();
  const matchedOwners = new Set<string>();
  let heldConflicts = 0;
  let unmatchedRows = 0;

  for (const row of rows) {
    if (row.building_kind === 'courthouse' && FEDERAL_OR_STATE_COURT.test(row.name)) {
      refusals.add('non_local_court');
      unmatchedRows += 1;
      continue;
    }
    if (isPoBoxAddress(row.address) || !isStreetAddress(row.address)) {
      refusals.add('not_street_address');
      unmatchedRows += 1;
      continue;
    }
    if (isWithheldContactRole(row.name)) {
      refusals.add('office_withheld');
      unmatchedRows += 1;
      continue;
    }

    const group = row.building_kind === 'courthouse' ? 'county' : 'municipal';
    const candidateCores = new Set<string>();
    const nameCore = normaliseLocalityCore(row.name);
    if (nameCore !== '') candidateCores.add(nameCore);
    if (row.building_kind === 'town_hall') {
      const cityCore = normaliseLocalityCore(row.city);
      if (cityCore !== '' && (nameCore === '' || nameCore === cityCore)) {
        candidateCores.add(cityCore);
      }
    }

    const matched: UsgsCensusUnit[] = [];
    for (const core of candidateCores) {
      const found = unitsByExactKey.get(`${row.state}|${group}|${row.zip}|${core}`);
      if (found !== undefined) {
        for (const unit of found) {
          if (!matched.some((existing) => existing.pid6 === unit.pid6)) {
            matched.push(unit);
          }
        }
      }
    }

    if (matched.length === 0) {
      refusals.add('unit_not_matched');
      unmatchedRows += 1;
      continue;
    }
    if (matched.length > 1) {
      refusals.add('unit_ambiguous');
      unmatchedRows += 1;
      continue;
    }

    const unit = matched[0];
    if (unit === undefined) continue;
    const ownerKey = `census:${unit.pid6}`;
    if (matchedOwners.has(ownerKey)) {
      refusals.add('duplicate_unit_structure');
      continue;
    }

    const formatted = `${row.address}, ${row.city}, ${row.state} ${row.zip}`;
    const existingStreets = existingStreetsByOwner.get(ownerKey);
    if (
      existingStreets !== undefined &&
      existingStreets.length > 0 &&
      !existingStreets.some((existing) => streetAddressesAgree(existing, formatted))
    ) {
      // Critical conflict-hold guard: another authoritative source already reports a different
      // street address for this unit; hold the USGS map row rather than overwriting.
      refusals.add('street_conflict_held');
      heldConflicts += 1;
      continue;
    }

    const buildingPrefix = buildingPrefixForQuote(row);
    const quote = `${buildingPrefix}, ${formatted}`;
    if (privateOrCampaignProblem(quote, unit.unit_name) !== null) {
      refusals.add('private_or_campaign');
      continue;
    }

    const contact = buildContactPoint({
      owner_kind: 'unit',
      owner_key: ownerKey,
      official_role: null,
      kind: 'postal_address',
      value: formatted,
      label: labelForUsgsRow(row),
      source_id: USGS_TOWN_HALLS_SOURCE_ID,
      source_url: usgsLayerEndpoint(row.layer),
      quote,
      checked_at: options.checkedAt,
      confirmation: 'single_source',
      agreeing_sources: [USGS_TOWN_HALLS_SOURCE_ID],
      recipient_title: null,
    });
    contacts.push(contact);
    matchedOwners.add(ownerKey);
    provenanceByUnit.set(ownerKey, {
      permanent_identifier: row.permanent_identifier,
      object_id: row.object_id,
      layer: row.layer,
    });
  }

  return {
    contacts,
    matchedUnits: matchedOwners.size,
    heldConflicts,
    unmatchedRows,
    refusedByReason: refusals.snapshot(),
    provenanceByUnit,
  };
}
