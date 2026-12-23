// Official Oregon Special-District Public Library District websites from the Oregon Open Data
// Portal Socrata dataset `6x9d-idz4` (State Library of Oregon Library Directory,
// `data.oregon.gov/resource/6x9d-idz4.json`).
//
// Queries ONLY `libraryname`, `county`, `type_of_library`, `location_type`, and `website` via
// SoQL `$select` so phone numbers, emails, and street addresses never cross the wire (D-084).
// Selects only `Main` public library special districts (excluding municipal/county department
// libraries and branch locations).
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['or-opendata-library-districts'] as const;

export const OR_LIBRARY_DISTRICTS_DATASET = '6x9d-idz4';
export const OR_LIBRARY_DISTRICTS_PAGE_URL = `https://data.oregon.gov/d/${OR_LIBRARY_DISTRICTS_DATASET}`;
export const OR_LIBRARY_DISTRICTS_API_URL =
  `https://data.oregon.gov/resource/${OR_LIBRARY_DISTRICTS_DATASET}.json` +
  "?$select=libraryname,county,type_of_library,location_type,website&$where=type_of_library='Public'+AND+location_type='Main'" +
  '&$order=libraryname+ASC&$limit=1000';

export const OR_OPENDATA_LIBRARY_DISTRICTS: DirectorySource = {
  key: 'or-opendata-library-districts',
  state: 'OR',
  name: 'Oregon Open Data Public Library Districts Websites Directory',
  publisher: 'State Library of Oregon (Oregon Open Data Portal)',
  url: OR_LIBRARY_DISTRICTS_API_URL,
  hosts: ['data.oregon.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.oregon.gov/pages/terms-and-conditions.aspx',
    sentence:
      'Official Oregon Open Data Portal dataset published under Oregon Public Records Law (ORS ch. 192) with no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Single Socrata JSON query against Oregon Open Data dataset 6x9d-idz4 selecting Main public library special districts with official websites. Excludes municipal/county library departments and branches; phones, emails, and addresses are never fetched.',
};

const MAX_BYTES = 1_000_000;

const WebsiteFieldSchema = z.union([z.string(), z.object({ url: z.string().nullish() })]).nullish();

const RawRowSchema = z.object({
  libraryname: z.string(),
  county: z.string().nullish(),
  type_of_library: z.string().nullish(),
  location_type: z.string().nullish(),
  website: WebsiteFieldSchema,
});

const ResponseSchema = z.array(RawRowSchema);

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'oregon.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
]);

const IsoDateSchema = z.iso.date();

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** Validates an official Oregon Public Library District website URL. */
export function officialOrLibraryDistrictUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  return url;
}

function extractWebsiteString(value: z.infer<typeof WebsiteFieldSchema>): string | null {
  if (typeof value === 'string') return words(value) || null;
  if (value !== null && value !== undefined && typeof value.url === 'string') {
    return words(value.url) || null;
  }
  return null;
}

function normalizeCountyName(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = words(raw).replace(/\s+County$/iu, '');
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses Oregon Open Data `6x9d-idz4` JSON rows into `special_district` `unitSite` `DirectoryRow`
 * entries for special-district public library districts.
 */
export function parseOrLibraryDistrictsJson(
  json: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const parsed = ResponseSchema.safeParse(json);
  if (!parsed.success || parsed.data.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of parsed.data) {
    if (
      item.type_of_library !== undefined &&
      item.type_of_library !== null &&
      words(item.type_of_library).toLowerCase() !== 'public'
    ) {
      continue;
    }
    if (
      item.location_type !== undefined &&
      item.location_type !== null &&
      words(item.location_type).toLowerCase() !== 'main'
    ) {
      continue;
    }

    const name = words(item.libraryname);
    if (name === '' || !/\bLibrary(?:\s+Service)?\s+District\b/iu.test(name)) continue;

    const rawUrl = extractWebsiteString(item.website);
    if (rawUrl === null) continue;

    const site = officialOrLibraryDistrictUrl(rawUrl);
    if (site === null) {
      unread.push(`${name} | ${rawUrl}`);
      continue;
    }

    const county = normalizeCountyName(item.county);
    const dedupKey = name.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: OR_OPENDATA_LIBRARY_DISTRICTS.key,
        unit: {
          state: 'OR',
          name,
          kind: 'special_district',
          county,
        },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: words(`${name}${county === null ? '' : ` | ${county}`} | ${site}`),
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads Oregon Public Library District official websites from Open Data dataset `6x9d-idz4`. */
export async function readOrLibraryDistricts(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OR_OPENDATA_LIBRARY_DISTRICTS.key;
  const format = { kind: 'format', directory, url: OR_LIBRARY_DISTRICTS_PAGE_URL } as const;

  const file = await fetchBody(ctx, OR_LIBRARY_DISTRICTS_API_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OR',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(file.bytes));
  } catch {
    return format;
  }

  const parsed = parseOrLibraryDistrictsJson(json, {
    sourceUrl: OR_LIBRARY_DISTRICTS_PAGE_URL,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) return format;

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
