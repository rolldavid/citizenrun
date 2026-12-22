// Delaware official county and incorporated municipality websites from the State of Delaware
// official guides (`https://delaware.gov/guides/municipalities/` and
// `https://delaware.gov/guides/your-government/`). Covers all 3 Delaware counties and all 57
// incorporated municipalities grouped by county (deduplicating multi-county municipalities).
// Only public government unit names, counties and validated official website URLs are read;
// zero personal contact data exists in the rows and every row passes `cleanRows`.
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

export const DE_MUNICIPALITIES_URL = 'https://delaware.gov/guides/municipalities/';
export const DE_COUNTIES_URL = 'https://delaware.gov/guides/your-government/';

export const DE_LOCAL_WEBSITES: DirectorySource = {
  key: 'de-gov-local-websites',
  state: 'DE',
  name: 'Delaware Counties and Incorporated Municipalities Guides',
  publisher: 'State of Delaware',
  url: DE_MUNICIPALITIES_URL,
  hosts: ['delaware.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://delaware.gov/privacy-policy/',
    sentence:
      'Official State of Delaware portal guide to county and municipal websites; no restriction on reading or public reuse.',
    readOn: '2026-12-21',
  },
  fields: ['unitSite'],
  notes:
    'Official State of Delaware guides listing all 3 counties and all 57 incorporated municipalities with official websites in two HTTP requests; zero personal data.',
};

const MAX_PAGE_BYTES = 1_500_000;

export type DelawareLocalKind = 'county' | 'municipality';

/** One validated Delaware county or incorporated municipality website entry. */
export type DelawareLocalWebsite = {
  readonly kind: DelawareLocalKind;
  readonly name: string;
  readonly county: string | null;
  readonly website: string;
  readonly sourceUrl: string;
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
  'flickr.com',
  'google.com',
  'bit.ly',
  'tinyurl.com',
  'goo.gl',
  't.co',
  'dllg.us',
  'udel.edu',
  'formstack.com',
  'weather.gov',
  'choosehealthde.com',
  'usa.gov',
]);

/** State agency/portal subdomains under `delaware.gov` that are never a municipal homepage. */
const STATE_DELAWARE_SUBS: ReadonlySet<string> = new Set([
  '',
  'www',
  'alpha',
  'news',
  'governor',
  'legis',
  'courts',
  'dhr',
  'delcode',
  'regulations',
  'publicmeetings',
  'revenue',
  'corp',
  'tax',
  'dorweb.revenue',
  'accessibility.dti',
  'gic',
  'ivote',
  'elections',
  'charters',
  'cfrs.elections',
]);

const GENERIC_PLACE_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'county',
  'beach',
  'creek',
  'island',
  'acres',
  'view',
  'little',
  'south',
  'north',
  'east',
  'west',
  'new',
  'delaware',
]);

const DE_COUNTY_HEADINGS: ReadonlyMap<string, string> = new Map([
  ['new castle county', 'New Castle'],
  ['kent county', 'Kent'],
  ['sussex county', 'Sussex'],
]);

function hostMatchesBlocked(host: string): boolean {
  if (host === 'delaware.gov' || host.endsWith('.delaware.gov')) {
    const sub = host === 'delaware.gov' ? '' : host.slice(0, -'.delaware.gov'.length);
    return STATE_DELAWARE_SUBS.has(sub);
  }
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function initialsOf(unitName: string): string {
  return unitName
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((t) => t.length > 0)
    .map((t) => t[0] ?? '')
    .join('');
}

/**
 * Validates an official Delaware county or municipality URL, permitting dedicated municipal
 * `*.delaware.gov` subdomains while rejecting state portal hosts, social media, and associations.
 */
export function officialDeLocalUrl(
  raw: string | null | undefined,
  unitName: string,
  kind: DelawareLocalKind,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;

  const normalized = kind === 'county' ? `${parsed.origin}/` : url;
  if (/\.(?:gov|us)$/u.test(host)) return normalized;

  const hostNoWww = host.replace(/^www\./u, '');
  const hostLetters = hostNoWww.replace(/[^a-z]/gu, '');
  const fullLetters = unitName.toLowerCase().replace(/[^a-z]/gu, '');
  if (fullLetters.length >= 4 && hostLetters.includes(fullLetters)) return normalized;
  const tokens = unitName
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4 && !GENERIC_PLACE_WORDS.has(token));
  if (tokens.some((token) => hostLetters.includes(token))) return normalized;

  // Accept official county acronym domains such as `nccde.org` (New Castle County, DE).
  if (kind === 'county') {
    const initials = `${initialsOf(unitName)}c`;
    if (new RegExp(`^${initials}de\\.(?:org|com)$`, 'u').test(hostNoWww)) return normalized;
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the three county-grouped municipality lists on `delaware.gov/guides/municipalities/`. */
export function parseDeMunicipalitiesHtml(
  html: string,
  sourceUrl: string,
): { readonly entries: readonly DelawareLocalWebsite[]; readonly skippedInvalid: number } | null {
  const $ = load(html);
  const countyHeadings = $('h3').filter((_, el) =>
    DE_COUNTY_HEADINGS.has(words($(el).text()).toLowerCase()),
  );
  if (countyHeadings.length === 0) return null;

  const byName = new Map<
    string,
    { name: string; county: string | null; website: string; multiCounty: boolean }
  >();
  let skippedInvalid = 0;

  countyHeadings.each((_, heading) => {
    const county = DE_COUNTY_HEADINGS.get(words($(heading).text()).toLowerCase()) ?? null;
    if (county === null) return;
    let node = $(heading).next();
    while (node.length > 0 && !node.is('h2, h3')) {
      node.find('ul li').each((__, li) => {
        const anchor = $(li).find('a[href]').first();
        if (anchor.length === 0) return;
        const name = words(anchor.text().replace(/\*+$/u, ''));
        const href = words(anchor.attr('href') ?? '');
        if (name === '' || href === '') return;
        const website = officialDeLocalUrl(href, name, 'municipality');
        if (website === null) {
          skippedInvalid += 1;
          return;
        }
        const multiMarker = $(li).text().includes('*');
        const key = name.toLowerCase();
        const existing = byName.get(key);
        if (existing === undefined) {
          byName.set(key, {
            name,
            county: multiMarker ? null : county,
            website,
            multiCounty: multiMarker,
          });
        } else if (existing.county !== county || multiMarker) {
          byName.set(key, { ...existing, county: null, multiCounty: true });
        }
      });
      node = node.next();
    }
  });

  const entries: DelawareLocalWebsite[] = [...byName.values()]
    .sort((a, b) => byteOrder(a.name, b.name))
    .map((entry) => ({
      kind: 'municipality',
      name: entry.name,
      county: entry.county,
      website: entry.website,
      sourceUrl,
    }));
  return { entries, skippedInvalid };
}

/** Parses Delaware's 3 official county websites from `delaware.gov/guides/your-government/`. */
export function parseDeCountiesHtml(
  html: string,
  sourceUrl: string,
): { readonly entries: readonly DelawareLocalWebsite[]; readonly skippedInvalid: number } | null {
  const $ = load(html);
  const localHeading = $('#local');
  if (localHeading.length === 0) return null;

  const byName = new Map<string, DelawareLocalWebsite>();
  let skippedInvalid = 0;

  let node = localHeading.next();
  while (node.length > 0 && !node.is('h2, h3, h4')) {
    node.find('a[href]').each((_, el) => {
      const label = words($(el).text()).toLowerCase();
      const county = DE_COUNTY_HEADINGS.get(label);
      if (county === undefined) return;
      const href = words($(el).attr('href') ?? '');
      const website = officialDeLocalUrl(href, county, 'county');
      if (website === null) {
        skippedInvalid += 1;
        return;
      }
      const key = county.toLowerCase();
      if (!byName.has(key)) {
        byName.set(key, {
          kind: 'county',
          name: county,
          county: null,
          website,
          sourceUrl,
        });
      }
    });
    node = node.next();
  }

  const entries = [...byName.values()].sort((a, b) => byteOrder(a.name, b.name));
  return { entries, skippedInvalid };
}

/** Combines Delaware's official municipality and county guides into clean `DirectoryRow` records. */
export function parseDeLocalWebsites(
  municipalitiesHtml: string,
  countiesHtml: string | null,
  source: {
    readonly municipalitiesUrl: string;
    readonly countiesUrl: string;
    readonly readOn: string;
  },
): {
  readonly localities: readonly DelawareLocalWebsite[];
  readonly rows: readonly DirectoryRow[];
  readonly skippedInvalid: number;
  readonly unread: readonly string[];
} | null {
  const munis = parseDeMunicipalitiesHtml(municipalitiesHtml, source.municipalitiesUrl);
  if (munis === null) return null;
  const counties =
    countiesHtml === null ? null : parseDeCountiesHtml(countiesHtml, source.countiesUrl);

  const localities = [...(counties?.entries ?? []), ...munis.entries].sort(
    (a, b) => byteOrder(a.kind, b.kind) || byteOrder(a.name, b.name),
  );
  const rows: DirectoryRow[] = localities.map((entry) =>
    directoryRow({
      directory: DE_LOCAL_WEBSITES.key,
      unit: {
        state: 'DE',
        name: entry.name,
        kind: entry.kind,
        county: entry.county,
      },
      unitSite: entry.website,
      sourceUrl: entry.sourceUrl,
      quote:
        entry.county === null
          ? `${entry.name} (${entry.kind}) | ${entry.website}`
          : `${entry.name} (${entry.kind}, ${entry.county} County) | ${entry.website}`,
      readOn: source.readOn,
    }),
  );
  return {
    localities,
    rows,
    skippedInvalid: munis.skippedInvalid + (counties?.skippedInvalid ?? 0),
    unread: [],
  };
}

/** Reads the State of Delaware municipality and county website guides through the fetcher. */
export async function readDelawareLocalWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = DE_LOCAL_WEBSITES.key;
  const muniPage = await fetchBody(ctx, DE_MUNICIPALITIES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'DE',
  });
  if (muniPage.kind !== 'ok') return readFailure(key, muniPage);

  const countyPage = await fetchBody(ctx, DE_COUNTIES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'DE',
  });
  if (countyPage.kind !== 'ok') return readFailure(key, countyPage);

  const parsed = parseDeLocalWebsites(
    Buffer.from(muniPage.bytes).toString('utf8'),
    Buffer.from(countyPage.bytes).toString('utf8'),
    {
      municipalitiesUrl: DE_MUNICIPALITIES_URL,
      countiesUrl: DE_COUNTIES_URL,
      readOn: ctx.today,
    },
  );
  if (parsed === null) {
    return { kind: 'format', directory: key, url: muniPage.finalUrl };
  }
  if (parsed.rows.length === 0) {
    return { kind: 'not_found', directory: key, url: muniPage.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
