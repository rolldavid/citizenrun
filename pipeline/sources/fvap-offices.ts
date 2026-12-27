// Federal Voting Assistance Program (FVAP) Official Election Offices directory reader.
// Paginates https://www.fvap.gov/api/public/search-offices in 300-row increments, drops all
// individual officer names immediately, and extracts official elections-office phones, role-only
// mailboxes on official domains, verified postal addresses, and single-unit mail-domain website
// candidates for active Census counties, cities, towns, and townships.
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { PhoneObservation } from '../contacts/confirm.ts';
import {
  buildVerifiedPostalAddress,
  checkRowCountAlarm,
  cleanDirectoryField,
  contactFeedSnapshotKey,
  createContactFeedSnapshotSchema,
  createRefusalTally,
  isSharedManagementHost,
  normaliseCountyKey,
  normaliseZip5,
  sha256Digest,
} from '../contacts/feed-cache.ts';
import type { ContactFeedLoadResult } from '../contacts/feed-cache.ts';
import {
  buildContactPoint,
  emailDomainOf,
  formatUsPhone,
  isFreeMailDomain,
  isOfficialRoleMailbox,
  isSharedSiteHost,
  isWithheldContactRole,
  normaliseUsPhone,
  privateOrCampaignProblem,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import type { RunContext } from '../lib/runner.ts';
import { deskRefusal } from './fvap-desks.ts';

export const FVAP_SOURCE_ID = 'fvap-election-offices';
export const SOURCE_IDS = ['fvap-election-offices'] as const;

export const FVAP_OFFICES_ENDPOINT = 'https://www.fvap.gov/api/public/search-offices';
export const FVAP_PAGE_SIZE = 300;
export const FVAP_MIN_ROWS = 7000;
export const FVAP_MAX_DROP_FRACTION = 0.05;
const MAX_PAGES = 40;
const MAX_PAGE_BYTES = 10_000_000;

/** Jurisdictions excluded from unit-level FVAP publishing (non-matching or territory scope). */
const EXCLUDED_STATES: ReadonlySet<string> = new Set(['DE', 'GU', 'AS']);

/** Minimum effective date required for single-source phone publishing; older rows are proof-only. */
export const FVAP_MIN_SINGLE_SOURCE_DATE = '2021-01-01';

/** Normalized office-only record for one FVAP election office (zero officer-name columns). */
export const FvapOfficeRowSchema = z.strictObject({
  office_name: z.string().min(1).max(300),
  state: z.string().regex(/^[A-Z]{2}$/),
  place_name: z.string().min(1).max(300),
  county_name: z.string().min(1).max(200).nullable(),
  jurisdiction_type: z.enum(['county', 'city', 'township', 'other']),
  phone: z
    .string()
    .regex(/^\d{10}$/)
    .nullable(),
  email: z.string().min(3).max(254).nullable(),
  street: z.string().min(1).max(300).nullable(),
  city: z.string().min(1).max(150).nullable(),
  zip: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  effective_date: IsoDateSchema.nullable(),
  /** The directory's ten-digit code; absent only in a snapshot written before the code was read. */
  fips_code: z
    .string()
    .regex(/^\d{10}$/)
    .nullable()
    .optional(),
});
export type FvapOfficeRow = z.infer<typeof FvapOfficeRowSchema>;

export class FvapFormatError extends Error {
  override readonly name = 'FvapFormatError';
}

const RawFvapPageSchema = z.object({
  recordsTotal: z.number().int().nonnegative().optional(),
  recordsFiltered: z.number().int().nonnegative().optional(),
  data: z.array(z.record(z.string(), z.unknown())),
});

/** Builds one paginated FVAP search-offices API URL. */
export function fvapSearchPageUrl(
  start: number,
  length: number = FVAP_PAGE_SIZE,
  draw: number = 1,
): string {
  const params = new URLSearchParams({
    start: String(start),
    length: String(length),
    draw: String(draw),
  });
  return `${FVAP_OFFICES_ENDPOINT}?${params.toString()}`;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Readonly<Record<string, unknown>>;
}

function classifyJurisdictionType(
  rawType: string | null,
  rawPlace: string,
): FvapOfficeRow['jurisdiction_type'] {
  const typeLower = (rawType ?? '').toLowerCase();
  if (/\b(?:county|parish|borough)\b/.test(typeLower) && !/\bcity\b/.test(typeLower)) {
    return 'county';
  }
  if (/\b(?:township|town|plantation|twp)\b/.test(typeLower)) {
    return 'township';
  }
  if (/\b(?:city|village|municipality|borough)\b/.test(typeLower)) {
    return 'city';
  }
  if (/^(?:town|township)\s+of\b|\btownship\b/i.test(rawPlace)) return 'township';
  if (/^(?:city|village|borough)\s+of\b/i.test(rawPlace)) return 'city';
  if (/\b(?:county|parish)\b/i.test(rawPlace)) return 'county';
  return 'other';
}

/**
 * Extracts normalized place name, optional county name, and inferred kind from FVAP jurisdiction
 * strings, handling Wisconsin (`TOWN OF X - Y COUNTY`) and Michigan (`X, Township of (Y County)`).
 */
export function parseFvapJurisdictionName(
  rawName: string,
  rawType: string | null,
): {
  readonly placeName: string;
  readonly countyName: string | null;
  readonly kind: FvapOfficeRow['jurisdiction_type'];
} {
  const clean = rawName.replace(/\s+/g, ' ').trim();

  // Wisconsin format: "TOWN OF SPRINGDALE - DANE COUNTY", "CITY OF MADISON - DANE COUNTY"
  const wiMatch =
    /^(TOWN|VILLAGE|CITY|TOWNSHIP)\s+OF\s+(.+?)\s*-\s*(.+?)\s+(?:COUNTY|CO\.?)$/i.exec(clean);
  if (wiMatch !== null) {
    const prefix = (wiMatch[1] ?? '').toLowerCase();
    const placeCore = (wiMatch[2] ?? '').trim();
    const county = (wiMatch[3] ?? '').trim();
    const kind: FvapOfficeRow['jurisdiction_type'] =
      prefix === 'town' || prefix === 'township' ? 'township' : 'city';
    return {
      placeName: `${prefix} of ${placeCore}`,
      countyName: county,
      kind,
    };
  }

  // Michigan format: "Ada, Township of (Kent County)", "Ann Arbor, City of (Washtenaw County)"
  const miMatch =
    /^(.+?),\s*(Township|Charter\s+Township|City|Village)\s+of\s*\((.+?)\s+County\)$/i.exec(clean);
  if (miMatch !== null) {
    const placeCore = (miMatch[1] ?? '').trim();
    const kindWord = (miMatch[2] ?? '').toLowerCase();
    const county = (miMatch[3] ?? '').trim();
    const kind: FvapOfficeRow['jurisdiction_type'] = kindWord.includes('township')
      ? 'township'
      : 'city';
    return {
      placeName: `${placeCore} ${kindWord}`,
      countyName: county,
      kind,
    };
  }

  // Generic parenthetical county suffix: "Fixture Town (Wake County)"
  const parenMatch = /^(.+?)\s*\((.+?)\s+(?:County|Parish)\)$/i.exec(clean);
  if (parenMatch !== null) {
    const placePart = (parenMatch[1] ?? '').trim();
    const county = (parenMatch[2] ?? '').trim();
    return {
      placeName: placePart,
      countyName: county,
      kind: classifyJurisdictionType(rawType, placePart),
    };
  }

  return {
    placeName: clean,
    countyName: null,
    kind: classifyJurisdictionType(rawType, clean),
  };
}

function parseIsoDayPrefix(raw: string | null): string | null {
  if (raw === null) return null;
  const prefix = raw.trim().slice(0, 10);
  if (!IsoDateSchema.safeParse(prefix).success) return null;
  const dt = new Date(`${prefix}T00:00:00.000Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().startsWith(prefix) ? prefix : null;
}

/**
 * Parses one FVAP `search-offices` JSON response page into office-only `FvapOfficeRow` entries.
 * Individual officer name fields are never read or retained.
 */
export function parseFvapOfficesPage(jsonText: string): {
  readonly rows: readonly FvapOfficeRow[];
  readonly totalRecords: number | null;
  readonly rawRowCount: number;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new FvapFormatError('FVAP search-offices response is not valid JSON');
  }
  const parsed = RawFvapPageSchema.safeParse(raw);
  if (!parsed.success) {
    throw new FvapFormatError('FVAP search-offices response missing data array');
  }

  const rows: FvapOfficeRow[] = [];
  for (const item of parsed.data.data) {
    const jurisdiction = asRecord(item['jurisdiction']);
    if (jurisdiction === null) continue;
    const stateObj = asRecord(jurisdiction['state']);
    const stateRaw = cleanDirectoryField(stateObj?.['abbreviation'] ?? item['state']);
    if (stateRaw === null) continue;
    const state = stateRaw.toUpperCase();
    if (!/^[A-Z]{2}$/.test(state) || EXCLUDED_STATES.has(state)) continue;

    const rawPlace = cleanDirectoryField(jurisdiction['name']);
    if (rawPlace === null) continue;
    const typeObj = asRecord(jurisdiction['type']);
    const rawType = cleanDirectoryField(typeObj?.['name']);
    const { placeName, countyName, kind } = parseFvapJurisdictionName(rawPlace, rawType);

    const officeName = cleanDirectoryField(item['name']) ?? 'Elections Office';
    const rawPhone = cleanDirectoryField(item['phoneNumber']);
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);

    const rawEmail = cleanDirectoryField(item['email']);
    const email = rawEmail !== null && rawEmail.includes('@') ? rawEmail.toLowerCase() : null;

    const address = asRecord(item['address']);
    const street = cleanDirectoryField(address?.['primaryStreetLine']);
    const city = cleanDirectoryField(address?.['city']);
    const zip = normaliseZip5(cleanDirectoryField(address?.['zipcode']));
    const effectiveDate = parseIsoDayPrefix(cleanDirectoryField(item['effectiveDate']));
    const fipsCode = cleanDirectoryField(jurisdiction['fipsCode']);

    rows.push({
      office_name: officeName,
      state,
      place_name: placeName,
      county_name: countyName,
      jurisdiction_type: kind,
      phone,
      email,
      street,
      city,
      zip,
      effective_date: effectiveDate,
      fips_code: fipsCode !== null && /^\d{10}$/.test(fipsCode) ? fipsCode : null,
    });
  }

  return {
    rows,
    totalRecords: parsed.data.recordsTotal ?? parsed.data.recordsFiltered ?? null,
    rawRowCount: parsed.data.data.length,
  };
}

/**
 * Fetches all pages of the FVAP Official Election Offices API with SHA-256 change detection,
 * conditional caching on the first page, row-count drop alarms (`FVAP_MIN_ROWS`), and last-good
 * snapshot retention when upstream fails or drops unexpectedly.
 */
export async function fetchFvapElectionOffices(
  ctx: RunContext,
  opts: {
    readonly pageSize?: number;
    readonly maxPages?: number;
    readonly minRows?: number;
    readonly maxDropFraction?: number;
  } = {},
): Promise<ContactFeedLoadResult<FvapOfficeRow>> {
  const pageSize = opts.pageSize ?? FVAP_PAGE_SIZE;
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const minRows = opts.minRows ?? FVAP_MIN_ROWS;
  const maxDropFraction = opts.maxDropFraction ?? FVAP_MAX_DROP_FRACTION;

  const snapshotKey = contactFeedSnapshotKey(FVAP_SOURCE_ID);
  const snapshotSchema = createContactFeedSnapshotSchema(FvapOfficeRowSchema);
  const previous = await ctx.bucket.readIndexFile(snapshotKey, snapshotSchema);
  // A snapshot from before the code was read is only the last resort: the pages are read again.
  const previousHasCodes = previous?.rows.every((row) => row.fips_code !== undefined) ?? false;

  const retainError = (reason: string): ContactFeedLoadResult<FvapOfficeRow> => {
    ctx.log.warn('contacts.feed.retained_last_good', {
      source_id: FVAP_SOURCE_ID,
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

  const allRows: FvapOfficeRow[] = [];
  const pageHashes: string[] = [];
  let firstEtag: string | null = null;
  let firstLastModified: string | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    const start = page * pageSize;
    const url = fvapSearchPageUrl(start, pageSize, page + 1);
    const fetched = await ctx.fetcher.fetch({
      url,
      class: 'api',
      maxBytes: MAX_PAGE_BYTES,
      ...(page === 0 && previous !== null && previousHasCodes
        ? { conditional: { etag: previous.etag, lastModified: previous.last_modified } }
        : {}),
    });

    if (page === 0 && fetched.kind === 'not_modified' && previous !== null) {
      ctx.log.info('contacts.feed.not_modified', {
        source_id: FVAP_SOURCE_ID,
        row_count: previous.row_count,
        checked_at: previous.checked_at,
      });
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
    if (bytes === null) {
      return retainError('cache_missing');
    }

    if (page === 0) {
      firstEtag = fetched.etag;
      firstLastModified = fetched.lastModified;
    }
    pageHashes.push(sha256Digest(bytes));

    let parsed: {
      readonly rows: readonly FvapOfficeRow[];
      readonly totalRecords: number | null;
      readonly rawRowCount: number;
    };
    try {
      parsed = parseFvapOfficesPage(new TextDecoder('utf-8').decode(bytes));
    } catch {
      return retainError('parse_error');
    }

    allRows.push(...parsed.rows);
    if (
      parsed.rawRowCount < pageSize ||
      (parsed.totalRecords !== null && start + parsed.rawRowCount >= parsed.totalRecords)
    ) {
      break;
    }
  }

  const combinedSha = sha256Digest(pageHashes.join('\n'));
  if (previous !== null && previousHasCodes && combinedSha === previous.sha256) {
    ctx.log.info('contacts.feed.unchanged', {
      source_id: FVAP_SOURCE_ID,
      row_count: previous.row_count,
      checked_at: previous.checked_at,
    });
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

  const alarmReason = checkRowCountAlarm(allRows.length, previous?.row_count ?? null, {
    minRows,
    maxDropFraction,
  });
  if (alarmReason !== null) {
    ctx.log.warn('contacts.feed.row_drop_alarm', {
      source_id: FVAP_SOURCE_ID,
      reason: alarmReason,
      observed_rows: allRows.length,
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

  const nextSnapshot = {
    source_id: FVAP_SOURCE_ID,
    url: FVAP_OFFICES_ENDPOINT,
    etag: firstEtag,
    last_modified: firstLastModified,
    sha256: combinedSha,
    checked_at: ctx.today,
    row_count: allRows.length,
    rows: allRows,
  };
  await ctx.bucket.putJson(snapshotKey, nextSnapshot, snapshotSchema);

  return {
    status: 'updated',
    rows: allRows,
    checkedAt: ctx.today,
    sha256: combinedSha,
    etag: firstEtag,
    lastModified: firstLastModified,
    alarmReason: null,
  };
}

export type FvapCensusUnit = {
  readonly pid6: string;
  readonly unit_name: string;
  readonly kind: string;
  readonly state: string | null;
  readonly county_name?: string | null;
  readonly zip?: string | null;
  readonly website?: string | null;
  readonly people?: readonly string[];
  readonly active?: boolean;
  /** The Census listing's codes of the unit; absent where the listing was not read. */
  readonly fips_state?: string | null;
  readonly fips_county?: string | null;
  readonly fips_place?: string | null;
};

export type FvapWebsiteCandidate = {
  readonly owner_key: string;
  readonly url: string;
  readonly source_id: string;
};

export type FvapMatchResult = {
  readonly contacts: readonly ContactPoint[];
  readonly phoneObservations: readonly PhoneObservation[];
  readonly websiteCandidates: readonly FvapWebsiteCandidate[];
  readonly matchedUnits: number;
  readonly unmatchedRows: number;
  readonly refusedByReason: Readonly<Record<string, number>>;
};

function normaliseFvapPlaceCore(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,]/g, '')
    .replace(/\b(?:charter|civil|consolidated)\b/g, ' ')
    .replace(
      /\b(?:city|town|village|borough|township|twp|county|parish|municipality|plantation|of|the)\b/g,
      ' ',
    )
    .replace(/\bst\b/g, 'saint')
    .replace(/\bmt\b/g, 'mount')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type UnitChoice =
  | {
      readonly unit: FvapCensusUnit;
      /** Found by the name against the code: only where no other row speaks of the unit. */
      readonly last?: true;
    }
  | { readonly unit: null; readonly reason: 'unmatched_unit' | 'code_disagrees' | 'shared_name' };

const NO_UNIT: UnitChoice = { unit: null, reason: 'unmatched_unit' };

/** "LaPorte" and "La Porte" are one name. */
function sameName(a: string, b: string): boolean {
  return a.replaceAll(' ', '') === b.replaceAll(' ', '');
}

/** "Peoria County Election Commission" is no city's, but "Town of Stella - Oneida County" is a town's. */
function saysCounty(officeName: string): boolean {
  return (
    /\b(?:county|parish)\b/i.test(officeName) &&
    !/\b(?:city|town|village|township|borough)\b/i.test(officeName)
  );
}

/** The one unit that a directory row speaks of, by its code, or by its name where it has none. */
function unitChooser(
  censusUnits: readonly FvapCensusUnit[],
): (row: FvapOfficeRow, core: string) => UnitChoice {
  const counties = new Map<string, FvapCensusUnit[]>();
  const citiesOfCounty = new Map<string, FvapCensusUnit[]>();
  const places = new Map<string, FvapCensusUnit[]>();
  const byName = new Map<string, FvapCensusUnit[]>();
  const add = (map: Map<string, FvapCensusUnit[]>, key: string, unit: FvapCensusUnit): void => {
    const list = map.get(key) ?? [];
    list.push(unit);
    map.set(key, list);
  };
  for (const unit of censusUnits) {
    if (unit.active === false || unit.state === null) continue;
    if (unit.kind !== 'county' && unit.kind !== 'city' && unit.kind !== 'township') continue;
    const core = normaliseFvapPlaceCore(unit.unit_name);
    if (core === '') continue;
    add(byName, `${unit.state}|${core.replaceAll(' ', '')}`, unit);
    const { fips_state: state, fips_county: county, fips_place: place } = unit;
    if (state === undefined || state === null) continue;
    if (county !== undefined && county !== null) {
      if (unit.kind === 'county') add(counties, `${state}${county}`, unit);
      if (unit.kind === 'city') add(citiesOfCounty, `${state}${county}`, unit);
    }
    if (unit.kind !== 'county' && place !== undefined && place !== null) {
      add(places, `${state}${place}`, unit);
    }
  }
  const only = (units: readonly FvapCensusUnit[]): UnitChoice => {
    const [first] = units;
    return first !== undefined && units.length === 1 ? { unit: first } : NO_UNIT;
  };

  /** A county's code: its county; else the one city that is its county, by its own name in it. */
  const byCountyCode = (code: string, core: string): UnitChoice => {
    const county = counties.get(code);
    if (county !== undefined) {
      const found = only(county);
      return found.unit !== null && !sameName(normaliseFvapPlaceCore(found.unit.unit_name), core)
        ? { unit: null, reason: 'code_disagrees' }
        : found;
    }
    return only(
      (citiesOfCounty.get(code) ?? []).filter((unit) =>
        ` ${normaliseFvapPlaceCore(unit.unit_name)} `.includes(` ${core} `),
      ),
    );
  };

  /** The code of a city or a town: SSCCC and its five digits, or SS, its five digits and 000. */
  const byPlaceCode = (code: string, row: FvapOfficeRow, core: string): UnitChoice => {
    const state = code.slice(0, 2);
    const coded = [
      ...(places.get(`${state}${code.slice(5)}`) ?? []),
      ...(code.endsWith('000') ? (places.get(code.slice(0, 7)) ?? []) : []),
    ];
    if (coded.length > 0) {
      const found = only(coded);
      return found.unit !== null && !sameName(normaliseFvapPlaceCore(found.unit.unit_name), core)
        ? { unit: null, reason: 'code_disagrees' }
        : found;
    }
    // A New England city is listed under the code of its city, the directory names that of its town
    // area. Its name is then the only one of its state, and its county the same where the listing
    // still has counties (CT has none).
    const named = (byName.get(`${row.state}|${core.replaceAll(' ', '')}`) ?? []).filter(
      (unit) => unit.kind !== 'county',
    );
    const found = only(named);
    return found.unit?.kind === 'city' &&
      found.unit.fips_state === state &&
      (row.state === 'CT' || found.unit.fips_county === code.slice(2, 5))
      ? found
      : NO_UNIT;
  };

  /** A desk that calls itself a county's is never a city's; it may be its county's, by the name. */
  const ofItsKind = (choice: UnitChoice, row: FvapOfficeRow, core: string): UnitChoice => {
    if (choice.unit === null || choice.unit.kind === 'county' || !saysCounty(row.office_name)) {
      return choice;
    }
    const county = only(
      (byName.get(`${row.state}|${core.replaceAll(' ', '')}`) ?? []).filter(
        (unit) => unit.kind === 'county',
      ),
    );
    return county.unit === null
      ? { unit: null, reason: 'code_disagrees' }
      : { unit: county.unit, last: true };
  };

  const choose = (row: FvapOfficeRow, core: string): UnitChoice => {
    const code = row.fips_code ?? null;
    if (code !== null && counties.size + places.size > 0) {
      const county = code.endsWith('00000') ? byCountyCode(code.slice(0, 5), core) : NO_UNIT;
      return county.unit !== null || county.reason === 'code_disagrees'
        ? county
        : ofItsKind(byPlaceCode(code, row, core), row, core);
    }
    const named = byName.get(`${row.state}|${core.replaceAll(' ', '')}`) ?? [];
    // Without a code the name must be nobody else's: a county's row is never given to a city.
    if (
      named.some((unit) => unit.kind === 'county') &&
      named.some((unit) => unit.kind !== 'county')
    ) {
      return { unit: null, reason: 'shared_name' };
    }
    const wantCounty = row.county_name === null ? null : normaliseCountyKey(row.county_name);
    let candidates = named.filter(
      (unit) =>
        (row.jurisdiction_type === 'other' || unit.kind === row.jurisdiction_type) &&
        (wantCounty === null ||
          unit.county_name === undefined ||
          unit.county_name === null ||
          normaliseCountyKey(unit.county_name) === wantCounty),
    );
    if (candidates.length > 1) {
      // "City of Pewaukee" and "Village of Pewaukee" are two governments of one county.
      const form = /\b(?:city|village|town|township|borough)\b/i.exec(row.place_name)?.[0];
      if (form !== undefined) {
        candidates = candidates.filter((unit) =>
          new RegExp(`\\b${form}\\b`, 'i').test(unit.unit_name),
        );
      }
    }
    if (candidates.length > 1 && row.zip !== null) {
      candidates = candidates.filter((unit) => unit.zip === row.zip);
    }
    return ofItsKind(only(candidates), row, core);
  };
  return choose;
}

function unitHostOf(website: string | null | undefined): string | null {
  if (website === null || website === undefined || website.trim() === '') return null;
  try {
    return new URL(website).hostname.toLowerCase().replace(/^www\d?\./, '');
  } catch {
    return null;
  }
}

function inferCountyClerkOrAuditorRole(
  officeName: string,
): 'county clerk' | 'county auditor' | null {
  if (isWithheldContactRole(officeName)) return null;
  if (/\bauditor\b/i.test(officeName)) return 'county auditor';
  if (/\bclerk\b/i.test(officeName)) return 'county clerk';
  return null;
}

/**
 * Matches FVAP election office rows against active Census counties, cities, and townships and
 * emits strictly schema-rev-35-compliant phones, official role mailboxes, verified PO-box/public-
 * building postal addresses, cross-source phone observations, and single-unit website candidates.
 */
export function matchFvapElectionOffices(
  rows: readonly FvapOfficeRow[],
  censusUnits: readonly FvapCensusUnit[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): FvapMatchResult {
  if (!IsoDateSchema.safeParse(options.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  const sourceUrl = options.sourceUrl ?? FVAP_OFFICES_ENDPOINT;
  if (!SafeUrlSchema.safeParse(sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  const tally = createRefusalTally();

  const chooseUnit = unitChooser(censusUnits);

  // First pass: resolve rows to units and count domain usage & street sharing across units.
  type MatchedEntry = {
    readonly row: FvapOfficeRow;
    readonly unit: FvapCensusUnit;
    readonly ownerKey: string;
  };
  const matched: MatchedEntry[] = [];
  const rowsOfUnit = new Map<string, { unit: FvapCensusUnit; rows: FvapOfficeRow[] }>();
  const lastRows: { unit: FvapCensusUnit; row: FvapOfficeRow }[] = [];
  const mailDomainOwners = new Map<string, Set<string>>();
  const streetOwners = new Map<string, Set<string>>();
  let unmatchedRows = 0;

  for (const row of rows) {
    if (EXCLUDED_STATES.has(row.state)) {
      tally.add('excluded_state');
      continue;
    }
    const core = normaliseFvapPlaceCore(row.place_name);
    if (core === '') {
      unmatchedRows += 1;
      tally.add('unmatched_unit');
      continue;
    }

    const choice = chooseUnit(row, core);
    const { unit } = choice;
    if (unit === null) {
      unmatchedRows += 1;
      tally.add(choice.reason);
    } else if (choice.last === true) {
      lastRows.push({ unit, row });
    } else {
      const known = rowsOfUnit.get(unit.pid6);
      if (known === undefined) {
        rowsOfUnit.set(unit.pid6, { unit, rows: [row] });
      } else {
        known.rows.push(row);
      }
    }
  }
  for (const { unit, row } of lastRows) {
    if (rowsOfUnit.has(unit.pid6)) {
      unmatchedRows += 1;
      tally.add('code_disagrees');
    } else {
      rowsOfUnit.set(unit.pid6, { unit, rows: [row] });
    }
  }

  // Of the desks of one unit, the first that may stand for its election office.
  for (const { unit, rows: desks } of rowsOfUnit.values()) {
    let row: FvapOfficeRow | null = null;
    for (const desk of desks) {
      const refusal = deskRefusal(desk);
      if (refusal === null && row === null) {
        row = desk;
      } else {
        unmatchedRows += 1;
        tally.add(refusal ?? 'unmatched_unit');
      }
    }
    if (row === null) {
      continue;
    }

    const ownerKey = `census:${unit.pid6}`;
    matched.push({ row, unit, ownerKey });

    if (row.email !== null) {
      const domain = emailDomainOf(row.email);
      if (domain !== null && !isFreeMailDomain(domain) && !isSharedManagementHost(domain)) {
        const owners = mailDomainOwners.get(domain) ?? new Set<string>();
        owners.add(ownerKey);
        mailDomainOwners.set(domain, owners);
      }
    }

    const previewAddr = buildVerifiedPostalAddress({
      unitName: unit.unit_name,
      buildingName: row.office_name,
      street: row.street,
      city: row.city,
      state: row.state,
      zip: row.zip,
      allowStreet: unit.website !== undefined && unit.website !== null,
    });
    if (previewAddr?.streetDedupeKey !== null && previewAddr?.streetDedupeKey !== undefined) {
      const owners = streetOwners.get(previewAddr.streetDedupeKey) ?? new Set<string>();
      owners.add(ownerKey);
      streetOwners.set(previewAddr.streetDedupeKey, owners);
    }
  }

  const contacts: ContactPoint[] = [];
  const phoneObservations: PhoneObservation[] = [];
  const websiteCandidates: FvapWebsiteCandidate[] = [];

  for (const { row, unit, ownerKey } of matched) {
    if (
      isWithheldContactRole(row.office_name, unit.unit_name) ||
      isWithheldContactRole(unit.unit_name)
    ) {
      tally.add('office_withheld');
      continue;
    }
    const privacyIssue =
      privateOrCampaignProblem(row.office_name, unit.unit_name) ??
      privateOrCampaignProblem(unit.unit_name);
    if (privacyIssue !== null) {
      tally.add(privacyIssue);
      continue;
    }

    const rowCheckedAt =
      row.effective_date !== null && row.effective_date <= options.checkedAt
        ? row.effective_date
        : options.checkedAt;
    const isFreshForSingleSource =
      row.effective_date === null || row.effective_date >= FVAP_MIN_SINGLE_SOURCE_DATE;

    // 1. Official elections-office phone (plus county clerk/auditor role observation when stated).
    if (row.phone !== null) {
      const formatted = formatUsPhone(row.phone);
      const quote = `${unit.unit_name}, Elections Office ${formatted}`;

      phoneObservations.push({
        owner_kind: 'unit',
        owner_key: ownerKey,
        raw_phone: row.phone,
        source_id: FVAP_SOURCE_ID,
        source_url: sourceUrl,
        quote,
        checked_at: rowCheckedAt,
        label: 'elections office',
        source_tier: 'federal_register',
        publish_alone: isFreshForSingleSource,
        unit_name: unit.unit_name,
        homepage_url: unit.website ?? null,
      });

      if (isFreshForSingleSource) {
        contacts.push(
          buildContactPoint({
            owner_kind: 'unit',
            owner_key: ownerKey,
            official_role: null,
            kind: 'phone',
            value: formatted,
            label: 'elections office',
            source_id: FVAP_SOURCE_ID,
            source_url: sourceUrl,
            quote,
            checked_at: rowCheckedAt,
            confirmation: 'single_source',
            agreeing_sources: [FVAP_SOURCE_ID],
            recipient_title: null,
          }),
        );

        if (unit.kind === 'county') {
          const countyRole = inferCountyClerkOrAuditorRole(row.office_name);
          if (countyRole !== null) {
            const roleOfficePhrase =
              countyRole === 'county auditor' ? "County Auditor's Office" : "County Clerk's Office";
            phoneObservations.push({
              owner_kind: 'unit',
              owner_key: ownerKey,
              raw_phone: row.phone,
              source_id: FVAP_SOURCE_ID,
              source_url: sourceUrl,
              quote: `${unit.unit_name}, ${roleOfficePhrase} ${formatted}`,
              checked_at: rowCheckedAt,
              label: 'elections office',
              official_role: countyRole,
              source_tier: 'federal_register',
              publish_alone: true,
              unit_name: unit.unit_name,
              homepage_url: unit.website ?? null,
            });
          }
        }
      } else {
        tally.add('stale_effective_date');
      }
    }

    // 2. Role-only official mailbox on the unit's own domain or unit government domain.
    if (row.email !== null) {
      const domain = emailDomainOf(row.email);
      const unitHost = unitHostOf(unit.website);
      if (domain === null || isFreeMailDomain(domain) || isSharedSiteHost(domain)) {
        tally.add('free_mail');
      } else {
        // When the unit has no website on file, only a government domain naming the unit can prove
        // ownership under schema revision 35.
        const hostCheck = unitHost ?? '__no_website__';
        const roleOk = isOfficialRoleMailbox(
          row.email,
          hostCheck,
          unit.unit_name,
          unit.state,
          unit.people ?? [],
        );
        if (roleOk) {
          contacts.push(
            buildContactPoint({
              owner_kind: 'unit',
              owner_key: ownerKey,
              official_role: null,
              kind: 'office_mailbox',
              value: row.email,
              label: 'elections office',
              source_id: FVAP_SOURCE_ID,
              source_url: sourceUrl,
              quote: `${unit.unit_name}, Elections Office, office email ${row.email}`,
              checked_at: rowCheckedAt,
              confirmation: 'single_source',
              agreeing_sources: [FVAP_SOURCE_ID],
              recipient_title: null,
            }),
          );
        } else {
          tally.add('mailbox_not_official');
        }

        // Single-unit mail domains are high-yield website candidates for Stage 1 verification.
        if (
          !isSharedManagementHost(domain) &&
          (mailDomainOwners.get(domain)?.size ?? 0) === 1 &&
          (unitHost === null || unitHost !== domain)
        ) {
          websiteCandidates.push({
            owner_key: ownerKey,
            url: `https://${domain}/`,
            source_id: FVAP_SOURCE_ID,
          });
        }
      }
    }

    // 3. Verified postal address (PO Box always; street only with public building + unit website
    // and never shared across units).
    if (row.street !== null && row.city !== null) {
      const verified = buildVerifiedPostalAddress({
        unitName: unit.unit_name,
        buildingName: row.office_name,
        street: row.street,
        city: row.city,
        state: row.state,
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
            label: 'elections office',
            source_id: FVAP_SOURCE_ID,
            source_url: sourceUrl,
            quote: verified.quote,
            checked_at: rowCheckedAt,
            confirmation: 'single_source',
            agreeing_sources: [FVAP_SOURCE_ID],
            recipient_title: null,
          }),
        );
      }
    }
  }

  return {
    contacts,
    phoneObservations,
    websiteCandidates,
    matchedUnits: matched.length,
    unmatchedRows,
    refusedByReason: tally.snapshot(),
  };
}
