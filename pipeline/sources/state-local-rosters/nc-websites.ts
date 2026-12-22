// North Carolina official county government websites from the State of North Carolina portal
// (`https://www.nc.gov/your-government/county-government-websites`).
//
// Covers all 100 North Carolina counties in a single HTTP request. Only public county names and
// validated official website URLs are read; zero personal contact data exists in the rows and
// every output row passes `cleanRows`.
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

export const NC_COUNTY_WEBSITES_URL =
  'https://www.nc.gov/your-government/county-government-websites';

export const NC_COUNTY_WEBSITES: DirectorySource = {
  key: 'nc-gov-county-websites',
  state: 'NC',
  name: 'North Carolina County Government Websites Directory',
  publisher: 'State of North Carolina',
  url: NC_COUNTY_WEBSITES_URL,
  hosts: ['www.nc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nc.gov/disclaimer-terms-use',
    sentence:
      'The State of North Carolina grants permission to copy and distribute non-image files, documents, and information for non-commercial use without alteration and with source attribution.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page NC.gov directory of all 100 North Carolina county government websites in one HTTP request; validates official hosts and normalizes URLs to root origins with zero personal data.',
};

const MAX_PAGE_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'nc.gov',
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
  'google.com',
  'bit.ly',
  'tinyurl.com',
  'ncacc.org',
]);

const GENERIC_WORDS: ReadonlySet<string> = new Set([
  'county',
  'north',
  'carolina',
  'new',
  'hanover',
]);

const COUNTY_LABEL_RE = /^([A-Z][A-Za-z. -]{1,35}) County$/u;

function hostMatchesBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Validates an official North Carolina county website URL, rejecting social media, state portal
 * pages, and unrelated domains while normalizing to the root origin.
 */
export function officialNcCountyUrl(
  raw: string | null | undefined,
  countyName: string,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;

  const normalized = `${parsed.origin}/`;
  if (/\.(?:gov|us)$/u.test(host)) return normalized;

  const hostNoWww = host.replace(/^www\./u, '');
  const hostLetters = hostNoWww.replace(/[^a-z]/gu, '');
  const base = countyName.replace(/\s+county$/iu, '').toLowerCase();
  const fullLetters = base.replace(/[^a-z]/gu, '');
  if (fullLetters.length >= 3 && hostLetters.includes(fullLetters)) return normalized;

  const tokens = base
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4 && !GENERIC_WORDS.has(token));
  if (tokens.some((token) => hostLetters.includes(token))) return normalized;

  // Accept official NC county acronym/abbreviation domains such as `nhcgov.com` and `washconc.org`.
  const initials = base
    .split(/[^a-z]+/u)
    .filter((t) => t.length > 0)
    .map((t) => t[0] ?? '')
    .join('');
  if (initials.length >= 2 && new RegExp(`^${initials}cgov\\.(?:com|org)$`, 'u').test(hostNoWww)) {
    return normalized;
  }
  if (
    fullLetters.length >= 4 &&
    new RegExp(`^${fullLetters.slice(0, 4)}conc\\.(?:org|com)$`, 'u').test(hostNoWww)
  ) {
    return normalized;
  }

  return null;
}

/** Parses the NC.gov County Government Websites directory HTML into county website rows. */
export function parseNorthCarolinaCountyWebsites(html: string, readOn: string): DirectoryRead {
  const $ = load(html);
  const scope = $('main').length > 0 ? $('main') : $('body');
  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (const el of scope.find('a[href]').toArray()) {
    const label = words($(el).text());
    const match = COUNTY_LABEL_RE.exec(label);
    if (match === null) continue;
    const countyName = `${match[1] ?? ''} County`;
    if (seen.has(countyName)) continue;

    const href = $(el).attr('href');
    const site = officialNcCountyUrl(href, countyName);
    if (site === null) {
      unread += 1;
      continue;
    }

    seen.add(countyName);
    rawRows.push(
      directoryRow({
        directory: NC_COUNTY_WEBSITES.key,
        unit: { state: 'NC', name: countyName, kind: 'county', county: null },
        unitSite: site,
        sourceUrl: NC_COUNTY_WEBSITES_URL,
        quote: `${countyName} — ${site}`,
        readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: NC_COUNTY_WEBSITES.key, url: NC_COUNTY_WEBSITES_URL };
  }

  return {
    kind: 'ok',
    directory: NC_COUNTY_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the NC.gov County Government Websites directory through the fetcher. */
export async function readNorthCarolinaCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, NC_COUNTY_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'NC',
  });
  if (res.kind !== 'ok') return readFailure(NC_COUNTY_WEBSITES.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parseNorthCarolinaCountyWebsites(html, ctx.today);
}
