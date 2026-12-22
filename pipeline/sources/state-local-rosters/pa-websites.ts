// Official Pennsylvania county government websites from the Commonwealth of Pennsylvania's County
// Election Officials directory
// (`https://www.pa.gov/agencies/vote/contact-us/contact-your-election-officials`).
//
// Only the county name and validated official county website URL are read from each county
// accordion item; election director names, street addresses, phone numbers, and email addresses
// are ignored at parse and every output row passes `cleanRows`.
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

export const PA_COUNTY_WEBSITES_URL =
  'https://www.pa.gov/agencies/vote/contact-us/contact-your-election-officials';

export const PA_COUNTY_WEBSITES: DirectorySource = {
  key: 'pa-gov-county-websites',
  state: 'PA',
  name: 'Commonwealth of Pennsylvania County Election Officials Directory (County Websites)',
  publisher: 'Commonwealth of Pennsylvania',
  url: PA_COUNTY_WEBSITES_URL,
  hosts: ['www.pa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.pa.gov/privacy-policy',
    sentence:
      'The Commonwealth of Pennsylvania Privacy Policy places no restriction on automated access or reuse of public county website listings.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite', 'officePage'],
  notes:
    'Single-page PA.gov directory covering all 67 Pennsylvania counties; extracts validated official county websites and election office pages while dropping all staff names, addresses, phones, and emails at parse.',
};

const MAX_PAGE_BYTES = 2_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'pa.gov',
  'pennsylvania.gov',
  'vote.pa.gov',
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
  'sites.google.com',
  'bit.ly',
  'tinyurl.com',
]);

const COUNTY_LABEL_RE = /^([A-Z][A-Za-z.' -]{1,35}) County$/u;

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
 * Validates an official Pennsylvania county website URL, returning both the root county origin
 * (`unitSite`) when the host is the county's primary domain and the specific linked page
 * (`officePage`). Dedicated single-purpose election subdomains (such as `vote.phila.gov`) are kept
 * on `officePage` only.
 */
export function officialPaCountyLinks(raw: string | null | undefined): {
  readonly unitSite: string | null;
  readonly officePage: string | null;
} {
  const url = officialUrl(raw);
  if (url === null) return { unitSite: null, officePage: null };
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return { unitSite: null, officePage: null };

  const root = `${parsed.origin}/`;
  const dedicatedElectionHost =
    /^(?:vote|votes|elections?)\./iu.test(host) ||
    /(?:votes|elections?)\.(?:gov|org|com|net|us)$/iu.test(host);

  return {
    unitSite: dedicatedElectionHost ? null : root,
    officePage: url,
  };
}

/** Parses the PA.gov County Election Officials accordion HTML into county website rows. */
export function parsePennsylvaniaCountyWebsites(html: string, readOn: string): DirectoryRead {
  const $ = load(html);
  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (const item of $('.cmp-accordion__item').toArray()) {
    const label = words($(item).find('.cmp-accordion__title').first().text());
    const match = COUNTY_LABEL_RE.exec(label);
    if (match === null) continue;

    const countyName = `${match[1] ?? ''} County`;
    if (seen.has(countyName)) continue;

    const panel = $(item).find('.cmp-accordion__panel').first();
    const candidates: { readonly unitSite: string | null; readonly officePage: string | null }[] =
      [];

    for (const a of panel.find('a[href]').toArray()) {
      const href = words($(a).attr('href') ?? '');
      if (href === '' || href.startsWith('#') || /^mailto:|^tel:/iu.test(href)) continue;
      const links = officialPaCountyLinks(href);
      if (links.unitSite !== null || links.officePage !== null) {
        candidates.push(links);
      }
    }

    const best =
      candidates.find((c) => c.unitSite !== null) ??
      candidates.find((c) => c.officePage !== null) ??
      null;
    if (best === null) {
      unread += 1;
      continue;
    }

    seen.add(countyName);
    const displayUrl = best.unitSite ?? best.officePage ?? '';
    rawRows.push(
      directoryRow({
        directory: PA_COUNTY_WEBSITES.key,
        unit: { state: 'PA', name: countyName, kind: 'county', county: null },
        unitSite: best.unitSite,
        officePage: best.officePage,
        sourceUrl: PA_COUNTY_WEBSITES_URL,
        quote: `${countyName} — ${displayUrl}`,
        readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: PA_COUNTY_WEBSITES.key, url: PA_COUNTY_WEBSITES_URL };
  }

  return {
    kind: 'ok',
    directory: PA_COUNTY_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the PA.gov County Election Officials directory through the fetcher. */
export async function readPennsylvaniaCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, PA_COUNTY_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'PA',
  });
  if (res.kind !== 'ok') return readFailure(PA_COUNTY_WEBSITES.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parsePennsylvaniaCountyWebsites(html, ctx.today);
}
