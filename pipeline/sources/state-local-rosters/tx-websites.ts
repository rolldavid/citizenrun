// Texas Secretary of State: County Official Websites from the Election Officials, Voter
// Registrars, and Office Holders directory. Reads the six paginated pages for the Voter
// Registration Official view (covering all 254 Texas counties) strictly for each county's
// official website link, normalizing department subpages to the county's root origin for
// governing-body site discovery while retaining the county elections subpage as `officePage`.
// Never reads officer names, phones, emails or street addresses.
import { load } from 'cheerio';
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

export const TX_SOS_DIRECTORY_BASE =
  'https://www.sos.texas.gov/elections/election-officials-and-officeholders';

export const TX_SOS_COUNTY_WEBSITE_PAGES = [0, 1, 2, 3, 4, 5] as const;

export function txCountyWebsitePageUrl(page: number): string {
  return `${TX_SOS_DIRECTORY_BASE}?role=Voter%20registration%20official&page=${String(page)}`;
}

export const TX_SOS_COUNTY_WEBSITES: DirectorySource = {
  key: 'tx-sos-county-websites',
  state: 'TX',
  name: 'Texas Secretary of State County Official Websites Directory',
  publisher: 'Texas Secretary of State',
  url: txCountyWebsitePageUrl(0),
  hosts: ['www.sos.texas.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.texas.gov/policies/disclaimer',
    sentence:
      'The SOS provides such pointer and linking functions solely as a service to the Site Visitor.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite', 'officePage'],
  notes:
    'Reads all six paginated pages of the Texas Secretary of State county directory strictly for county official website links (normalizing subpages to root origins for unitSite); never reads officer names or contact fields.',
};

const PAGE_MAX_BYTES = 2_000_000;
const COUNTY_PATTERN = /^([A-Za-z .'-]+?)\s+County$/u;

const EXCLUDED_HOSTS = new Set([
  'sos.texas.gov',
  'www.sos.texas.gov',
  'sos.state.tx.us',
  'www.sos.state.tx.us',
  'votetexas.gov',
  'www.votetexas.gov',
  'texas.gov',
  'www.texas.gov',
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'twitter.com',
  'www.twitter.com',
  'x.com',
  'www.x.com',
  'instagram.com',
  'www.instagram.com',
  'youtube.com',
  'www.youtube.com',
  'linkedin.com',
  'www.linkedin.com',
  'surveymonkey.com',
  'www.surveymonkey.com',
]);

function isExcludedHost(url: string): boolean {
  try {
    return EXCLUDED_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return true;
  }
}

/** Normalizes a Texas county department/elections URL to its root origin (`https://<host>/`). */
export function rootCountyOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.hostname.toLowerCase()}/`;
  } catch {
    return null;
  }
}

/**
 * Parses one paginated Texas Secretary of State directory page into county website DirectoryRows.
 * Returns null if the page does not match the expected directory heading or card layout.
 */
export function parseTxCountyWebsitesPage(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: DirectoryRow[]; readonly unread: string[] } | null {
  const $ = load(html);
  const heading = words($('h1').first().text());
  if (heading !== 'Election Officials, Voter Registrars, and Office Holders') return null;

  const cards = $('.election-official-page > .card');
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  cards.each((_, el) => {
    const card = $(el);
    const rawCounty = words(card.children('h3.official-county').text());
    const countyMatch = COUNTY_PATTERN.exec(rawCounty);
    if (countyMatch === null) return;
    const countyName = words(countyMatch[1] ?? '');
    if (countyName === '') return;

    const websiteAnchor = card
      .find('a[href]')
      .filter((__, a) => /website/iu.test(words($(a).text())))
      .first();
    const rawHref = words(websiteAnchor.attr('href') ?? '');
    if (rawHref === '') return;

    const safeHref = officialUrl(rawHref);
    if (safeHref === null) {
      unread.push(`${rawCounty} -> ${rawHref}`);
      return;
    }
    if (isExcludedHost(safeHref)) return;

    const unitSite = rootCountyOrigin(safeHref);
    if (unitSite === null) {
      unread.push(`${rawCounty} -> ${rawHref}`);
      return;
    }

    const dedupeKey = countyName.toLowerCase();
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const officePage = safeHref !== unitSite ? safeHref : null;

    rows.push(
      directoryRow({
        directory: TX_SOS_COUNTY_WEBSITES.key,
        unit: { state: 'TX', name: countyName, kind: 'county', county: null },
        unitSite,
        officePage,
        sourceUrl: source.sourceUrl,
        quote: `${rawCounty} website -> ${rawHref}`,
        readOn: source.readOn,
      }),
    );
  });

  return { rows, unread };
}

/** Reads all six Texas SOS Voter Registration Official pages for Texas county official websites. */
export async function readTxCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = TX_SOS_COUNTY_WEBSITES.key;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const seenCounties = new Set<string>();
  let documents = 0;

  for (const pageNum of TX_SOS_COUNTY_WEBSITE_PAGES) {
    const url = txCountyWebsitePageUrl(pageNum);
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: PAGE_MAX_BYTES,
      state: 'TX',
    });
    if (page.kind !== 'ok') return readFailure(key, page);
    documents++;

    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseTxCountyWebsitesPage(html, {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) return { kind: 'format', directory: key, url: page.finalUrl };

    for (const row of parsed.rows) {
      const k = row.unit.name.toLowerCase();
      if (seenCounties.has(k)) continue;
      seenCounties.add(k);
      allRows.push(row);
    }
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    return { kind: 'not_found', directory: key, url: txCountyWebsitePageUrl(0) };
  }

  const clean = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
