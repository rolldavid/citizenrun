// Official Kentucky county government websites from the Kentucky Department for Local Government
// County List (`https://dlg.ky.gov/counties/Pages/county-list.aspx`).
//
// Only the county name and validated official county government website root origin are read;
// tourism-only domains, chambers of commerce, dedicated single-office domains, and social media
// links are rejected, and every output row passes `cleanRows`.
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

export const KY_COUNTY_WEBSITES_URL = 'https://dlg.ky.gov/counties/Pages/county-list.aspx';

export const KY_COUNTY_WEBSITES: DirectorySource = {
  key: 'ky-dlg-county-websites',
  state: 'KY',
  name: 'Kentucky Department for Local Government County List',
  publisher: 'Kentucky Department for Local Government',
  url: KY_COUNTY_WEBSITES_URL,
  hosts: ['dlg.ky.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://kentucky.gov/policies/Pages/disclaimer.aspx',
    sentence:
      'The Commonwealth of Kentucky disclaimer places no restriction on automated access or reuse of public county directory links.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page official Kentucky DLG directory listing Kentucky county government websites in one HTTP request; validates official county hosts, excludes tourism and chamber domains, and normalizes URLs to root origins with zero personal data.',
};

const MAX_PAGE_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'dlg.ky.gov',
  'kentucky.gov',
  'kydlgweb.ky.gov',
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
]);

const NON_OFFICIAL_HOST_RE = /(?:chamber|tourism|^visit|^explore|countyclerk\.)/iu;

const COUNTY_LABEL_RE = /^([A-Z][A-Za-z.' -]{1,35}) County$/u;

function hostMatchesBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function stripInvisible(raw: string): string {
  return words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, ''));
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Validates an official Kentucky county government website URL, rejecting state portal pages,
 * social media, chamber/tourism domains, and dedicated clerk-only domains while normalizing to the
 * root origin.
 */
export function officialKyCountyUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;

  const hostNoWww = host.replace(/^www\./u, '');
  if (NON_OFFICIAL_HOST_RE.test(hostNoWww)) return null;
  if (hostNoWww === 'ky.gov') return null;

  return `${parsed.origin}/`;
}

/** Parses the Kentucky DLG County List HTML page into county website rows. */
export function parseKentuckyCountyWebsites(html: string, readOn: string): DirectoryRead {
  const $ = load(html);
  const scope = $('main').length > 0 ? $('main') : $('body');
  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (const el of scope.find('a[href]').toArray()) {
    const label = stripInvisible($(el).text());
    const match = COUNTY_LABEL_RE.exec(label);
    if (match === null) continue;

    const countyName = `${match[1] ?? ''} County`;
    if (seen.has(countyName)) continue;

    const href = words($(el).attr('href') ?? '');
    if (href === '' || href.startsWith('/') || href.startsWith('#') || /^mailto:/iu.test(href)) {
      continue;
    }

    const site = officialKyCountyUrl(href);
    if (site === null) {
      unread += 1;
      continue;
    }

    seen.add(countyName);
    rawRows.push(
      directoryRow({
        directory: KY_COUNTY_WEBSITES.key,
        unit: { state: 'KY', name: countyName, kind: 'county', county: null },
        unitSite: site,
        sourceUrl: KY_COUNTY_WEBSITES_URL,
        quote: `${countyName} — ${site}`,
        readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: KY_COUNTY_WEBSITES.key, url: KY_COUNTY_WEBSITES_URL };
  }

  return {
    kind: 'ok',
    directory: KY_COUNTY_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the Kentucky DLG County List page through the fetcher. */
export async function readKentuckyCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, KY_COUNTY_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'KY',
  });
  if (res.kind !== 'ok') return readFailure(KY_COUNTY_WEBSITES.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parseKentuckyCountyWebsites(html, ctx.today);
}
