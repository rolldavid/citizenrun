// Official Georgia county government websites from the Association County Commissioners of Georgia
// (ACCG) Georgia Counties directory (`www.accg.org/about_counties2.php`).
//
// Reads only the county heading (`.media-box-title`) and the validated official county government
// website root origin from each county card across all 159 Georgia counties; street addresses and
// phone numbers inside `.media-box-text` are never parsed or retained.
import { load } from 'cheerio';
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

export const SOURCE_IDS = ['ga-accg-county-websites'] as const;

export const GA_ACCG_COUNTIES_URL = 'https://www.accg.org/about_counties2.php';
export const GA_COUNTY_MIN = 150;

export const GA_ACCG_COUNTY_WEBSITES: DirectorySource = {
  key: 'ga-accg-county-websites',
  state: 'GA',
  name: 'Association County Commissioners of Georgia County Directory (Websites)',
  publisher: 'Association County Commissioners of Georgia',
  url: GA_ACCG_COUNTIES_URL,
  hosts: ['www.accg.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page statewide directory of Georgia county websites covering 159 counties. Validates official county hosts, excludes social media and third-party domains, normalizes URLs to root origins, and never parses addresses or phones.',
};

const MAX_BYTES = 1_500_000;
const COUNTY_LABEL_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const NON_OFFICIAL_HOST_RE = /(?:chamber|tourism|^visit|^explore)/iu;
const IsoDateSchema = z.iso.date();

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'accg.org',
  'georgia.gov',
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

function hostMatchesBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Validates an official Georgia county website URL and normalizes it to its https root origin. */
export function officialGaCountyUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;
  const hostNoWww = host.replace(/^www\./u, '');
  if (NON_OFFICIAL_HOST_RE.test(hostNoWww)) return null;
  return `${parsed.origin}/`;
}

/** Parses the ACCG Georgia Counties HTML page into county website rows (`unitSite`). */
export function parseGaAccgCountyWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = GA_COUNTY_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const titles = $('div.media-box-title').toArray();
  if (titles.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of titles) {
    const titleEl = $(el);
    const label = words(titleEl.text());
    const match = COUNTY_LABEL_RE.exec(label);
    if (match === null) continue;

    const countyName = `${words(match[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;

    const card = titleEl.closest('div.media-box');
    const container = card.length > 0 ? card : titleEl.parent().parent();
    const linkEl = container.find('a[href]').filter((_, a) => {
      const href = words($(a).attr('href') ?? '');
      return /^https?:\/\//iu.test(href);
    });
    const href = words(linkEl.first().attr('href') ?? '');
    const site = officialGaCountyUrl(href);
    if (site === null) {
      unread.push(`invalid_site:${countyName}`);
      continue;
    }

    seen.add(key);
    rows.push(
      directoryRow({
        directory: GA_ACCG_COUNTY_WEBSITES.key,
        unit: { state: 'GA', name: countyName, kind: 'county', county: null },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} — ${site}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the ACCG Georgia Counties directory page through the fetcher. */
export async function readGaAccgCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = GA_ACCG_COUNTY_WEBSITES.key;
  const file = await fetchBody(ctx, GA_ACCG_COUNTIES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'GA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseGaAccgCountyWebsitesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
