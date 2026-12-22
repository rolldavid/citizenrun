// Washington official County Assessor and County Treasurer websites from the Washington State
// Department of Revenue directory (`dor.wa.gov/taxes-rates/property-tax/county-assessor-and-treasurer-websites`).
// Covers all 39 Washington counties with official office-level links for each county's elected
// Assessor and Treasurer. Validates every URL against official-host rules and drops non-official
// or social-media links cleanly at parse.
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

export const WA_DOR_WEBSITES_URL =
  'https://dor.wa.gov/taxes-rates/property-tax/county-assessor-and-treasurer-websites';
export const WA_COUNTY_COUNT = 39;

export const WA_DOR_COUNTY_WEBSITES: DirectorySource = {
  key: 'wa-dor-county-websites',
  state: 'WA',
  name: 'Washington County Assessor and Treasurer Websites',
  publisher: 'Washington State Department of Revenue',
  url: WA_DOR_WEBSITES_URL,
  hosts: ['dor.wa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dor.wa.gov/contact/your-privacy/website-privacy-notice',
    sentence:
      'The website privacy notice and disclaimer state no restriction on automated reading of public county office links.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'officePage'],
  notes:
    'Official directory of County Assessor and County Treasurer websites across all 39 Washington counties published by the Department of Revenue. Only county names and validated office URLs are retained.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
  'dor.wa.gov',
  'wa.gov',
  'usa.gov',
]);

const STATE_WA_SUBDOMAINS: ReadonlySet<string> = new Set([
  '',
  'www',
  'dor',
  'sos',
  'www.sos',
  'data',
  'governor',
  'leg',
  'app.leg',
  'atg',
  'www.atg',
]);

const SPECIAL_WA_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  'GRAYS HARBOR': 'Grays Harbor',
  'PEND OREILLE': 'Pend Oreille',
  'SAN JUAN': 'San Juan',
  'WALLA WALLA': 'Walla Walla',
});

const IsoDateSchema = z.iso.date();

/** Normalizes an uppercase Washington county cell into canonical `<County> County` form. */
export function normalizeWaCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .toUpperCase()
    .replace(/\s+COUNTY$/u, '');
  if (cleaned === '' || !/^[A-Z][A-Z .'-]*$/u.test(cleaned)) return null;
  const special = SPECIAL_WA_COUNTIES[cleaned];
  if (special !== undefined) return `${special} County`;
  const titled = cleaned
    .toLowerCase()
    .replace(/(^|[\s-])([a-z])/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
  return `${titled} County`;
}

/** Validates an official Washington county Assessor or Treasurer URL from the DOR table. */
export function officialWaCountyUrl(
  raw: string | null | undefined,
  countyName: string,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      if (blocked === 'wa.gov') {
        const sub = host === blocked ? '' : host.slice(0, -(blocked.length + 1));
        if (!STATE_WA_SUBDOMAINS.has(sub)) continue;
      }
      return null;
    }
  }
  if (/\.(?:gov|us)$/u.test(host)) return url;
  const base = countyName.replace(/\s+County$/iu, '');
  const hostLetters = host.replace(/[^a-z]/gu, '');
  const fullLetters = base.toLowerCase().replace(/[^a-z]/gu, '');
  if (fullLetters.length >= 4 && hostLetters.includes(fullLetters)) return url;
  const tokens = base
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4);
  if (tokens.some((token) => hostLetters.includes(token))) return url;
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Washington DOR County Assessor and Treasurer Websites HTML table into `DirectoryRow`
 * entries. Returns null if the expected `County` / `Assessor` / `Treasurer` table is missing,
 * has duplicate counties, or does not match `expectedCount`.
 */
export function parseWaDorWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = WA_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  let targetTable: ReturnType<typeof $> | null = null;
  let countyCol = -1;
  let assessorCol = -1;
  let treasurerCol = -1;

  for (const tableEl of $('table').toArray()) {
    const table = $(tableEl);
    const headers = table
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const cIdx = headers.indexOf('county');
    const aIdx = headers.indexOf('assessor');
    const tIdx = headers.indexOf('treasurer');
    if (cIdx >= 0 && aIdx >= 0 && tIdx >= 0) {
      targetTable = table;
      countyCol = cIdx;
      assessorCol = aIdx;
      treasurerCol = tIdx;
      break;
    }
  }

  if (targetTable === null) return null;

  const dataRows = targetTable.find('tbody tr').toArray();
  const bodyRows = dataRows.length > 0 ? dataRows : targetTable.find('tr').toArray().slice(1);
  if (expectedCount !== null && bodyRows.length !== expectedCount) return null;

  const seenCounties = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const tr of bodyRows) {
    const cells = $(tr).find('td, th').toArray();
    const rawCounty = words($(cells[countyCol]).text());
    const countyName = normalizeWaCountyName(rawCounty);
    if (countyName === null) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }
    const countyKey = countyName.toLowerCase();
    if (seenCounties.has(countyKey)) return null;
    seenCounties.add(countyKey);

    const pairs: readonly (readonly [string, number])[] = [
      ['Assessor', assessorCol],
      ['Treasurer', treasurerCol],
    ];
    for (const [officeTitle, colIdx] of pairs) {
      const cell = $(cells[colIdx]);
      const href = cell.find('a[href]').first().attr('href') ?? null;
      const valid = officialWaCountyUrl(href, countyName);
      if (valid === null) {
        if (href !== null) unread.push(`${countyName} | ${officeTitle} | ${words(href)}`);
        continue;
      }
      rows.push(
        directoryRow({
          directory: WA_DOR_COUNTY_WEBSITES.key,
          unit: { state: 'WA', name: countyName, kind: 'county', county: null },
          officeTitle,
          officePage: valid,
          sourceUrl: source.sourceUrl,
          quote: `${countyName} | ${officeTitle} | ${valid}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  rows.sort((a, b) => {
    const byUnit = byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase());
    return byUnit !== 0
      ? byUnit
      : byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase());
  });
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Washington DOR County Assessor and Treasurer Websites page through the fetcher. */
export async function readWaDorCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_DOR_COUNTY_WEBSITES.key;
  const file = await fetchBody(ctx, WA_DOR_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWaDorWebsitesHtml(html, {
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
