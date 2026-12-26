// Official state open-data contact directory readers for verified state portals:
// 1. New York DHSES Fire Departments (`data.ny.gov/resource/qfsu-zcpv.csv`) — fire special districts
// 2. Missouri Division of Fire Safety (`data.mo.gov/resource/gbr4-c765.csv`) — fire protection
//    districts (strictly drops rows where business phone equals emergency phone and omits persons)
// 3. New Jersey Municipal Offices (`data.nj.gov/resource/gkt3-i954.json`) — municipal office phone
//    and verified PO Box / municipal hall postal address
// 4. Vermont Municipal Clerks (`data.vermont.gov/resource/pb3d-fw8g.json`) — town/city clerk office
//    phone, plain office hours, and verified postal address
// 5. Maine Secretary of State Municipal Clerks (`www.maine.gov/.../FULLFILE_CVR_Clerk_Info.csv`) —
//    town/city clerk office phone, plain office hours, and verified postal address
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { PhoneObservation } from '../contacts/confirm.ts';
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
  formatUsPhone,
  isPlainOfficeHours,
  isWithheldContactRole,
  normaliseUsPhone,
  privateOrCampaignProblem,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import type { RunContext } from '../lib/runner.ts';

export const NY_FIRE_SOURCE_ID = 'ny-dhses-fire-districts';
export const MO_FIRE_SOURCE_ID = 'mo-dfs-fire-districts';
export const NJ_MUNI_SOURCE_ID = 'nj-municipal-contacts';
export const VT_MUNI_SOURCE_ID = 'vt-municipal-contacts';
export const ME_CLERK_SOURCE_ID = 'me-sos-clerk-contacts';

export const SOURCE_IDS = [
  'ny-dhses-fire-districts',
  'mo-dfs-fire-districts',
  'nj-municipal-contacts',
  'vt-municipal-contacts',
  'me-sos-clerk-contacts',
] as const;

export const NY_FIRE_DISTRICTS_URL = 'https://data.ny.gov/resource/qfsu-zcpv.csv?$limit=5000';
export const MO_FIRE_DISTRICTS_URL = 'https://data.mo.gov/resource/gbr4-c765.csv?$limit=5000';
export const NJ_MUNICIPAL_CONTACTS_URL =
  'https://data.nj.gov/resource/gkt3-i954.json?$select=dlgs_muni_code,muni_name,county,state,muni_phone,street_address,city,zip,website&$limit=1000';
export const VT_MUNICIPAL_CONTACTS_URL =
  'https://data.vermont.gov/resource/pb3d-fw8g.json?$limit=1000';
export const ME_CLERK_CONTACTS_URL =
  'https://www.maine.gov/sos/sites/maine.gov.sos/files/inline-files/FULLFILE_CVR_Clerk_Info.csv';

const MAX_BYTES = 15_000_000;

/** Normalized office-only record for one state directory entry (zero person-name columns). */
export const StateDirectoryContactRowSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/),
  unit_name: z.string().min(1).max(300),
  county: z.string().min(1).max(120).nullable(),
  phone: z
    .string()
    .regex(/^\d{10}$/)
    .nullable(),
  hours: z.string().min(1).max(200).nullable(),
  building_name: z.string().min(1).max(200).nullable(),
  po_box: z.string().min(1).max(120).nullable(),
  street: z.string().min(1).max(300).nullable(),
  city: z.string().min(1).max(150).nullable(),
  zip: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  website: SafeUrlSchema.nullable(),
});
export type StateDirectoryContactRow = z.infer<typeof StateDirectoryContactRowSchema>;

export class StateContactFeedFormatError extends Error {
  override readonly name = 'StateContactFeedFormatError';
}

export type StateCensusUnit = {
  readonly pid6: string;
  readonly unit_name: string;
  readonly kind: string;
  readonly state: string | null;
  readonly county_name?: string | null;
  readonly zip?: string | null;
  readonly website?: string | null;
  readonly function_name?: string | null;
  readonly active?: boolean;
};

export type StateContactMatchResult = {
  readonly contacts: readonly ContactPoint[];
  readonly phoneObservations: readonly PhoneObservation[];
  readonly websiteCandidates: readonly {
    readonly owner_key: string;
    readonly url: string;
    readonly source_id: string;
  }[];
  readonly matchedUnits: number;
  readonly unmatchedRows: number;
  readonly refusedByReason: Readonly<Record<string, number>>;
};

/** RFC 4180 CSV parser returning header-keyed lowercase records (handles quoted commas/newlines). */
export function parseCsvRecords(csvText: string): readonly Readonly<Record<string, string>>[] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const table: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(cell);
      table.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      table.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    table.push(row);
  }

  if (table.length < 2) return [];
  const header = (table[0] ?? []).map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const out: Record<string, string>[] = [];
  for (let r = 1; r < table.length; r += 1) {
    const cells = table[r] ?? [];
    if (cells.every((c) => c.trim() === '')) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < header.length; c += 1) {
      const key = header[c];
      if (key !== undefined && key !== '') {
        obj[key] = cells[c] ?? '';
      }
    }
    out.push(obj);
  }
  return out;
}

function readCsvField(
  record: Readonly<Record<string, string>>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const val = cleanDirectoryField(record[key]);
    if (val !== null) return val;
  }
  return null;
}

function readJsonField(
  record: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const val = cleanDirectoryField(record[key]);
    if (val !== null) return val;
  }
  return null;
}

function normaliseFireDistrictName(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,]/g, '')
    .replace(/\b(?:volunteer|vol)\b/g, ' ')
    .replace(/\bf\.?p\.?d\.?\b/g, 'fire protection district')
    .replace(/\bf\.?d\.?\b/g, 'fire district')
    .replace(/\bno\.?\s*(\d+)\b/g, '$1')
    .replace(/\bnumber\s+(\d+)\b/g, '$1')
    .replace(
      /\b(?:fire\s+protection\s+district|fire\s+district|fire\s+department|fire\s+dept|fire\s+company|fire\s+co|rescue\s+squad)\b/g,
      ' ',
    )
    .replace(/\b(?:the|of)\b/g, ' ')
    .replace(/\bst\b/g, 'saint')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normaliseMunicipalName(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,]/g, '')
    .replace(/\b(?:city|town|village|borough|township|twp|plantation|municipality)\s+of\s+/g, '')
    .replace(/\b(?:city|town|village|borough|township|twp|plantation|municipality|of|the)\b/g, ' ')
    .replace(/\bst\b/g, 'saint')
    .replace(/\bmt\b/g, 'mount')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isCensusFireDistrict(unit: StateCensusUnit): boolean {
  if (unit.active === false) return false;
  if (unit.kind !== 'special_district') return false;
  if (unit.function_name !== undefined && unit.function_name !== null) {
    if (/\bfire\b/i.test(unit.function_name)) return true;
  }
  return /\bfire\b/i.test(unit.unit_name);
}

// ---------------------------------------------------------------------------
// 1. New York DHSES Fire Districts (`data.ny.gov/resource/qfsu-zcpv.csv`)
// ---------------------------------------------------------------------------

/** Parses the NY DHSES fire departments CSV into normalized office-only rows. */
export function parseNyFireDistrictsCsv(csvText: string): readonly StateDirectoryContactRow[] {
  const records = parseCsvRecords(csvText);
  const rows: StateDirectoryContactRow[] = [];
  for (const rec of records) {
    const name = readCsvField(rec, ['fire_department_name', 'department_name', 'fd_name', 'name']);
    if (name === null) continue;
    const rawPhone = readCsvField(rec, ['phone_number', 'phone', 'telephone', 'business_phone']);
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);
    const county = readCsvField(rec, ['county', 'county_name']);
    const city = readCsvField(rec, ['city', 'mailing_city']);
    const zip = normaliseZip5(readCsvField(rec, ['zip_code', 'zip', 'zipcode']));
    rows.push({
      state: 'NY',
      unit_name: name,
      county,
      phone,
      hours: null,
      building_name: null,
      po_box: null,
      street: null,
      city,
      zip,
      website: null,
    });
  }
  return rows;
}

export async function fetchNyFireDistricts(
  ctx: RunContext,
  opts: { readonly minRows?: number; readonly maxDropFraction?: number } = {},
): Promise<ContactFeedLoadResult<StateDirectoryContactRow>> {
  return fetchCachedContactFeed(ctx, {
    sourceId: NY_FIRE_SOURCE_ID,
    url: NY_FIRE_DISTRICTS_URL,
    fetchClass: 'api',
    rowSchema: StateDirectoryContactRowSchema,
    parse: parseNyFireDistrictsCsv,
    maxBytes: MAX_BYTES,
    minRows: opts.minRows ?? 1000,
    maxDropFraction: opts.maxDropFraction ?? 0.05,
  });
}

/** Matches NY DHSES fire department rows strictly to active NY Census fire special districts. */
export function matchNyFireDistrictContacts(
  rows: readonly StateDirectoryContactRow[],
  censusUnits: readonly StateCensusUnit[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): StateContactMatchResult {
  return matchFireDistrictFeed(rows, censusUnits, {
    state: 'NY',
    sourceId: NY_FIRE_SOURCE_ID,
    sourceUrl: options.sourceUrl ?? NY_FIRE_DISTRICTS_URL,
    checkedAt: options.checkedAt,
    label: 'fire house',
    quoteTitle: 'Fire House',
  });
}

// ---------------------------------------------------------------------------
// 2. Missouri Division of Fire Safety (`data.mo.gov/resource/gbr4-c765.csv`)
// ---------------------------------------------------------------------------

/**
 * Parses the Missouri DFS fire registration CSV. Strictly drops any row whose `businessphone`
 * equals its `emergencyphone` (never publish emergency dispatch lines as office phones) and
 * ignores personal contact name columns completely.
 */
export function parseMoFireDistrictsCsv(csvText: string): {
  readonly rows: readonly StateDirectoryContactRow[];
  readonly droppedEmergencyMatches: number;
} {
  const records = parseCsvRecords(csvText);
  const rows: StateDirectoryContactRow[] = [];
  let droppedEmergencyMatches = 0;

  for (const rec of records) {
    const name = readCsvField(rec, [
      'fdname',
      'department_name',
      'fire_department_name',
      'organization',
      'name',
    ]);
    if (name === null) continue;

    const rawBusiness = readCsvField(rec, ['businessphone', 'business_phone', 'phone']);
    const rawEmergency = readCsvField(rec, ['emergencyphone', 'emergency_phone']);
    const businessPhone = rawBusiness === null ? null : normaliseUsPhone(rawBusiness);
    const emergencyPhone = rawEmergency === null ? null : normaliseUsPhone(rawEmergency);

    let phone = businessPhone;
    if (phone !== null && emergencyPhone !== null && phone === emergencyPhone) {
      phone = null;
      droppedEmergencyMatches += 1;
    }

    const county = readCsvField(rec, ['county', 'county_name']);
    const city = readCsvField(rec, ['city', 'mailcity']);
    const zip = normaliseZip5(readCsvField(rec, ['zip', 'zipcode', 'mailzip']));

    rows.push({
      state: 'MO',
      unit_name: name,
      county,
      phone,
      hours: null,
      building_name: null,
      po_box: null,
      street: null,
      city,
      zip,
      website: null,
    });
  }

  return { rows, droppedEmergencyMatches };
}

export async function fetchMoFireDistricts(
  ctx: RunContext,
  opts: { readonly minRows?: number; readonly maxDropFraction?: number } = {},
): Promise<ContactFeedLoadResult<StateDirectoryContactRow>> {
  return fetchCachedContactFeed(ctx, {
    sourceId: MO_FIRE_SOURCE_ID,
    url: MO_FIRE_DISTRICTS_URL,
    fetchClass: 'api',
    rowSchema: StateDirectoryContactRowSchema,
    parse: (text) => parseMoFireDistrictsCsv(text).rows,
    maxBytes: MAX_BYTES,
    minRows: opts.minRows ?? 300,
    maxDropFraction: opts.maxDropFraction ?? 0.05,
  });
}

/** Matches Missouri DFS rows strictly to active MO Census fire protection special districts. */
export function matchMoFireDistrictContacts(
  rows: readonly StateDirectoryContactRow[],
  censusUnits: readonly StateCensusUnit[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): StateContactMatchResult {
  return matchFireDistrictFeed(rows, censusUnits, {
    state: 'MO',
    sourceId: MO_FIRE_SOURCE_ID,
    sourceUrl: options.sourceUrl ?? MO_FIRE_DISTRICTS_URL,
    checkedAt: options.checkedAt,
    label: 'fire protection district',
    quoteTitle: 'Fire Protection District',
  });
}

function matchFireDistrictFeed(
  rows: readonly StateDirectoryContactRow[],
  censusUnits: readonly StateCensusUnit[],
  cfg: {
    readonly state: string;
    readonly sourceId: string;
    readonly sourceUrl: string;
    readonly checkedAt: string;
    readonly label: string;
    readonly quoteTitle: string;
  },
): StateContactMatchResult {
  if (!IsoDateSchema.safeParse(cfg.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  if (!SafeUrlSchema.safeParse(cfg.sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  const tally = createRefusalTally();
  const byName = new Map<string, StateCensusUnit[]>();
  for (const unit of censusUnits) {
    if (unit.state !== cfg.state || !isCensusFireDistrict(unit)) continue;
    const key = normaliseFireDistrictName(unit.unit_name);
    if (key === '') continue;
    const list = byName.get(key) ?? [];
    list.push(unit);
    byName.set(key, list);
  }

  const contacts: ContactPoint[] = [];
  const phoneObservations: PhoneObservation[] = [];
  const matchedPids = new Set<string>();
  let unmatchedRows = 0;

  for (const row of rows) {
    if (row.phone === null) {
      tally.add('missing_or_emergency_phone');
      continue;
    }
    const key = normaliseFireDistrictName(row.unit_name);
    const candidates = byName.get(key);
    if (candidates === undefined || candidates.length === 0) {
      unmatchedRows += 1;
      tally.add('non_district_or_unmatched');
      continue;
    }

    let unit: StateCensusUnit | undefined;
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
    } else if (row.county !== null) {
      const wantCounty = normaliseCountyKey(row.county);
      const countyMatches = candidates.filter(
        (c) => c.county_name !== undefined && normaliseCountyKey(c.county_name) === wantCounty,
      );
      if (countyMatches.length === 1) unit = countyMatches[0];
    }

    if (unit === undefined || matchedPids.has(unit.pid6)) {
      unmatchedRows += 1;
      tally.add('non_district_or_unmatched');
      continue;
    }
    matchedPids.add(unit.pid6);

    if (isWithheldContactRole(row.unit_name) || isWithheldContactRole(unit.unit_name)) {
      tally.add('office_withheld');
      continue;
    }
    const privacy =
      privateOrCampaignProblem(row.unit_name) ?? privateOrCampaignProblem(unit.unit_name);
    if (privacy !== null) {
      tally.add(privacy);
      continue;
    }

    const ownerKey = `census:${unit.pid6}`;
    const formatted = formatUsPhone(row.phone);
    const quote = `${unit.unit_name}, ${cfg.quoteTitle} ${formatted}`;

    contacts.push(
      buildContactPoint({
        owner_kind: 'unit',
        owner_key: ownerKey,
        official_role: null,
        kind: 'phone',
        value: formatted,
        label: cfg.label,
        source_id: cfg.sourceId,
        source_url: cfg.sourceUrl,
        quote,
        checked_at: cfg.checkedAt,
        confirmation: 'single_source',
        agreeing_sources: [cfg.sourceId],
        recipient_title: null,
      }),
    );
    phoneObservations.push({
      owner_kind: 'unit',
      owner_key: ownerKey,
      raw_phone: row.phone,
      source_id: cfg.sourceId,
      source_url: cfg.sourceUrl,
      quote,
      checked_at: cfg.checkedAt,
      label: cfg.label,
      source_tier: 'state_register',
      unit_name: unit.unit_name,
      homepage_url: unit.website ?? null,
    });
  }

  return {
    contacts,
    phoneObservations,
    websiteCandidates: [],
    matchedUnits: matchedPids.size,
    unmatchedRows,
    refusedByReason: tally.snapshot(),
  };
}

// ---------------------------------------------------------------------------
// 3. New Jersey Municipal Offices (`data.nj.gov/resource/gkt3-i954.json`)
// ---------------------------------------------------------------------------

/** Parses NJ municipal office rows from `gkt3-i954.json` (never reads mayor personal fields). */
export function parseNjMunicipalContactsJson(
  jsonText: string,
): readonly StateDirectoryContactRow[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new StateContactFeedFormatError('NJ municipal contacts response is not valid JSON');
  }
  if (!Array.isArray(raw)) {
    throw new StateContactFeedFormatError('NJ municipal contacts response is not a JSON array');
  }

  const rows: StateDirectoryContactRow[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Readonly<Record<string, unknown>>;
    const name = readJsonField(rec, ['muni_name', 'municipality', 'name']);
    if (name === null) continue;
    const rawPhone = readJsonField(rec, ['muni_phone', 'phone', 'telephone']);
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);
    const street = readJsonField(rec, ['street_address', 'address', 'muni_address']);
    const poBox = readJsonField(rec, ['po_box', 'pobox']);
    const building = readJsonField(rec, ['building', 'building_name', 'hall_name']);
    const city = readJsonField(rec, ['city', 'muni_city']) ?? name;
    const zip = normaliseZip5(readJsonField(rec, ['zip', 'zipcode', 'zip_code']));
    const website = sanitiseWebsiteCandidate(readJsonField(rec, ['website', 'url']));

    rows.push({
      state: 'NJ',
      unit_name: name,
      county: readJsonField(rec, ['county', 'county_name']),
      phone,
      hours: null,
      building_name: building,
      po_box: poBox,
      street,
      city,
      zip,
      website,
    });
  }
  return rows;
}

export async function fetchNjMunicipalContacts(
  ctx: RunContext,
  opts: { readonly minRows?: number; readonly maxDropFraction?: number } = {},
): Promise<ContactFeedLoadResult<StateDirectoryContactRow>> {
  return fetchCachedContactFeed(ctx, {
    sourceId: NJ_MUNI_SOURCE_ID,
    url: NJ_MUNICIPAL_CONTACTS_URL,
    fetchClass: 'api',
    rowSchema: StateDirectoryContactRowSchema,
    parse: parseNjMunicipalContactsJson,
    maxBytes: MAX_BYTES,
    minRows: opts.minRows ?? 500,
    maxDropFraction: opts.maxDropFraction ?? 0.05,
  });
}

export function matchNjMunicipalContacts(
  rows: readonly StateDirectoryContactRow[],
  censusUnits: readonly StateCensusUnit[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): StateContactMatchResult {
  return matchMunicipalContactFeed(rows, censusUnits, {
    state: 'NJ',
    sourceId: NJ_MUNI_SOURCE_ID,
    sourceUrl: options.sourceUrl ?? NJ_MUNICIPAL_CONTACTS_URL,
    checkedAt: options.checkedAt,
    phoneLabel: 'municipal office',
    phoneQuoteTitle: 'Municipal Office',
  });
}

// ---------------------------------------------------------------------------
// 4. Vermont Municipal Clerks (`data.vermont.gov/resource/pb3d-fw8g.json`)
// ---------------------------------------------------------------------------

/** Parses Vermont municipalities JSON (`pb3d-fw8g`), retaining office phone, hours, and address. */
export function parseVtMunicipalContactsJson(
  jsonText: string,
): readonly StateDirectoryContactRow[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new StateContactFeedFormatError('VT municipal contacts response is not valid JSON');
  }
  if (!Array.isArray(raw)) {
    throw new StateContactFeedFormatError('VT municipal contacts response is not a JSON array');
  }

  const rows: StateDirectoryContactRow[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Readonly<Record<string, unknown>>;
    const name = readJsonField(rec, ['town_name', 'municipality', 'name']);
    if (name === null) continue;
    const rawPhone = readJsonField(rec, ['phone', 'office_phone', 'clerk_phone', 'telephone']);
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);
    const hours = readJsonField(rec, ['hours', 'office_hours', 'clerk_hours']);
    const poBox = readJsonField(rec, ['po_box', 'mailing_po_box', 'mailing_address']);
    const street = readJsonField(rec, ['physical_address', 'street_address', 'address']);
    const building = readJsonField(rec, ['building', 'building_name', 'town_hall']);
    const city = readJsonField(rec, ['city', 'mailing_city']) ?? name;
    const zip = normaliseZip5(readJsonField(rec, ['zip', 'zip_code', 'zipcode']));
    const website = sanitiseWebsiteCandidate(readJsonField(rec, ['url', 'website']));

    rows.push({
      state: 'VT',
      unit_name: name,
      county: readJsonField(rec, ['county', 'county_name']),
      phone,
      hours,
      building_name: building,
      po_box: poBox,
      street,
      city,
      zip,
      website,
    });
  }
  return rows;
}

export async function fetchVtMunicipalContacts(
  ctx: RunContext,
  opts: { readonly minRows?: number; readonly maxDropFraction?: number } = {},
): Promise<ContactFeedLoadResult<StateDirectoryContactRow>> {
  return fetchCachedContactFeed(ctx, {
    sourceId: VT_MUNI_SOURCE_ID,
    url: VT_MUNICIPAL_CONTACTS_URL,
    fetchClass: 'api',
    rowSchema: StateDirectoryContactRowSchema,
    parse: parseVtMunicipalContactsJson,
    maxBytes: MAX_BYTES,
    minRows: opts.minRows ?? 220,
    maxDropFraction: opts.maxDropFraction ?? 0.05,
  });
}

export function matchVtMunicipalContacts(
  rows: readonly StateDirectoryContactRow[],
  censusUnits: readonly StateCensusUnit[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): StateContactMatchResult {
  return matchMunicipalContactFeed(rows, censusUnits, {
    state: 'VT',
    sourceId: VT_MUNI_SOURCE_ID,
    sourceUrl: options.sourceUrl ?? VT_MUNICIPAL_CONTACTS_URL,
    checkedAt: options.checkedAt,
    phoneLabel: 'town clerk',
    phoneQuoteTitle: "Town Clerk's Office",
  });
}

// ---------------------------------------------------------------------------
// 5. Maine Secretary of State Municipal Clerks (`FULLFILE_CVR_Clerk_Info.csv`)
// ---------------------------------------------------------------------------

/**
 * Parses Maine Secretary of State municipal clerk CSV, dropping clerk personal names and personal
 * emails immediately and retaining only municipal office phone, hours, and address fields.
 */
export function parseMeClerkContactsCsv(csvText: string): readonly StateDirectoryContactRow[] {
  const records = parseCsvRecords(csvText);
  const rows: StateDirectoryContactRow[] = [];
  for (const rec of records) {
    const name = readCsvField(rec, ['municipality', 'muni_name', 'town', 'city_town', 'name']);
    if (name === null) continue;
    const rawPhone = readCsvField(rec, ['phone', 'office_phone', 'clerk_phone', 'telephone']);
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);
    const hours = readCsvField(rec, ['hours', 'office_hours', 'clerk_hours']);
    const poBox = readCsvField(rec, ['mailing_address', 'mailing_address_1', 'po_box']);
    const street = readCsvField(rec, ['physical_address', 'physical_address_1', 'street_address']);
    const building = readCsvField(rec, ['building', 'building_name', 'office_building']);
    const city = readCsvField(rec, ['mailing_city', 'physical_city', 'city']) ?? name;
    const zip = normaliseZip5(
      readCsvField(rec, ['mailing_zip', 'physical_zip', 'zip', 'zip_code']),
    );

    rows.push({
      state: 'ME',
      unit_name: name,
      county: readCsvField(rec, ['county', 'county_name']),
      phone,
      hours,
      building_name: building,
      po_box: poBox,
      street,
      city,
      zip,
      website: null,
    });
  }
  return rows;
}

export async function fetchMeClerkContacts(
  ctx: RunContext,
  opts: { readonly minRows?: number; readonly maxDropFraction?: number } = {},
): Promise<ContactFeedLoadResult<StateDirectoryContactRow>> {
  return fetchCachedContactFeed(ctx, {
    sourceId: ME_CLERK_SOURCE_ID,
    url: ME_CLERK_CONTACTS_URL,
    fetchClass: 'dataset',
    rowSchema: StateDirectoryContactRowSchema,
    parse: parseMeClerkContactsCsv,
    maxBytes: MAX_BYTES,
    minRows: opts.minRows ?? 420,
    maxDropFraction: opts.maxDropFraction ?? 0.05,
  });
}

export function matchMeClerkContacts(
  rows: readonly StateDirectoryContactRow[],
  censusUnits: readonly StateCensusUnit[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): StateContactMatchResult {
  return matchMunicipalContactFeed(rows, censusUnits, {
    state: 'ME',
    sourceId: ME_CLERK_SOURCE_ID,
    sourceUrl: options.sourceUrl ?? ME_CLERK_CONTACTS_URL,
    checkedAt: options.checkedAt,
    phoneLabel: 'town clerk',
    phoneQuoteTitle: "Town Clerk's Office",
  });
}

// ---------------------------------------------------------------------------
// Shared Municipal Matcher (NJ / VT / ME)
// ---------------------------------------------------------------------------

function matchMunicipalContactFeed(
  rows: readonly StateDirectoryContactRow[],
  censusUnits: readonly StateCensusUnit[],
  cfg: {
    readonly state: string;
    readonly sourceId: string;
    readonly sourceUrl: string;
    readonly checkedAt: string;
    readonly phoneLabel: string;
    readonly phoneQuoteTitle: string;
  },
): StateContactMatchResult {
  if (!IsoDateSchema.safeParse(cfg.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  if (!SafeUrlSchema.safeParse(cfg.sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  const tally = createRefusalTally();
  const byName = new Map<string, StateCensusUnit[]>();
  for (const unit of censusUnits) {
    if (unit.active === false || unit.state !== cfg.state) continue;
    if (unit.kind !== 'city' && unit.kind !== 'township') continue;
    const key = normaliseMunicipalName(unit.unit_name);
    if (key === '') continue;
    const list = byName.get(key) ?? [];
    list.push(unit);
    byName.set(key, list);
  }

  type MatchedMuni = {
    readonly row: StateDirectoryContactRow;
    readonly unit: StateCensusUnit;
    readonly ownerKey: string;
  };
  const matched: MatchedMuni[] = [];
  const matchedPids = new Set<string>();
  const streetOwners = new Map<string, Set<string>>();
  let unmatchedRows = 0;

  for (const row of rows) {
    const key = normaliseMunicipalName(row.unit_name);
    const candidates = byName.get(key);
    if (candidates === undefined || candidates.length === 0) {
      unmatchedRows += 1;
      tally.add('unmatched_unit');
      continue;
    }

    let unit: StateCensusUnit | undefined;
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
    } else if (row.county !== null) {
      const wantCounty = normaliseCountyKey(row.county);
      const countyMatches = candidates.filter(
        (c) => c.county_name !== undefined && normaliseCountyKey(c.county_name) === wantCounty,
      );
      if (countyMatches.length === 1) unit = countyMatches[0];
    }

    if (unit === undefined || matchedPids.has(unit.pid6)) {
      unmatchedRows += 1;
      tally.add('unmatched_unit');
      continue;
    }
    matchedPids.add(unit.pid6);
    const ownerKey = `census:${unit.pid6}`;
    matched.push({ row, unit, ownerKey });

    const preview = buildVerifiedPostalAddress({
      unitName: unit.unit_name,
      buildingName: row.building_name,
      poBox: row.po_box,
      street: row.street,
      city: row.city,
      state: cfg.state,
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
  const phoneObservations: PhoneObservation[] = [];
  const websiteCandidates: {
    readonly owner_key: string;
    readonly url: string;
    readonly source_id: string;
  }[] = [];

  for (const { row, unit, ownerKey } of matched) {
    if (isWithheldContactRole(row.unit_name) || isWithheldContactRole(unit.unit_name)) {
      tally.add('office_withheld');
      continue;
    }
    const privacy =
      privateOrCampaignProblem(row.unit_name) ?? privateOrCampaignProblem(unit.unit_name);
    if (privacy !== null) {
      tally.add(privacy);
      continue;
    }

    // 1. Municipal / clerk office phone.
    if (row.phone !== null) {
      const formatted = formatUsPhone(row.phone);
      const quote = `${unit.unit_name}, ${cfg.phoneQuoteTitle} ${formatted}`;
      contacts.push(
        buildContactPoint({
          owner_kind: 'unit',
          owner_key: ownerKey,
          official_role: null,
          kind: 'phone',
          value: formatted,
          label: cfg.phoneLabel,
          source_id: cfg.sourceId,
          source_url: cfg.sourceUrl,
          quote,
          checked_at: cfg.checkedAt,
          confirmation: 'single_source',
          agreeing_sources: [cfg.sourceId],
          recipient_title: null,
        }),
      );
      phoneObservations.push({
        owner_kind: 'unit',
        owner_key: ownerKey,
        raw_phone: row.phone,
        source_id: cfg.sourceId,
        source_url: cfg.sourceUrl,
        quote,
        checked_at: cfg.checkedAt,
        label: cfg.phoneLabel,
        source_tier: 'state_register',
        unit_name: unit.unit_name,
        homepage_url: unit.website ?? null,
      });
    }

    // 2. Plain office hours (only when strictly days/times/holidays/by-appointment).
    if (row.hours !== null) {
      if (
        isPlainOfficeHours(row.hours) &&
        privateOrCampaignProblem(row.hours, unit.unit_name) === null
      ) {
        contacts.push(
          buildContactPoint({
            owner_kind: 'unit',
            owner_key: ownerKey,
            official_role: null,
            kind: 'hours',
            value: row.hours,
            label: 'office hours',
            source_id: cfg.sourceId,
            source_url: cfg.sourceUrl,
            quote: `${unit.unit_name}, Office Hours: ${row.hours}`,
            checked_at: cfg.checkedAt,
            confirmation: 'single_source',
            agreeing_sources: [cfg.sourceId],
            recipient_title: null,
          }),
        );
      } else {
        tally.add('hours_not_plain');
      }
    }

    // 3. Verified PO Box or public-building street address.
    if (row.po_box !== null || row.street !== null) {
      const verified = buildVerifiedPostalAddress({
        unitName: unit.unit_name,
        buildingName: row.building_name,
        poBox: row.po_box,
        street: row.street,
        city: row.city,
        state: cfg.state,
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
            source_id: cfg.sourceId,
            source_url: cfg.sourceUrl,
            quote: verified.quote,
            checked_at: cfg.checkedAt,
            confirmation: 'single_source',
            agreeing_sources: [cfg.sourceId],
            recipient_title: null,
          }),
        );
      }
    }

    if (row.website !== null && (unit.website === undefined || unit.website === null)) {
      websiteCandidates.push({
        owner_key: ownerKey,
        url: row.website,
        source_id: cfg.sourceId,
      });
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
