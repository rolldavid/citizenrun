// Cook County official municipal websites from Cook County Open Data
// (`datacatalog.cookcountyil.gov`, dataset `ybvh-5bzv`, "Cook County Municipalities with City
// Hall Addresses and URLs", published by the Bureau of Economic Development under Public Domain).
// Requests only `municipality` and `url` via SoQL `$select` so street addresses, zip codes and
// coordinates are never fetched or stored, and validates every URL against official-host rules
// and the personal-data guard.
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['il-cook-municipal-websites'] as const;

export const IL_COOK_WEBSITES_DATASET = 'ybvh-5bzv';
export const IL_COOK_WEBSITES_SOURCE_PAGE = `https://datacatalog.cookcountyil.gov/d/${IL_COOK_WEBSITES_DATASET}`;
export const IL_COOK_WEBSITES_METADATA_URL = `https://datacatalog.cookcountyil.gov/api/views/${IL_COOK_WEBSITES_DATASET}.json`;
export const IL_COOK_WEBSITES_RESOURCE_URL =
  `https://datacatalog.cookcountyil.gov/resource/${IL_COOK_WEBSITES_DATASET}.json` +
  '?$select=municipality,url&$order=municipality&$limit=500';

export const IL_COOK_WEBSITES: DirectorySource = {
  key: 'il-cook-municipal-websites',
  state: 'IL',
  name: 'Cook County Municipalities with City Hall Addresses and URLs',
  publisher: 'Cook County Bureau of Economic Development',
  url: IL_COOK_WEBSITES_RESOURCE_URL,
  hosts: ['datacatalog.cookcountyil.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.cookcountyil.gov/terms-use',
    sentence: 'The dataset metadata specifies licenseId PUBLIC_DOMAIN.',
    readOn: '2026-12-21',
  },
  fields: ['unitSite', 'asOf'],
  notes:
    'Public Domain Socrata dataset of official municipal websites across Cook County, Illinois. Requests only municipality and url columns; street addresses and coordinates are never requested.',
};

const MAX_BYTES = 2_000_000;

const MetadataSchema = z.object({
  id: z.literal(IL_COOK_WEBSITES_DATASET),
  licenseId: z.literal('PUBLIC_DOMAIN'),
  rowsUpdatedAt: z.number().int().positive(),
});

const UrlFieldSchema = z.union([z.string(), z.object({ url: z.string() })]).nullish();

const RawRowSchema = z.object({
  municipality: z.string().optional(),
  url: UrlFieldSchema,
});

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
  'bit.ly',
  'tinyurl.com',
  'goo.gl',
  't.co',
  'cookcountyil.gov',
  'illinois.gov',
  'usa.gov',
]);

const GENERIC_PLACE_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'village',
  'county',
  'north',
  'south',
  'east',
  'west',
  'park',
  'lake',
  'hills',
  'heights',
  'grove',
  'woods',
  'ridge',
  'view',
  'forest',
  'river',
  'creek',
  'meadows',
  'acres',
  'estates',
  'point',
  'center',
  'harbor',
  'beach',
  'cook',
  'illinois',
]);

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

const MUNICIPALITY_SPELLING_FIXES: Readonly<Record<string, string>> = Object.freeze({
  'evergreeen park': 'Evergreen Park',
});

/** Normalizes known source spelling typos in the Cook County municipal dataset. */
export function normalizeCookMunicipalityName(raw: string): string {
  const cleaned = words(raw);
  return MUNICIPALITY_SPELLING_FIXES[cleaned.toLowerCase()] ?? cleaned;
}

/**
 * Normalizes and validates a Cook County municipal website URL: converts to https via
 * `officialUrl`, rejects third-party social/aggregator/county-portal hosts, and requires either
 * a `.gov`/`.us` host or a hostname carrying the municipality name, prefix, or official acronym.
 */
export function officialCookMunicipalUrl(
  raw: string | null | undefined,
  municipality: string,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  if (/\.(?:gov|us)$/u.test(host)) return url;
  const hostLetters = host.replace(/[^a-z]/gu, '');
  const fullLetters = municipality.toLowerCase().replace(/[^a-z]/gu, '');
  if (fullLetters.length >= 4 && hostLetters.includes(fullLetters)) return url;
  const strippedKind = municipality
    .toLowerCase()
    .replace(/\s+(?:city|town|village)$/u, '')
    .replace(/[^a-z]/gu, '');
  if (strippedKind.length >= 4 && hostLetters.includes(strippedKind)) return url;
  const tokens = municipality
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4 && !GENERIC_PLACE_WORDS.has(token));
  if (tokens.some((token) => hostLetters.includes(token))) return url;
  const allTokens = municipality
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 2);
  if (allTokens.length >= 2 && hostLetters.includes(allTokens.join(''))) return url;
  // Official Cook County municipal acronym domains (e.g. `vah.com`, `vbg.org`, `hpil.org`,
  // `cityrm.org`, `vok.org`).
  const labels = host.split('.');
  const sld = labels.length >= 2 ? (labels[labels.length - 2] ?? '') : '';
  const tld = labels[labels.length - 1] ?? '';
  const initials = allTokens.map((t) => t[0] ?? '').join('');
  if (allTokens.length >= 2 && initials.length >= 2) {
    if (
      sld === `v${initials}` ||
      sld === `vo${initials}` ||
      sld === `${initials}il` ||
      sld === `city${initials}`
    ) {
      return url;
    }
  }
  if (allTokens.length === 1 && initials.length === 1 && tld === 'org' && sld === `vo${initials}`) {
    return url;
  }
  return null;
}

function rawUrlOf(field: z.infer<typeof UrlFieldSchema>): string | null {
  if (field === null || field === undefined) return null;
  return typeof field === 'string' ? field : field.url;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const IsoDateSchema = z.iso.date();

/**
 * Parses Cook County Open Data `ybvh-5bzv` JSON rows into unit-level `DirectoryRow` entries.
 * Returns null on invalid payload structure or invalid dates.
 */
export function parseCookMunicipalWebsites(
  json: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly asOf: string | null },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (source.asOf !== null && !IsoDateSchema.safeParse(source.asOf).success) return null;
  if (!Array.isArray(json)) return null;

  const byKey = new Map<string, { name: string; rawUrl: string; site: string }>();
  const unread: string[] = [];

  for (const item of json) {
    const parsed = RawRowSchema.safeParse(item);
    if (!parsed.success) return null;
    const rawMunicipality = words(parsed.data.municipality ?? '');
    const name = normalizeCookMunicipalityName(rawMunicipality);
    if (name === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(name)) {
      if (name !== '') unread.push(`invalid_name:${name}`);
      continue;
    }
    const rawUrl = rawUrlOf(parsed.data.url);
    if (rawUrl === null || words(rawUrl) === '') continue;
    const normalizedRaw = officialUrl(rawUrl);
    if (normalizedRaw !== null && isBlockedHost(new URL(normalizedRaw).hostname.toLowerCase())) {
      // Deliberately skip third-party aggregator/directory links (e.g. yellowpages.com).
      continue;
    }
    const site = officialCookMunicipalUrl(rawUrl, name);
    if (site === null) {
      unread.push(`${name} | ${words(rawUrl)}`);
      continue;
    }
    const key = name.toLowerCase();
    if (byKey.has(key)) continue;
    byKey.set(key, { name, rawUrl: words(rawUrl), site });
  }

  const rows = [...byKey.values()]
    .sort((a, b) => byteOrder(a.name.toLowerCase(), b.name.toLowerCase()))
    .map((entry) =>
      directoryRow({
        directory: IL_COOK_WEBSITES.key,
        unit: { state: 'IL', name: entry.name, kind: 'city', county: 'Cook' },
        unitSite: entry.site,
        sourceUrl: source.sourceUrl,
        quote: `${entry.name} | ${entry.rawUrl}`,
        readOn: source.readOn,
        asOf: source.asOf,
      }),
    );

  return { rows, unread };
}

/** Reads Cook County municipal websites metadata and resource rows through the fetcher. */
export async function readCookMunicipalWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_COOK_WEBSITES.key;
  const format = { kind: 'format', directory, url: IL_COOK_WEBSITES_SOURCE_PAGE } as const;

  const metaFile = await fetchBody(ctx, IL_COOK_WEBSITES_METADATA_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IL',
  });
  if (metaFile.kind !== 'ok') return readFailure(directory, metaFile);

  let asOf: string;
  try {
    const meta = MetadataSchema.parse(JSON.parse(new TextDecoder().decode(metaFile.bytes)));
    asOf = new Date(meta.rowsUpdatedAt * 1000).toISOString().slice(0, 10);
  } catch {
    return format;
  }

  const dataFile = await fetchBody(ctx, IL_COOK_WEBSITES_RESOURCE_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IL',
  });
  if (dataFile.kind !== 'ok') return readFailure(directory, dataFile);

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(dataFile.bytes));
  } catch {
    return format;
  }

  const parsed = parseCookMunicipalWebsites(json, {
    sourceUrl: IL_COOK_WEBSITES_SOURCE_PAGE,
    readOn: ctx.today,
    asOf,
  });
  if (parsed === null || parsed.rows.length === 0) return format;

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
