// Idaho official county websites and County Assessor / County Treasurer pages
// from the Idaho State Tax Commission Property Tax directory
// (`https://tax.idaho.gov/contact-us/contact-property-tax/`).
//
// Covers all 44 Idaho counties in a single HTTP request. Only county names and
// validated official county website URLs are read; zero personal contact data
// exists in the rows and every output row passes `cleanRows`.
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

export const SOURCE_IDS = ['id-tax-county-websites'] as const;

export const ID_TAX_WEBSITES_URL = 'https://tax.idaho.gov/contact-us/contact-property-tax/';

export const ID_COUNTY_WEBSITES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ID',
  name: 'Idaho State Tax Commission County Assessor and Treasurer Websites Directory',
  publisher: 'Idaho State Tax Commission',
  url: ID_TAX_WEBSITES_URL,
  hosts: ['tax.idaho.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://tax.idaho.gov/about-us/privacy-policy/',
    sentence:
      'Official Idaho State Tax Commission directory with no restriction on automated reading or public reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'unitSite', 'officePage'],
  notes:
    'Single-page Idaho State Tax Commission table listing all 44 Idaho counties with official County Assessor and County Treasurer website links in one HTTP request; zero personal data.',
};

const MAX_PAGE_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'tax.idaho.gov',
  'idaho.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'wikipedia.org',
  'google.com',
  'bit.ly',
  'tinyurl.com',
]);

function hostBlocked(host: string): boolean {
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

/** Validates an official Idaho county website URL and rejects social/state hosts. */
export function officialIdCountyUrl(
  raw: string | null | undefined,
  countyName: string,
): { readonly unitSite: string; readonly officePage: string } | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostBlocked(host)) return null;

  if (!/\.(?:gov|us)$/u.test(host)) {
    const hostLetters = host.replace(/^www\./u, '').replace(/[^a-z]/gu, '');
    const base = countyName
      .replace(/\s+county$/iu, '')
      .toLowerCase()
      .replace(/[^a-z]/gu, '');
    const tokens = countyName
      .replace(/\s+county$/iu, '')
      .toLowerCase()
      .split(/[^a-z]+/u)
      .filter((t) => t.length >= 4);
    if (
      (base.length < 3 || !hostLetters.includes(base)) &&
      !tokens.some((token) => hostLetters.includes(token))
    ) {
      return null;
    }
  }

  return {
    unitSite: `${parsed.origin}/`,
    officePage: url,
  };
}

/** Parses the Idaho State Tax Commission County Assessor & Treasurer table. */
export function parseIdCountyWebsites(html: string, readOn: string): DirectoryRead {
  const $ = load(html);
  const target = $('table')
    .toArray()
    .find((table) => {
      const headers = $(table)
        .find('th')
        .toArray()
        .map((th) => words($(th).text()).toLowerCase());
      return (
        headers.includes('county') && headers.includes('assessor') && headers.includes('treasurer')
      );
    });

  if (target === undefined) {
    return { kind: 'format', directory: ID_COUNTY_WEBSITES.key, url: ID_TAX_WEBSITES_URL };
  }

  const headerCells = $(target)
    .find('thead th, tr:first-child th')
    .toArray()
    .map((th) => words($(th).text()).toLowerCase());
  const countyCol = headerCells.indexOf('county');
  const assessorCol = headerCells.indexOf('assessor');
  const treasurerCol = headerCells.indexOf('treasurer');
  if (countyCol < 0 || assessorCol < 0 || treasurerCol < 0) {
    return { kind: 'format', directory: ID_COUNTY_WEBSITES.key, url: ID_TAX_WEBSITES_URL };
  }

  const seenCounties = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (const tr of $(target).find('tbody tr, tr').toArray()) {
    const cells = $(tr).find('td').toArray();
    if (cells.length <= Math.max(countyCol, assessorCol, treasurerCol)) continue;

    const countyName = normalizeCountyName($(cells[countyCol]).text());
    if (countyName === null || seenCounties.has(countyName)) {
      if (countyName === null) unread += 1;
      continue;
    }

    const assessorHref = $(cells[assessorCol]).find('a[href]').first().attr('href');
    const treasurerHref = $(cells[treasurerCol]).find('a[href]').first().attr('href');
    const assessorLinks = officialIdCountyUrl(assessorHref, countyName);
    const treasurerLinks = officialIdCountyUrl(treasurerHref, countyName);

    const rootSite = assessorLinks?.unitSite ?? treasurerLinks?.unitSite ?? null;
    if (rootSite === null) {
      unread += 1;
      continue;
    }

    seenCounties.add(countyName);
    rawRows.push(
      directoryRow({
        directory: ID_COUNTY_WEBSITES.key,
        unit: { state: 'ID', name: countyName, kind: 'county', county: null },
        unitSite: rootSite,
        sourceUrl: ID_TAX_WEBSITES_URL,
        quote: `${countyName} — ${rootSite}`,
        readOn,
      }),
    );

    if (assessorLinks !== null) {
      rawRows.push(
        directoryRow({
          directory: ID_COUNTY_WEBSITES.key,
          unit: { state: 'ID', name: countyName, kind: 'county', county: null },
          officeTitle: 'County Assessor',
          officePage: assessorLinks.officePage,
          sourceUrl: ID_TAX_WEBSITES_URL,
          quote: `${countyName} Assessor — ${assessorLinks.officePage}`,
          readOn,
        }),
      );
    }

    if (treasurerLinks !== null) {
      rawRows.push(
        directoryRow({
          directory: ID_COUNTY_WEBSITES.key,
          unit: { state: 'ID', name: countyName, kind: 'county', county: null },
          officeTitle: 'County Treasurer',
          officePage: treasurerLinks.officePage,
          sourceUrl: ID_TAX_WEBSITES_URL,
          quote: `${countyName} Treasurer — ${treasurerLinks.officePage}`,
          readOn,
        }),
      );
    }
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''),
  );
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: ID_COUNTY_WEBSITES.key, url: ID_TAX_WEBSITES_URL };
  }

  return {
    kind: 'ok',
    directory: ID_COUNTY_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the Idaho State Tax Commission county websites page through the fetcher. */
export async function readIdCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, ID_TAX_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'ID',
  });
  if (res.kind !== 'ok') return readFailure(ID_COUNTY_WEBSITES.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parseIdCountyWebsites(html, ctx.today);
}
