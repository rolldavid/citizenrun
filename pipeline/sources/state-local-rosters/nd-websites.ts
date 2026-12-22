// North Dakota official city websites from the State of North Dakota portal
// (`https://www.nd.gov/government/local-government/city-website-list`). Lists incorporated
// North Dakota cities with their official municipal links in a single HTML directory page.
// Only public city names and validated official website URLs are read; social media pages and
// shared telecom/regional subpages are excluded and every row passes `cleanRows`.
import { load } from 'cheerio';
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

export const ND_CITY_WEBSITES_URL =
  'https://www.nd.gov/government/local-government/city-website-list';

export const ND_CITY_WEBSITES: DirectorySource = {
  key: 'nd-gov-city-websites',
  state: 'ND',
  name: 'North Dakota City Website List',
  publisher: 'State of North Dakota',
  url: ND_CITY_WEBSITES_URL,
  hosts: ['www.nd.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nd.gov/disclaimer',
    sentence:
      'Visitors do not have to provide personally identifiable information to visit or download information from State of North Dakota web sites.',
    readOn: '2026-12-21',
  },
  fields: ['unitSite'],
  notes:
    'Official State of North Dakota directory of city websites read in one HTTP request with strict official-host validation; zero personal data.',
};

const MAX_PAGE_BYTES = 1_500_000;

/** One validated North Dakota city website entry. */
export type NdCityWebsite = {
  readonly name: string;
  readonly website: string;
};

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
  'google.com',
  'bit.ly',
  'tinyurl.com',
  'goo.gl',
  't.co',
  'ndlc.org',
  'ndaco.org',
  'tradecorridor.com',
  'wrtc.com',
  'usa.gov',
]);

const STATE_PORTAL_SUBS: ReadonlySet<string> = new Set(['', 'www', 'apps', 'vip', 'legis']);

const GENERIC_PLACE_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'north',
  'south',
  'east',
  'west',
  'new',
  'fort',
  'lake',
  'river',
  'park',
  'valley',
  'hills',
  'tower',
  'turtle',
  'grand',
  'forks',
  'center',
  'nd',
]);

function hostMatchesBlocked(host: string): boolean {
  if (host === 'nd.gov' || host.endsWith('.nd.gov')) {
    const sub = host === 'nd.gov' ? '' : host.slice(0, -'.nd.gov'.length);
    return STATE_PORTAL_SUBS.has(sub);
  }
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/**
 * Validates an official North Dakota city URL: normalizes to https via `officialUrl`, rejects
 * social media, state portals and shared commercial/telecom community hosts, and requires either
 * a `.gov`/`.us` host or a domain matching the city's name (or a distinctive >=4-letter token).
 */
export function officialNdCityUrl(raw: string | null | undefined, cityName: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;
  if (/\.(?:gov|us)$/u.test(host)) return url;

  const hostLetters = host.replace(/^www\./u, '').replace(/[^a-z]/gu, '');
  const fullLetters = cityName.toLowerCase().replace(/[^a-z]/gu, '');
  if (fullLetters.length >= 4 && hostLetters.includes(fullLetters)) return url;
  if (
    fullLetters.length === 3 &&
    (hostLetters.includes(`${fullLetters}nd`) || hostLetters.includes(`cityof${fullLetters}`))
  ) {
    return url;
  }
  const tokens = cityName
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4 && !GENERIC_PLACE_WORDS.has(token));
  if (tokens.some((token) => hostLetters.includes(token))) return url;
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses `https://www.nd.gov/government/local-government/city-website-list` HTML into validated
 * North Dakota city website rows. Returns `null` when the main article list is absent.
 */
export function parseNdCityWebsites(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly cities: readonly NdCityWebsite[];
  readonly rows: readonly DirectoryRow[];
  readonly skippedInvalid: number;
  readonly unread: readonly string[];
} | null {
  const $ = load(html);
  const article = $('article').first();
  if (article.length === 0) return null;

  const listLinks = article.find('.field--name-field-wysiwyg-text ul li a[href]');
  const anchors = listLinks.length > 0 ? listLinks : article.find('ul li a[href]');
  if (anchors.length === 0) return null;

  const byName = new Map<string, NdCityWebsite>();
  let skippedInvalid = 0;

  anchors.each((_, el) => {
    const name = words($(el).text());
    const href = words($(el).attr('href') ?? '');
    if (name === '' || href === '') return;
    const website = officialNdCityUrl(href, name);
    if (website === null) {
      skippedInvalid += 1;
      return;
    }
    const key = name.toLowerCase();
    if (!byName.has(key)) {
      byName.set(key, { name, website });
    }
  });

  const cities = [...byName.values()].sort((a, b) => byteOrder(a.name, b.name));
  const rows: DirectoryRow[] = cities.map((city) =>
    directoryRow({
      directory: ND_CITY_WEBSITES.key,
      unit: {
        state: 'ND',
        name: city.name,
        kind: 'city',
        county: null,
      },
      unitSite: city.website,
      sourceUrl: source.sourceUrl,
      quote: `${city.name} (city) | ${city.website}`,
      readOn: source.readOn,
    }),
  );
  return { cities, rows, skippedInvalid, unread: [] };
}

/** Reads the State of North Dakota city website list through the fetcher. */
export async function readNorthDakotaCityWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = ND_CITY_WEBSITES.key;
  const page = await fetchBody(ctx, ND_CITY_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'ND',
  });
  if (page.kind !== 'ok') return readFailure(key, page);
  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseNdCityWebsites(html, {
    sourceUrl: ND_CITY_WEBSITES_URL,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: key, url: page.finalUrl };
  }
  if (parsed.rows.length === 0) {
    return { kind: 'not_found', directory: key, url: page.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
