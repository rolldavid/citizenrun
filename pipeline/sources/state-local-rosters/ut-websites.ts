// Utah official county websites from the Utah Lieutenant Governor's Office Voter Information
// directory (`https://vote.utah.gov/county-clerk-contact-information/`).
//
// Covers all 29 Utah counties in a single HTTP request. Only the County and Website table columns
// are read; phone numbers, email addresses, and street/mailing addresses in the Contact and
// Location columns are ignored at parse and every output row passes `cleanRows`.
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

export const UT_COUNTY_WEBSITES_URL = 'https://vote.utah.gov/county-clerk-contact-information/';

export const UT_COUNTY_WEBSITES: DirectorySource = {
  key: 'ut-ltgov-county-websites',
  state: 'UT',
  name: 'Utah County Clerk and Elections Official Websites Directory',
  publisher: 'Office of the Lieutenant Governor of Utah',
  url: UT_COUNTY_WEBSITES_URL,
  hosts: ['vote.utah.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.utah.gov/support/disclaimer.html',
    sentence:
      'State of Utah terms allow viewing, copying, and distributing public web page information for personal or informational use without modification and place no restriction on automated access.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite', 'officePage'],
  notes:
    'Single-page Utah Voter Information table listing all 29 Utah counties and their official county websites in one HTTP request; phone, email, and address columns are never read or retained.',
};

const MAX_PAGE_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'vote.utah.gov',
  'utah.gov',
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
  'google.com',
  'bit.ly',
  'tinyurl.com',
]);

/** State agency subdomains under `utah.gov` that are not county websites. */
const STATE_UTAH_SUBS: ReadonlySet<string> = new Set([
  '',
  'www',
  'vote',
  'elections',
  'ltgovernor',
  'disclosures',
  'le',
  'tax',
  'stats',
  'auditor',
  'attorneygeneral',
  'governor',
  'courts',
]);

function hostMatchesBlocked(host: string): boolean {
  if (host === 'utah.gov' || host.endsWith('.utah.gov')) {
    const sub = host === 'utah.gov' ? '' : host.slice(0, -'.utah.gov'.length);
    return STATE_UTAH_SUBS.has(sub);
  }
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[A-Z][A-Za-z. -]{1,30}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Validates an official Utah county website URL, normalizing main county portals to their root
 * origin (`unitSite`) while keeping dedicated elections/vote portals on `officePage` only.
 */
export function officialUtCountyLinks(
  raw: string | null | undefined,
  countyName: string,
): { readonly unitSite: string | null; readonly officePage: string | null } {
  const url = officialUrl(raw);
  if (url === null) return { unitSite: null, officePage: null };
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return { unitSite: null, officePage: null };

  // Require either a .gov/.us domain, a host naming the county, or an official county acronym
  // domain (such as `slco.org` for Salt Lake County).
  if (!/\.(?:gov|us)$/u.test(host)) {
    const hostNoWww = host.replace(/^www\./u, '');
    const hostLetters = hostNoWww.replace(/[^a-z]/gu, '');
    const base = countyName.replace(/\s+county$/iu, '').toLowerCase();
    const countyLetters = base.replace(/[^a-z]/gu, '');
    const initials = base
      .split(/[^a-z]+/u)
      .filter((t) => t.length > 0)
      .map((t) => t[0] ?? '')
      .join('');
    const acronymMatch =
      initials.length >= 2 && new RegExp(`^${initials}co\\.(?:org|com)$`, 'u').test(hostNoWww);
    if (!acronymMatch && (countyLetters.length < 4 || !hostLetters.includes(countyLetters))) {
      return { unitSite: null, officePage: null };
    }
  }

  // Dedicated election subdomains/hosts (e.g., vote.utahcounty.gov, weberelections.gov) stay on
  // officePage so unitSite points only to general county homepages.
  const isElectionsHost =
    /^(?:vote|elections?|clerk)\./iu.test(host) ||
    /(?:elections|vote)\.(?:gov|org|com|us)$/iu.test(host);

  return {
    unitSite: isElectionsHost ? null : `${parsed.origin}/`,
    officePage: url,
  };
}

/** Parses the Utah Voter Information County Clerk Contact Information table. */
export function parseUtahCountyWebsites(html: string, readOn: string): DirectoryRead {
  const $ = load(html);
  const tables = $('table').toArray();
  const target = tables.find((table) => {
    const headers = $(table)
      .find('th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    return headers.includes('county') && headers.includes('website');
  });

  if (target === undefined) {
    return { kind: 'format', directory: UT_COUNTY_WEBSITES.key, url: UT_COUNTY_WEBSITES_URL };
  }

  const headerCells = $(target)
    .find('thead th, tr:first-child th')
    .toArray()
    .map((th) => words($(th).text()).toLowerCase());
  const countyCol = headerCells.indexOf('county');
  const websiteCol = headerCells.indexOf('website');
  if (countyCol < 0 || websiteCol < 0) {
    return { kind: 'format', directory: UT_COUNTY_WEBSITES.key, url: UT_COUNTY_WEBSITES_URL };
  }

  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (const tr of $(target).find('tbody tr, tr').toArray()) {
    const cells = $(tr).find('td').toArray();
    if (cells.length <= Math.max(countyCol, websiteCol)) continue;

    const countyName = normalizeCountyName($(cells[countyCol]).text());
    if (countyName === null) {
      unread += 1;
      continue;
    }
    if (seen.has(countyName)) continue;

    const href = $(cells[websiteCol]).find('a[href]').first().attr('href');
    const links = officialUtCountyLinks(href, countyName);
    if (links.unitSite === null && links.officePage === null) {
      unread += 1;
      continue;
    }

    seen.add(countyName);
    const quoteUrl = links.unitSite ?? links.officePage ?? '';
    rawRows.push(
      directoryRow({
        directory: UT_COUNTY_WEBSITES.key,
        unit: { state: 'UT', name: countyName, kind: 'county', county: null },
        unitSite: links.unitSite,
        officePage: links.officePage,
        sourceUrl: UT_COUNTY_WEBSITES_URL,
        quote: `${countyName} — ${quoteUrl}`,
        readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: UT_COUNTY_WEBSITES.key, url: UT_COUNTY_WEBSITES_URL };
  }

  return {
    kind: 'ok',
    directory: UT_COUNTY_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the Utah County Clerk Contact Information page through the fetcher. */
export async function readUtahCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, UT_COUNTY_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'UT',
  });
  if (res.kind !== 'ok') return readFailure(UT_COUNTY_WEBSITES.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parseUtahCountyWebsites(html, ctx.today);
}
