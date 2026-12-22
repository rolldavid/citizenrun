// Connecticut: the State of Connecticut's Cities and Towns portal directory on portal.ct.gov.
// One HTML page lists all 169 Connecticut cities and towns with their official municipal websites.
// Feeds governing-body site discovery with zero personal contact data.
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

export const CT_WEBSITES_URL = 'https://portal.ct.gov/government/cities-and-towns';

export const CT_GOV_WEBSITES: DirectorySource = {
  key: 'ct-gov-municipal-websites',
  state: 'CT',
  name: 'Connecticut Cities and Towns Directory',
  publisher: 'State of Connecticut',
  url: CT_WEBSITES_URL,
  hosts: ['portal.ct.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://portal.ct.gov/Policies/Disclaimer',
    sentence:
      'The State of Connecticut is dedicated to the practice of democracy and strongly believes in the free exchange of ideas.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page official portal directory of all 169 Connecticut cities and towns with their municipal websites; excludes state portal and social-media links and retains zero personal data.',
};

const PAGE_MAX_BYTES = 2_000_000;

/** Connecticut's 19 consolidated cities (Census city units); all other listed units are towns. */
const CT_CONSOLIDATED_CITIES = new Set([
  'Ansonia',
  'Bridgeport',
  'Bristol',
  'Danbury',
  'Derby',
  'Hartford',
  'Meriden',
  'Middletown',
  'Milford',
  'New Britain',
  'New Haven',
  'New London',
  'Norwalk',
  'Norwich',
  'Shelton',
  'Stamford',
  'Torrington',
  'Waterbury',
  'West Haven',
]);

const EXCLUDED_HOSTS = new Set([
  'portal.ct.gov',
  'ct.gov',
  'www.ct.gov',
  'jud.ct.gov',
  'www.jud.ct.gov',
  'cga.ct.gov',
  'www.cga.ct.gov',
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
]);

function isExcludedHost(url: string): boolean {
  try {
    return EXCLUDED_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return true;
  }
}

/** Converts one portal.ct.gov Cities and Towns label into a Connecticut DirectoryUnit. */
export function parseCtWebsiteUnit(rawName: string): DirectoryUnit | null {
  const name = words(rawName);
  if (name === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(name)) return null;
  if (CT_CONSOLIDATED_CITIES.has(name)) {
    return { state: 'CT', name, kind: 'city', county: null };
  }
  return { state: 'CT', name, kind: 'town', county: null };
}

/** Parses the portal.ct.gov Cities and Towns HTML page into site-candidate DirectoryRows. */
export function parseCtWebsites(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: DirectoryRow[]; readonly unread: string[] } {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const anchors = $('div.results li > a[href]');
  anchors.each((_, element) => {
    const anchor = $(element);
    const rawName = words(anchor.text());
    const href = words(anchor.attr('href') ?? '');
    if (rawName === '' || href === '' || href.startsWith('#')) return;

    const unitSite = officialUrl(href);
    if (unitSite === null) {
      unread.push(`${rawName} -> ${href}`);
      return;
    }
    if (isExcludedHost(unitSite)) return;

    const unit = parseCtWebsiteUnit(rawName);
    if (unit === null) {
      unread.push(`${rawName} -> ${href}`);
      return;
    }

    const dedupeKey = `${unit.name.toLowerCase()}|${unitSite}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: CT_GOV_WEBSITES.key,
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

/** Reads the State of Connecticut Cities and Towns websites directory through the fetcher. */
export async function readCtWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = CT_GOV_WEBSITES.key;
  const page = await fetchBody(ctx, CT_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'CT',
  });
  if (page.kind !== 'ok') return readFailure(key, page);

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseCtWebsites(html, { sourceUrl: page.finalUrl, readOn: ctx.today });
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
