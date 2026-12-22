// Virginia: the Commonwealth of Virginia's Local Government directory on virginia.gov.
// One HTML page lists every Virginia county (type 1), independent city (type 2) and town (type 3)
// with its official website link. Non-local tourism fallback pages (virginia.org) are skipped so
// only local government hosts enter governing-body site discovery (B1). No personal contact data
// is read or retained (D-084).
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const VA_WEBSITES_URL = 'https://www.virginia.gov/local-government/';

export const VA_GOV_WEBSITES: DirectorySource = {
  key: 'va-gov-websites',
  state: 'VA',
  name: 'Local Government Directory',
  publisher: 'Commonwealth of Virginia',
  url: VA_WEBSITES_URL,
  hosts: ['www.virginia.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.virginia.gov/privacy-policy/',
    sentence:
      'Permission is granted to website visitors to make fair use of the contents, as per http://www.copyright.gov/fls/fl102.html.',
    readOn: '2026-12-21',
  },
  fields: ['unitSite'],
  notes:
    'Single-page statewide directory of all 95 counties, 38 independent cities and 190 towns with official web sites; excludes state tourism fallback pages (virginia.org).',
};

const PAGE_MAX_BYTES = 2_000_000;

const EXCLUDED_HOSTS = new Set([
  'virginia.org',
  'www.virginia.org',
  'virginia.gov',
  'www.virginia.gov',
]);

function isExcludedHost(url: string): boolean {
  try {
    return EXCLUDED_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return true;
  }
}

/** Converts a virginia.gov locality name and type code (`1` county, `2` city, `3` town) to a DirectoryUnit. */
export function parseVaLocality(rawName: string, rawType: string): DirectoryUnit | null {
  const name = words(rawName);
  const type = words(rawType);
  if (name === '') return null;

  switch (type) {
    case '1': {
      const clean = words(name.replace(/\s+County$/iu, ''));
      return clean === '' ? null : { state: 'VA', name: clean, kind: 'county', county: null };
    }
    case '2': {
      const clean = words(name.replace(/\s+City$/iu, ''));
      return clean === '' ? null : { state: 'VA', name: clean, kind: 'city', county: null };
    }
    case '3': {
      const clean = words(name.replace(/,\s*Town\s+of$/iu, '').replace(/\s+Town$/iu, ''));
      return clean === '' ? null : { state: 'VA', name: clean, kind: 'town', county: null };
    }
    default:
      return null;
  }
}

/** Parses the virginia.gov Local Government HTML page into site-candidate DirectoryRows. */
export function parseVaWebsites(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: DirectoryRow[]; readonly unread: string[] } {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('#js-vagov-list--locality li.va-block').each((_, element) => {
    const item = $(element);
    const anchor = item.find('a.va-block__link[href]').first();
    const rawName = words(item.find('.js-vagov-filter__data--name').first().text());
    const rawType = words(item.find('.js-vagov-filter__data--type').first().text());
    const href = words(anchor.attr('href') ?? '');
    if (rawName === '' || rawType === '') return;

    const unit = parseVaLocality(rawName, rawType);
    if (unit === null) {
      unread.push(`${rawName} (type ${rawType}) -> ${href}`);
      return;
    }

    const unitSite = officialUrl(href);
    if (unitSite === null) {
      if (href !== '') unread.push(`${rawName} -> ${href}`);
      return;
    }
    if (isExcludedHost(unitSite)) return;

    const dedupeKey = `${unit.name.toLowerCase()}|${unit.kind ?? ''}|${unitSite}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: VA_GOV_WEBSITES.key,
        unit,
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${rawName} -> ${href}`,
        readOn: source.readOn,
      }),
    );
  });

  return { rows, unread };
}

/** Reads the virginia.gov Local Government directory through the fetcher. */
export async function readVaWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = VA_GOV_WEBSITES.key;
  const page = await fetchBody(ctx, VA_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'VA',
  });
  if (page.kind !== 'ok') return readFailure(key, page);

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseVaWebsites(html, { sourceUrl: page.finalUrl, readOn: ctx.today });
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: page.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
