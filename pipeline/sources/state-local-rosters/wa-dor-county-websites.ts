// Official Washington county government websites from the Washington State Department of
// Revenue's County Assessor and Treasurer Websites directory
// (`https://dor.wa.gov/taxes-rates/property-tax/county-assessor-and-treasurer-websites`).
//
// Covers all 39 Washington counties in a single HTTP request. Extracts each county's canonical
// name, validated primary county root website (`unitSite`), and assessor office page
// (`officePage`) while carrying zero personal contact data.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wa-dor-county-websites'] as const;

export const WA_DOR_COUNTY_WEBSITES_URL =
  'https://dor.wa.gov/taxes-rates/property-tax/county-assessor-and-treasurer-websites';
export const WA_COUNTY_COUNT = 39;

export const WA_DOR_COUNTY_WEBSITES: DirectorySource = {
  key: 'wa-dor-county-websites',
  state: 'WA',
  name: 'Washington Department of Revenue County Assessor and Treasurer Websites',
  publisher: 'Washington State Department of Revenue',
  url: WA_DOR_COUNTY_WEBSITES_URL,
  hosts: ['dor.wa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dor.wa.gov/contact/your-privacy',
    sentence:
      'The Washington State Department of Revenue privacy notice places no restriction on automated reading or reuse of published county website links.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite', 'officePage'],
  notes:
    'Single-page WA DOR directory covering all 39 Washington counties with official county root websites and assessor/treasurer links; retains zero personal contact data.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const EXACT_BLOCKED_HOSTS = new Set(['dor.wa.gov', 'wa.gov', 'www.wa.gov']);

const BLOCKED_DOMAINS = new Set([
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
]);

function hostBlocked(host: string): boolean {
  if (EXACT_BLOCKED_HOSTS.has(host)) return true;
  for (const blocked of BLOCKED_DOMAINS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function titleCaseCounty(raw: string): string | null {
  const cleaned = words(raw).replace(/\s+County$/iu, '');
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(cleaned)) return null;
  const titled = cleaned.toLowerCase().replace(/\b[a-z]/gu, (ch) => ch.toUpperCase());
  return `${titled} County`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Validates one Washington county Assessor or Treasurer link, returning both the county's root
 * origin (`unitSite`) when the host is the primary county site and the specific office page
 * (`officePage`). Single-purpose tax portals (e.g. `bentoncountytax.com`) stay on `officePage`.
 */
export function officialWaCountyLinks(raw: string | null | undefined): {
  readonly unitSite: string | null;
  readonly officePage: string | null;
} {
  const url = officialUrl(raw);
  if (url === null) return { unitSite: null, officePage: null };
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostBlocked(host)) return { unitSite: null, officePage: null };
  const singlePurposeTaxHost =
    /^(?:tax|taxes|assessor|treasurer)\./iu.test(host) ||
    /(?:tax|assessor|treasurer)\.(?:gov|org|com|net|us)$/iu.test(host);
  return {
    unitSite: singlePurposeTaxHost ? null : `${parsed.origin}/`,
    officePage: url,
  };
}

/** Parses the WA DOR County Assessor and Treasurer Websites HTML table into county website rows. */
export function parseWaDorCountyWebsites(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = WA_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const tr of $('table tr').toArray()) {
    const cells = $(tr).find('td');
    if (cells.length < 2) continue;
    const rawCounty = words(cells.eq(0).text());
    const countyName = titleCaseCounty(rawCounty);
    if (countyName === null) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }
    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;

    const candidates: { readonly unitSite: string | null; readonly officePage: string | null }[] =
      [];
    for (let i = 1; i < cells.length; i += 1) {
      const href = words(cells.eq(i).find('a[href]').first().attr('href') ?? '');
      if (href === '') continue;
      const links = officialWaCountyLinks(href);
      if (links.unitSite !== null || links.officePage !== null) candidates.push(links);
    }

    const best =
      candidates.find((c) => c.unitSite !== null) ??
      candidates.find((c) => c.officePage !== null) ??
      null;
    if (best === null) {
      unread.push(`${countyName} | no_valid_link`);
      continue;
    }

    seen.add(key);
    const displayUrl = best.unitSite ?? best.officePage ?? '';
    rows.push(
      directoryRow({
        directory: WA_DOR_COUNTY_WEBSITES.key,
        unit: { state: 'WA', name: countyName, kind: 'county', county: null },
        unitSite: best.unitSite,
        officePage: best.officePage,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} — ${displayUrl}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Washington Department of Revenue County Websites directory through the fetcher. */
export async function readWaDorCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_DOR_COUNTY_WEBSITES.key;
  const file = await fetchBody(ctx, WA_DOR_COUNTY_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWaDorCountyWebsites(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
