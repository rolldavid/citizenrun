// Official Florida county government, Property Appraiser, and Tax Collector websites from the
// Florida Department of Revenue Property Tax Oversight Local Officials directory
// (`floridarevenue.com/property/Pages/LocalOfficials.aspx`, backed by the public SharePoint list
// endpoint `/property/_api/web/lists/GetByTitle('Counties')/items`).
//
// Covers all 67 Florida counties in a single JSON API request. Rejects third-party appraisal
// aggregator hosts (`qpublic.net`, `novusagenda.com`), state portal hosts, and social media links.
// Contains no personal contact data; every emitted row passes `cleanRows`.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-dor-county-websites'] as const;

export const FL_DOR_SOURCE_PAGE = 'https://floridarevenue.com/property/Pages/LocalOfficials.aspx';
export const FL_DOR_API_URL =
  "https://floridarevenue.com/property/_api/web/lists/GetByTitle('Counties')/items?$SELECT=Title,PALink,TCLink,VABLink&$orderby=Title&$top=100";
export const FL_COUNTY_COUNT = 67;

export const FL_DOR_WEBSITES: DirectorySource = {
  key: 'fl-dor-county-websites',
  state: 'FL',
  name: 'Florida Department of Revenue County Officials Websites Directory',
  publisher: 'Florida Department of Revenue',
  url: FL_DOR_API_URL,
  hosts: ['floridarevenue.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://floridarevenue.com/Pages/privacy.aspx',
    sentence:
      "Pursuant to Florida's Government-in-the-Sunshine and Open Government Laws all persons are entitled to information regarding the affairs of Florida government.",
    readOn: '2026-12-22',
  },
  fields: ['unitSite', 'officePage'],
  notes:
    'Public SharePoint JSON feed backing the Florida Department of Revenue Local Officials lookup for all 67 counties in one request. Emits validated official county websites and Property Appraiser / Tax Collector office pages; third-party aggregators are excluded.',
};

const MAX_BYTES = 1_000_000;

const RawItemSchema = z.object({
  Title: z.string(),
  PALink: z.string().nullish(),
  TCLink: z.string().nullish(),
  VABLink: z.string().nullish(),
});

const ResponseSchema = z.object({
  d: z.object({
    results: z.array(RawItemSchema),
  }),
});

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'floridarevenue.com',
  'myflorida.com',
  'fl.gov',
  'qpublic.net',
  'novusagenda.com',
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

// Hosts belonging to a single dedicated county constitutional office rather than the county's
// main general-government website.
const SINGLE_OFFICE_HOST =
  /(?:clerk|compt|appraiser|propappr|taxcollector|collector|taxes|tax\.|pao\.|pa\.|tc\.|pafl|tcfl|bcpao|ccpao|pcpao|hcpafl|scpafl|ocpafl|vcpa|mcpafl|ncpafl|srcpa|sjcpa|sjctax|paslc|tcslc|leetc|leepa|suwtax|irctax|ircpa|hctax|hillstax|pbctax|floridapa|floridatax|taxcollect|property-appraiser|prop\.com)/iu;

const IsoDateSchema = z.iso.date();

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** Validates an official Florida county constitutional-office URL (`PALink` or `TCLink`). */
export function officialFlOfficeUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  return url;
}

/**
 * Extracts a general-government Florida county root URL (`https://<host>/`) when one of the DOR
 * links resides on the county's own general-purpose domain (stripping single-office subdomains
 * such as `taxcollector.charlottecountyfl.gov` or `vab.indian-river.org`).
 */
export function officialFlCountyRoot(links: readonly (string | null | undefined)[]): string | null {
  for (const raw of links) {
    const url = officialUrl(raw);
    if (url === null) continue;
    const host = new URL(url).hostname.toLowerCase();
    if (isBlockedHost(host)) continue;

    // Strip leading single-office subdomains when the parent domain is a county `.gov`/`.us`/`.org`.
    const strippedSub = host.replace(/^(?:taxcollector|vab|pa|tc|clerk)\./u, '');
    if (
      strippedSub !== host &&
      /\.(?:gov|us|org)$/u.test(strippedSub) &&
      !isBlockedHost(strippedSub) &&
      !SINGLE_OFFICE_HOST.test(strippedSub)
    ) {
      return `https://${strippedSub}/`;
    }
    if (SINGLE_OFFICE_HOST.test(host)) continue;
    if (/\.(?:gov|us|org|net|com)$/u.test(host)) {
      return `https://${host}/`;
    }
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Florida DOR `Counties` SharePoint JSON response into `DirectoryRow` entries covering
 * official county websites and validated Property Appraiser / Tax Collector office pages.
 */
export function parseFlDorWebsites(
  json: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = FL_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const parsed = ResponseSchema.safeParse(json);
  if (!parsed.success) return null;

  const items = parsed.data.d.results;
  if (expectedCount !== null && items.length !== expectedCount) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of items) {
    const rawCounty = words(item.Title).replace(/\s+County$/iu, '');
    if (rawCounty === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(rawCounty)) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }
    const countyName = `${rawCounty} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const countySite = officialFlCountyRoot([item.VABLink, item.TCLink, item.PALink]);
    if (countySite !== null) {
      rows.push(
        directoryRow({
          directory: FL_DOR_WEBSITES.key,
          unit: { state: 'FL', name: countyName, kind: 'county', county: null },
          unitSite: countySite,
          sourceUrl: source.sourceUrl,
          quote: words(`${countyName} | ${countySite}`),
          readOn: source.readOn,
        }),
      );
    }

    const paUrl = officialFlOfficeUrl(item.PALink);
    if (paUrl !== null) {
      rows.push(
        directoryRow({
          directory: FL_DOR_WEBSITES.key,
          unit: { state: 'FL', name: countyName, kind: 'county', county: null },
          officeTitle: 'Property Appraiser',
          officePage: paUrl,
          sourceUrl: source.sourceUrl,
          quote: words(`${countyName} | Property Appraiser | ${paUrl}`),
          readOn: source.readOn,
        }),
      );
    }

    const tcUrl = officialFlOfficeUrl(item.TCLink);
    if (tcUrl !== null) {
      rows.push(
        directoryRow({
          directory: FL_DOR_WEBSITES.key,
          unit: { state: 'FL', name: countyName, kind: 'county', county: null },
          officeTitle: 'Tax Collector',
          officePage: tcUrl,
          sourceUrl: source.sourceUrl,
          quote: words(`${countyName} | Tax Collector | ${tcUrl}`),
          readOn: source.readOn,
        }),
      );
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''),
  );
  return { rows, unread };
}

/** Reads the Florida Department of Revenue County Officials websites JSON feed through the fetcher. */
export async function readFlDorWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_DOR_WEBSITES.key;
  const format = { kind: 'format', directory, url: FL_DOR_SOURCE_PAGE } as const;

  const result = await ctx.fetcher.fetch({
    url: FL_DOR_API_URL,
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
    headers: { Accept: 'application/json; odata=verbose' },
  });
  if (result.kind === 'not_modified') {
    return { kind: 'fetch_error', directory, url: FL_DOR_API_URL };
  }
  if (result.kind !== 'ok') return readFailure(directory, failureOf(FL_DOR_API_URL, result));
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return { kind: 'fetch_error', directory, url: FL_DOR_API_URL };

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    return format;
  }

  const parsed = parseFlDorWebsites(json, {
    sourceUrl: FL_DOR_SOURCE_PAGE,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) return format;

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
