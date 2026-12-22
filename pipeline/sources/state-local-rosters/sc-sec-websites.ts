// Official South Carolina county government websites from the South Carolina State Election
// Commission's County Voter Registration & Election Offices directory
// (`scvotes.gov/contact/county-voter-registration-election-offices/`).
//
// Reads only the county heading and validated external county government website link from each
// accordion section, normalizing department links to the county's official root origin. Street
// addresses, PO boxes, phones, faxes, emails, and appointed election director names are never
// parsed or retained.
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

export const SOURCE_IDS = ['sc-sec-county-websites'] as const;

export const SC_SEC_WEBSITES_URL =
  'https://scvotes.gov/contact/county-voter-registration-election-offices/';
export const SC_COUNTY_COUNT = 46;

export const SC_SEC_WEBSITES: DirectorySource = {
  key: 'sc-sec-county-websites',
  state: 'SC',
  name: 'South Carolina State Election Commission County Websites Directory',
  publisher: 'South Carolina State Election Commission',
  url: SC_SEC_WEBSITES_URL,
  hosts: ['scvotes.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://scvotes.gov/about-the-sec/sec-website-privacy-statement/',
    sentence:
      'The SEC Website Privacy Statement places no restriction on reading or reusing public county directory links.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page South Carolina State Election Commission directory of county election offices; extracts only validated official county root websites and drops all street addresses, phones, faxes, emails, and appointed director names at parse.',
};

const MAX_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'scvotes.gov',
  'sc.gov',
  'elections.sc.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
]);

const IsoDateSchema = z.iso.date();

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      // Allow official county subdomains under `sc.gov` such as `lex-co.sc.gov`.
      if (blocked === 'sc.gov' && /^[^.]+\.sc\.gov$/u.test(host)) {
        const sub = host.slice(0, -'.sc.gov'.length);
        if (sub !== 'www' && sub !== 'elections' && sub !== 'sos') continue;
      }
      return true;
    }
  }
  return false;
}

/**
 * Validates and normalizes an official South Carolina county website URL to its root origin
 * (`https://<host>/`), stripping `vote.` subdomains when the parent domain is the county host.
 */
export function officialScCountyUrl(
  raw: string | null | undefined,
  countyName: string,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  let host = new URL(url).hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  if (host.startsWith('vote.')) {
    const parent = host.slice('vote.'.length);
    if (!isBlockedHost(parent) && parent.includes('.')) host = parent;
  }
  // Require either a `.gov`/`.us` host or a hostname matching the county name.
  if (/\.(?:gov|us)$/u.test(host)) return `https://${host}/`;
  const base = countyName
    .replace(/\s+County$/iu, '')
    .toLowerCase()
    .replace(/[^a-z]/gu, '');
  const hostLetters = host.replace(/[^a-z]/gu, '');
  if (base.length >= 4 && hostLetters.includes(base)) return `https://${host}/`;
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the South Carolina State Election Commission directory HTML into unit-level county
 * website `DirectoryRow` entries.
 */
export function parseScSecWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = SC_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const accordions = $('.accordion-row').toArray();
  if (expectedCount !== null && accordions.length !== expectedCount) return null;
  if (accordions.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of accordions) {
    const row = $(el);
    const rawCounty = words(row.children('a.accordion-row-toggle').first().text()).replace(
      /\s+County$/iu,
      '',
    );
    if (rawCounty === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(rawCounty)) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }
    const countyName = `${rawCounty} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const content = row.children('.accordion-row-content').first();
    let site: string | null = null;
    for (const anchor of content.find('a[href]').toArray()) {
      const href = words($(anchor).attr('href') ?? '');
      if (href === '' || href.startsWith('mailto:') || href.startsWith('tel:')) continue;
      const candidate = officialScCountyUrl(href, countyName);
      if (candidate !== null) {
        site = candidate;
        break;
      }
    }
    if (site === null) continue;

    rows.push(
      directoryRow({
        directory: SC_SEC_WEBSITES.key,
        unit: { state: 'SC', name: countyName, kind: 'county', county: null },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: words(`${countyName} | ${site}`),
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads South Carolina official county websites from the SEC directory through the fetcher. */
export async function readScSecWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SC_SEC_WEBSITES.key;
  const file = await fetchBody(ctx, SC_SEC_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'SC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseScSecWebsitesHtml(html, {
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
