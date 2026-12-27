// Oregon Blue Book Incorporated Cities directory (`sos.oregon.gov/blue-book/`).
// Reads all Oregon incorporated city pages in a single SharePoint REST query on the
// public Blue Book `Pages` list (allowed by `robots.txt`; Oregon SOS Terms and Conditions
// place no reuse restriction on public records). Extracts sitting regular mayors and
// validated official city root websites (`unitSite`), discarding all street addresses,
// PO boxes, and telephone numbers at parse time.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { isOrRecalledOfficial } from './or-recalled.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const OR_BLUEBOOK_ORIGIN = 'https://sos.oregon.gov';
export const OR_BLUEBOOK_CITIES_PAGE = `${OR_BLUEBOOK_ORIGIN}/blue-book/government/Pages/cities.aspx`;
export const OR_BLUEBOOK_CITIES_API =
  `${OR_BLUEBOOK_ORIGIN}/blue-book/government/_api/web/lists/getbytitle('Pages')/items` +
  `?%24top=500` +
  `&%24filter=startswith(Title%2C'Incorporated%20Cities%3A')` +
  `&%24select=Title%2CModified%2CFile%2FServerRelativeUrl%2CHalf_x0020_Column_x0020_1` +
  `&%24expand=File`;

export const OR_BLUEBOOK_CITIES: DirectorySource = {
  key: 'or-sos-bluebook-cities',
  state: 'OR',
  name: 'Oregon Blue Book: Incorporated Cities (Mayors and Official City Websites)',
  publisher: 'Oregon Secretary of State',
  url: OR_BLUEBOOK_CITIES_API,
  hosts: ['sos.oregon.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://sos.oregon.gov/Pages/terms-and-conditions.aspx',
    sentence:
      'Most information collected by state government is assumed to be open to the public unless specifically exempted.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'unitSite'],
  notes:
    'All 241 Oregon incorporated cities from the Oregon Blue Book Pages REST endpoint; extracts sitting regular mayors and official city root websites while discarding street addresses and telephone numbers.',
};

const MAX_PAGE_BYTES = 5_000_000;
const MAX_PAGES = 5;

const BlueBookCityItemSchema = z.object({
  Title: z.string().optional(),
  Modified: z.string().nullish(),
  File: z
    .object({
      ServerRelativeUrl: z.string().optional(),
    })
    .nullish(),
  Half_x0020_Column_x0020_1: z.string().nullish(),
});

const BlueBookCitiesResponseSchema = z.object({
  value: z.array(BlueBookCityItemSchema),
  'odata.nextLink': z.string().optional(),
});

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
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
  'oregonencyclopedia.org',
  'orcities.org',
  'oregon.gov',
  'sos.oregon.gov',
  'census.gov',
  'data.census.gov',
  'usa.gov',
]);

const NON_INCUMBENT_MAYOR =
  /\b(?:vacant|vacancy|interim|acting|pro[-\s]?tem|tbd|pending|none|open|unfilled|general\s+manager|city\s+manager|recorder)\b/iu;

function canonicalCityHost(rawUrl: string | null | undefined, cityName: string): string | null {
  const safe = officialUrl(rawUrl);
  if (safe === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const bare = host.startsWith('www.') ? host.slice(4) : host;
  if (BLOCKED_HOSTS.has(bare)) return null;
  for (const blocked of BLOCKED_HOSTS) {
    if (bare.endsWith(`.${blocked}`)) return null;
  }
  // Reject county websites listed as fallback contact sites on tiny cities (e.g. bakercountyor.gov on Unity).
  if (/county/iu.test(bare) && !/\bcounty\b/iu.test(cityName)) return null;
  return `${parsed.origin}/`;
}

function parseMayorName(raw: string): HolderName | null {
  const cleaned = words(raw.replace(/\ufeff/gu, ''));
  if (cleaned === '' || NON_INCUMBENT_MAYOR.test(cleaned)) return null;
  // Drop trailing role markers like ", Mayor" if present, while rejecting non-regular titles above.
  const withoutTitle = words(cleaned.replace(/^Mayor\s+/iu, ''));
  const parsed = holderName(withoutTitle);
  if (!parsed || parsed.first === null || parsed.last === null) return null;
  return parsed;
}

function buildCitySourceUrl(relativeUrl: string | undefined): string {
  if (!relativeUrl || !relativeUrl.startsWith('/blue-book/')) return OR_BLUEBOOK_CITIES_PAGE;
  return `${OR_BLUEBOOK_ORIGIN}${relativeUrl}`;
}

export type ParsedBlueBookCity = {
  readonly city: string;
  readonly county: string | null;
  readonly mayor: HolderName | null;
  readonly unitSite: string | null;
  readonly sourceUrl: string;
};

/** Parses one Oregon Blue Book Incorporated City page HTML snippet (`Half_x0020_Column_x0020_1`). */
export function parseOrBlueBookCityHtml(
  title: string,
  html: string,
  relativeUrl?: string,
): ParsedBlueBookCity | null {
  const cityMatch = /^Incorporated\s+Cities:\s*(.+)$/iu.exec(words(title));
  if (!cityMatch) return null;
  const city = words(cityMatch[1] ?? '');
  if (city === '') return null;

  const $ = load(html);
  let unitSite: string | null = null;
  let county: string | null = null;
  let mayor: HolderName | null = null;

  $('p').each((_, el) => {
    const pHtml = $.html(el);
    // Extract official website immediately following `Web:` in Contact paragraph.
    if (unitSite === null && /\bWeb\s*(?::|&#58;)/iu.test(pHtml)) {
      const webMatch = /\bWeb\s*(?::|&#58;)\s*<a[^>]+href=["']([^"']+)["']/iu.exec(pHtml);
      if (webMatch?.[1]) {
        unitSite = canonicalCityHost(webMatch[1], city);
      }
    }

    // Split paragraph lines by `<br>` to read exact `County:` and `Mayor:` lines without PII.
    const innerHtml = $(el).html() ?? '';
    const segments = innerHtml.split(/<br\s*\/?>/iu);
    for (const segment of segments) {
      const seg$ = load(segment);
      const line = words(seg$.text().replace(/\ufeff/gu, ''));
      if (county === null) {
        const countyMatch = /^County\s*:\s*(.+)$/iu.exec(line);
        if (countyMatch?.[1]) {
          const firstCounty = words(countyMatch[1].split('|')[0] ?? '');
          if (firstCounty !== '') county = firstCounty;
        }
      }
      if (mayor === null) {
        // Match exact `Mayor:` only — never `Mayor Pro-Tem:` or `Mayor Pro Tem:`.
        const mayorMatch = /^Mayor\s*:\s*(.+)$/iu.exec(line);
        if (mayorMatch?.[1]) {
          mayor = parseMayorName(mayorMatch[1]);
        }
      }
    }
  });

  return {
    city,
    county,
    mayor,
    unitSite,
    sourceUrl: buildCitySourceUrl(relativeUrl),
  };
}

/** Parses an Oregon Blue Book SharePoint REST JSON response into `DirectoryRow` records. */
export function parseOrBlueBookCitiesJson(
  jsonText: string,
  readOn: string,
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
  readonly nextLink: string | null;
} | null {
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(jsonText);
  } catch {
    return null;
  }

  const parsed = BlueBookCitiesResponseSchema.safeParse(rawJson);
  if (!parsed.success) return null;

  const rawRows: DirectoryRow[] = [];
  const seenCities = new Set<string>();
  let unread = 0;

  for (const item of parsed.data.value) {
    const title = item.Title ?? '';
    const html = item.Half_x0020_Column_x0020_1 ?? '';
    if (title === '' || html === '') {
      unread += 1;
      continue;
    }

    const cityInfo = parseOrBlueBookCityHtml(title, html, item.File?.ServerRelativeUrl);
    if (cityInfo === null) {
      unread += 1;
      continue;
    }

    const dedupKey = cityInfo.city.toLowerCase();
    if (seenCities.has(dedupKey)) continue;
    seenCities.add(dedupKey);

    const mayor =
      cityInfo.mayor !== null &&
      isOrRecalledOfficial({
        unitName: cityInfo.city,
        unitKind: 'city',
        officeTitle: 'Mayor',
        first: cityInfo.mayor.first,
        last: cityInfo.mayor.last,
        readOn,
      })
        ? null
        : cityInfo.mayor;

    if (mayor === null && cityInfo.unitSite === null) {
      unread += 1;
      continue;
    }

    const quoteParts = [`City: ${cityInfo.city}`];
    if (mayor !== null) quoteParts.push(`Mayor: ${mayor.full}`);
    if (cityInfo.unitSite !== null) quoteParts.push(`Web: ${cityInfo.unitSite}`);

    rawRows.push(
      directoryRow({
        directory: OR_BLUEBOOK_CITIES.key,
        unit: {
          state: 'OR',
          name: cityInfo.city,
          kind: 'city',
          county: cityInfo.county,
        },
        officeTitle: mayor !== null ? 'Mayor' : null,
        holder: mayor,
        unitSite: cityInfo.unitSite,
        sourceUrl: cityInfo.sourceUrl,
        quote: quoteParts.join(' … '),
        readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  const nextRaw = parsed.data['odata.nextLink'];
  const nextLink =
    nextRaw && nextRaw.startsWith(`${OR_BLUEBOOK_ORIGIN}/blue-book/`) ? nextRaw : null;
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unread,
    nextLink,
  };
}

/** Reads all Oregon incorporated city mayors and official websites from the Oregon Blue Book. */
export async function readOrBlueBookCities(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OR_BLUEBOOK_CITIES.key;
  const rows: DirectoryRow[] = [];
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;
  let nextUrl: string | null = OR_BLUEBOOK_CITIES_API;

  for (let page = 0; page < MAX_PAGES && nextUrl !== null; page += 1) {
    const result = await ctx.fetcher.fetch({
      url: nextUrl,
      class: 'adapter',
      state: 'OR',
      maxBytes: MAX_PAGE_BYTES,
      headers: { Accept: 'application/json;odata=nometadata' },
    });
    if (result.kind === 'not_modified') {
      return { kind: 'fetch_error', directory, url: nextUrl };
    }
    if (result.kind !== 'ok') {
      return readFailure(directory, failureOf(nextUrl, result));
    }
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    if (bytes === null) {
      return { kind: 'fetch_error', directory, url: nextUrl };
    }

    const parsed = parseOrBlueBookCitiesJson(Buffer.from(bytes).toString('utf8'), ctx.today);
    if (parsed === null) {
      return { kind: 'format', directory, url: nextUrl };
    }

    documents += 1;
    rows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
    unread += parsed.unread;
    nextUrl = parsed.nextLink;
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: OR_BLUEBOOK_CITIES_API };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
