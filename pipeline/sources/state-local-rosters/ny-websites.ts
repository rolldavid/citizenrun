// New York official locality websites from Open NY (`data.ny.gov`, dataset `55k6-h6qq`,
// "New York State Locality Hierarchy with Websites"), published by the NYS Office of Information
// Technology Services. Lists every New York county, city, town and village with its SWIS code,
// GNIS ID, county FIPS and official website. Only public government-unit fields are requested
// through SoQL `$select`; no personal contact data exists in the dataset and every row passes
// strict official-host validation plus the personal-data guard (`cleanRows`).
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const NY_LOCALITY_WEBSITES_DATASET = '55k6-h6qq';
export const NY_LOCALITY_WEBSITES_URL = `https://data.ny.gov/resource/${NY_LOCALITY_WEBSITES_DATASET}.json`;
export const NY_LOCALITY_WEBSITES_SOURCE_PAGE = `https://data.ny.gov/d/${NY_LOCALITY_WEBSITES_DATASET}`;
export const NY_LOCALITY_PAGE_ROWS = 5_000;

export const NY_LOCALITY_WEBSITES: DirectorySource = {
  key: 'ny-its-locality-websites',
  state: 'NY',
  name: 'New York State Locality Hierarchy with Websites',
  publisher: 'NYS Office of Information Technology Services',
  url: NY_LOCALITY_WEBSITES_URL,
  hosts: ['data.ny.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://data.ny.gov/dataset/OPEN-NY-Terms-Of-Use/77gx-ii52',
    sentence: 'OPEN NY data is made available for public use under the OPEN NY Terms of Use.',
    readOn: '2026-12-21',
  },
  fields: ['unitSite'],
  notes:
    'Official websites for New York counties, cities, towns and villages from Open NY Socrata dataset 55k6-h6qq (NYS ITS); zero personal data, strict official-host validation.',
};

const SELECT_COLUMNS = [
  'swis_code',
  'type',
  'county',
  'city_name',
  'town_name',
  'village_name',
  'municipality',
  'website',
  'gnis_id',
  'county_fips',
] as const;

const MAX_PAGE_BYTES = 10_000_000;
const MAX_PAGES = 10;

const WebsiteFieldSchema = z.union([z.string(), z.object({ url: z.string() })]).nullish();

const NyLocalityRawSchema = z.object({
  swis_code: z.string().optional(),
  type: z.string().optional(),
  county: z.string().optional(),
  city_name: z.string().optional(),
  town_name: z.string().optional(),
  village_name: z.string().optional(),
  municipality: z.string().optional(),
  website: WebsiteFieldSchema,
  gnis_id: z.union([z.string(), z.number()]).optional(),
  county_fips: z.string().optional(),
});

/** One validated NY locality website record with its official SWIS/GNIS/FIPS codes. */
export type NyLocalityWebsite = {
  readonly swisCode: string;
  readonly kind: Extract<DirectoryUnitKind, 'county' | 'city' | 'town' | 'village'>;
  readonly name: string;
  readonly county: string | null;
  readonly gnisId: string | null;
  /** Resolved effective county FIPS (repaired only when county, typed name, SWIS, and geography agree). */
  readonly countyFips: string | null;
  /** Raw county FIPS as supplied by Open NY `55k6-h6qq`, always retained for provenance. */
  readonly suppliedCountyFips: string | null;
  /** True when another locality of a different type/SWIS shares the same GNIS ID (e.g. Tonawanda city vs town). */
  readonly gnisCollision: boolean;
  readonly website: string;
};

const ST_LAWRENCE_SWIS_PREFIX = '40';
const ST_LAWRENCE_FIPS = '36089';
const SENECA_SUPPLIED_FIPS = '36099';

function isStLawrenceCountyName(raw: string): boolean {
  return /^(?:st\.?|saint)\s+lawrence$/iu.test(words(raw));
}

/**
 * Resolves a New York locality's effective county FIPS while retaining the supplied value.
 * Open NY `55k6-h6qq` assigns Seneca County's FIPS (`36099`) to St. Lawrence County, its 32 towns,
 * and its 12 villages. Safely repairs `36099` -> `36089` ONLY when all four checks agree:
 * 1. County identity is St. Lawrence (not Seneca);
 * 2. Typed locality name is non-empty with valid kind;
 * 3. SWIS county prefix is `40` (St. Lawrence County, vs `45` for Seneca County);
 * 4. Independent geography check confirms supplied FIPS is `36099` on a St. Lawrence SWIS code.
 */
export function resolveNyCountyFips(input: {
  readonly swisCode: string;
  readonly kind: Extract<DirectoryUnitKind, 'county' | 'city' | 'town' | 'village'>;
  readonly name: string;
  readonly countyName: string;
  readonly suppliedCountyFips: string | null;
}): { readonly countyFips: string | null; readonly suppliedCountyFips: string | null } {
  const { swisCode, kind, name, countyName, suppliedCountyFips } = input;
  if (
    suppliedCountyFips === SENECA_SUPPLIED_FIPS &&
    swisCode.startsWith(ST_LAWRENCE_SWIS_PREFIX) &&
    name !== '' &&
    isStLawrenceCountyName(kind === 'county' ? name : countyName)
  ) {
    return { countyFips: ST_LAWRENCE_FIPS, suppliedCountyFips };
  }
  return { countyFips: suppliedCountyFips, suppliedCountyFips };
}

/**
 * Guards against unsafe GNIS-only merges across distinct New York municipalities (for example,
 * Tonawanda City SWIS `141600` vs Tonawanda Town SWIS `146400`, which share name, county, and
 * GNIS ID). Requires matching SWIS when both carry SWIS, and never allows merging different
 * municipal kinds (`city` vs `town`) or different counties on GNIS alone.
 */
export function canMergeNyLocalitiesByGnis(
  a: Pick<NyLocalityWebsite, 'swisCode' | 'kind' | 'gnisId' | 'countyFips'>,
  b: Pick<NyLocalityWebsite, 'swisCode' | 'kind' | 'gnisId' | 'countyFips'>,
): boolean {
  if (a.gnisId === null || b.gnisId === null || a.gnisId !== b.gnisId) return false;
  if (a.swisCode !== b.swisCode) return false;
  if (a.kind !== b.kind) return false;
  if (a.countyFips !== null && b.countyFips !== null && a.countyFips !== b.countyFips) {
    return false;
  }
  return true;
}

/** Third-party social, wiki, directory, association and link-shortener hosts never accepted as a locality site. */
const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'wikipedia.org',
  'wikidata.org',
  'yelp.com',
  'yellowpages.com',
  'mapquest.com',
  'google.com',
  'nysac.org',
  'nycom.org',
  'nytowns.org',
  'bit.ly',
  'tinyurl.com',
  'goo.gl',
  't.co',
  'lnkd.in',
  'ny.gov',
  'state.ny.us',
  'usa.gov',
]);

/** Generic geographic words that do not uniquely identify a locality in a non-.gov hostname. */
const GENERIC_PLACE_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'village',
  'county',
  'north',
  'south',
  'east',
  'west',
  'upper',
  'lower',
  'saint',
  'fort',
  'port',
  'mount',
  'lake',
  'lakes',
  'falls',
  'springs',
  'hills',
  'park',
  'beach',
  'island',
  'river',
  'valley',
  'heights',
  'point',
  'harbor',
  'creek',
  'ridge',
  'mills',
  'grove',
  'woods',
  'center',
  'central',
  'corners',
  'plaza',
  'ny',
  'new',
  'york',
]);

function hostMatchesBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      // Allow dedicated locality subdomains under `state.ny.us` or `ny.gov` (e.g. `town.ny.gov`),
      // while rejecting bare state portal hosts (`ny.gov`, `www.ny.gov`, `data.ny.gov`, `state.ny.us`).
      if (blocked === 'ny.gov' || blocked === 'state.ny.us') {
        const sub = host === blocked ? '' : host.slice(0, -(blocked.length + 1));
        if (sub === '' || sub === 'www' || sub === 'data' || sub === 'dos') return true;
        continue;
      }
      return true;
    }
  }
  return false;
}

/**
 * Validates a locality website from Open NY: normalizes to https via `officialUrl`, rejects
 * third-party social/aggregator/portal hosts, and requires either a `.gov`/`.us` government host
 * or a domain carrying the locality's name (or a distinctive >=4-letter token of it).
 */
export function officialNyLocalityUrl(
  raw: string | null | undefined,
  unitName: string,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;
  if (/\.(?:gov|us)$/u.test(host)) return url;
  const hostLetters = host.replace(/[^a-z]/gu, '');
  const fullLetters = unitName.toLowerCase().replace(/[^a-z]/gu, '');
  if (fullLetters.length >= 4 && hostLetters.includes(fullLetters)) return url;
  const tokens = unitName
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4 && !GENERIC_PLACE_WORDS.has(token));
  if (tokens.some((token) => hostLetters.includes(token))) return url;
  return null;
}

/** Builds a SoQL page URL for `55k6-h6qq`, requesting only public locality columns. */
export function nyLocalityWebsitesUrl(offset: number): string {
  const params = [
    `$select=${encodeURIComponent(SELECT_COLUMNS.join(','))}`,
    `$order=${encodeURIComponent('swis_code')}`,
    `$limit=${String(NY_LOCALITY_PAGE_ROWS)}`,
    `$offset=${String(offset)}`,
  ];
  return `${NY_LOCALITY_WEBSITES_URL}?${params.join('&')}`;
}

function unitKindOf(
  rawType: string,
): Extract<DirectoryUnitKind, 'county' | 'city' | 'town' | 'village'> | null {
  switch (words(rawType).toLowerCase()) {
    case 'county':
      return 'county';
    case 'city':
      return 'city';
    case 'town':
      return 'town';
    case 'village':
      return 'village';
    default:
      // Borough/County rows represent NYC's 5 boroughs, not separate county governments;
      // New York City is already represented by its City row.
      return null;
  }
}

function unitNameOf(
  kind: Extract<DirectoryUnitKind, 'county' | 'city' | 'town' | 'village'>,
  row: z.infer<typeof NyLocalityRawSchema>,
): string {
  const preferred =
    kind === 'county'
      ? row.county
      : kind === 'city'
        ? (row.city_name ?? row.municipality)
        : kind === 'town'
          ? (row.town_name ?? row.municipality)
          : (row.village_name ?? row.municipality);
  return words(preferred ?? '');
}

function rawWebsiteOf(field: z.infer<typeof WebsiteFieldSchema>): string | null {
  if (field === null || field === undefined) return null;
  return typeof field === 'string' ? field : field.url;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses Open NY `55k6-h6qq` JSON rows into validated locality records and `DirectoryRow` entries.
 * Returns `null` when the payload is not a JSON array or has an unexpected shape.
 */
export function parseNyLocalityWebsites(
  json: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly localities: readonly NyLocalityWebsite[];
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
} | null {
  if (!Array.isArray(json)) return null;
  const bySwis = new Map<string, NyLocalityWebsite>();
  const unread: string[] = [];
  for (const item of json) {
    const parsed = NyLocalityRawSchema.safeParse(item);
    if (!parsed.success) return null;
    const row = parsed.data;
    const swisCode = words(row.swis_code ?? '');
    if (!/^\d{6}$/u.test(swisCode)) {
      if (swisCode !== '') unread.push(`invalid_swis:${swisCode}`);
      continue;
    }
    const kind = unitKindOf(row.type ?? '');
    if (kind === null) continue;
    const name = unitNameOf(kind, row);
    if (name === '') {
      unread.push(`missing_name:${swisCode}`);
      continue;
    }
    const rawUrl = rawWebsiteOf(row.website);
    if (rawUrl === null || words(rawUrl) === '') continue;
    const website = officialNyLocalityUrl(rawUrl, name);
    if (website === null) {
      unread.push(`${swisCode} | ${kind} | ${name}`);
      continue;
    }
    if (bySwis.has(swisCode)) continue;
    const countyName = words(row.county ?? '');
    const county = kind === 'county' || countyName === '' ? null : countyName;
    const gnisRaw = row.gnis_id === undefined ? '' : words(String(row.gnis_id));
    const gnisId = /^\d{1,12}$/u.test(gnisRaw) ? gnisRaw : null;
    const fipsRaw = words(row.county_fips ?? '');
    const suppliedCountyFips = /^36\d{3}$/u.test(fipsRaw) ? fipsRaw : null;
    const resolvedFips = resolveNyCountyFips({
      swisCode,
      kind,
      name,
      countyName,
      suppliedCountyFips,
    });
    bySwis.set(swisCode, {
      swisCode,
      kind,
      name,
      county,
      gnisId,
      countyFips: resolvedFips.countyFips,
      suppliedCountyFips: resolvedFips.suppliedCountyFips,
      gnisCollision: false,
      website,
    });
  }
  // Detect GNIS collisions across distinct SWIS / municipal kinds (e.g. Tonawanda city 141600 vs
  // Tonawanda town 146400) while keeping SWIS primary so neither record overwrites the other.
  const gnisCounts = new Map<string, number>();
  for (const loc of bySwis.values()) {
    if (loc.gnisId !== null) {
      gnisCounts.set(loc.gnisId, (gnisCounts.get(loc.gnisId) ?? 0) + 1);
    }
  }
  const localities = [...bySwis.values()]
    .map((loc) =>
      loc.gnisId !== null && (gnisCounts.get(loc.gnisId) ?? 0) > 1
        ? { ...loc, gnisCollision: true }
        : loc,
    )
    .sort((a, b) => byteOrder(a.swisCode, b.swisCode));
  const rows: DirectoryRow[] = localities.map((loc) => {
    const place = loc.county === null ? loc.name : `${loc.name} (${loc.county} County)`;
    return directoryRow({
      directory: NY_LOCALITY_WEBSITES.key,
      unit: { state: 'NY', name: loc.name, kind: loc.kind, county: loc.county },
      unitSite: loc.website,
      sourceUrl: source.sourceUrl,
      quote: words(`SWIS ${loc.swisCode} | ${loc.kind} | ${place} | ${loc.website}`),
      readOn: source.readOn,
    });
  });
  return { localities, rows, unread };
}

/** Reads the Open NY locality websites dataset through the fetcher (respecting robots & pace). */
export async function readNewYorkLocalityWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = NY_LOCALITY_WEBSITES.key;
  const allRaw: unknown[] = [];
  let documents = 0;
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const url = nyLocalityWebsitesUrl(pageIndex * NY_LOCALITY_PAGE_ROWS);
    const page = await fetchBody(ctx, url, {
      class: 'api',
      maxBytes: MAX_PAGE_BYTES,
      state: 'NY',
    });
    if (page.kind !== 'ok') {
      return readFailure(key, page);
    }
    documents += 1;
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(page.bytes).toString('utf8'));
    } catch {
      return { kind: 'format', directory: key, url: page.finalUrl };
    }
    if (!Array.isArray(decoded)) {
      return { kind: 'format', directory: key, url: page.finalUrl };
    }
    allRaw.push(...(decoded as unknown[]));
    if (decoded.length < NY_LOCALITY_PAGE_ROWS) break;
  }
  const parsed = parseNyLocalityWebsites(allRaw, {
    sourceUrl: NY_LOCALITY_WEBSITES_SOURCE_PAGE,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: key, url: NY_LOCALITY_WEBSITES_URL };
  }
  if (parsed.rows.length === 0) {
    return { kind: 'not_found', directory: key, url: NY_LOCALITY_WEBSITES_URL };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
