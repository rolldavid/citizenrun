// Kentucky Department for Local Government (DLG) Municipal Directory
// (`https://kydlgweb.ky.gov/Entities/16_CityHome.cfm` -> `16_CityList.cfm` ->
// `16_CityView.cfm?City_ID=<id>`).
//
// Reads each Kentucky city's sitting Mayor and City Council / City Commission members from the
// desktop table (`#BigOnly`), ignoring the duplicate mobile table (`#SmallOnly`), appointed staff
// rows (City Clerk, City Manager, City Attorney, Police/Fire Chiefs, etc.), and all street
// addresses, ZIP codes, phone numbers, and email addresses at parse time. Every emitted row has
// `asOf: null` (DLG city pages carry no edition date, so dated 2026 county recap sheets take
// precedence after term handover) and passes `cleanRows`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchedBody } from './types.ts';

export const SOURCE_IDS = ['ky-dlg-cities'] as const;

export const KY_DLG_HOST = 'kydlgweb.ky.gov';
export const KY_DLG_CITY_HOME_URL = 'https://kydlgweb.ky.gov/Entities/16_CityHome.cfm';
export const KY_DLG_CITY_LIST_URL = 'https://kydlgweb.ky.gov/Entities/16_CityList.cfm';
export const KY_DLG_CITY_VIEW_BASE = 'https://kydlgweb.ky.gov/Entities/16_CityView.cfm';

const CITY_LIST_POST_BODY = new TextEncoder().encode(
  'City_Name=%25&County=&AreaDevDist=&Gov_Type=&Appalachia=&Delta_Region=&button=SEARCH',
);
const MAX_LIST_BYTES = 2_000_000;
const MAX_CITY_BYTES = 1_000_000;

export const KY_DLG_CITIES: DirectorySource = {
  key: 'ky-dlg-cities',
  state: 'KY',
  name: 'Kentucky Department for Local Government Municipal Directory',
  publisher: 'Kentucky Department for Local Government',
  url: KY_DLG_CITY_HOME_URL,
  hosts: [KY_DLG_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://kentucky.gov/policies/Pages/disclaimer.aspx',
    sentence:
      'The Commonwealth of Kentucky disclaimer places no restriction on automated access or reuse of public municipal directory pages.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'formOfGovernment', 'selection'],
  notes:
    'Public statewide Kentucky DLG municipal directory listing mayors and city council / commission members across Kentucky cities; robots.txt allows /Entities/16_CityHome.cfm, /Entities/16_CityList.cfm, and /Entities/16_CityView.cfm. Pages are undated (asOf is null so certified 2026 election results win after handover), and all street addresses, phone numbers, and email addresses are dropped at parse.',
};

const IsoDateSchema = z.iso.date();

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|to\s+be\s+determined|no\s+listing|n\/a)\b/iu;

const HONORIFIC_PREFIX = /^(?:hon\.?|honorable|mayor|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu;

const UNINCORPORATED_MARKER = /\(\s*uninc\.?\s*\)/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanPersonName(raw: string): string {
  return words(raw).replace(HONORIFIC_PREFIX, '').replace(/\s+,/gu, ',').trim();
}

export type KyDlgCityLink = {
  readonly cityId: string;
  readonly url: string;
};

/**
 * Extracts all unique `16_CityView.cfm?City_ID=<digits>` links from the DLG Municipal Listing
 * HTML page, sorted deterministically by numeric `City_ID`.
 */
export function parseKyDlgCityListHtml(
  html: string,
  baseUrl = KY_DLG_CITY_LIST_URL,
): readonly KyDlgCityLink[] {
  const $ = load(html);
  const byId = new Map<string, string>();
  $('a[href]').each((_, el) => {
    const href = words($(el).attr('href') ?? '');
    if (href === '') return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== KY_DLG_HOST) return;
    if (!/\/entities\/16_cityview\.cfm$/iu.test(resolved.pathname)) return;
    const rawId = (resolved.searchParams.get('City_ID') ?? '').trim();
    if (!/^\d{1,6}$/u.test(rawId)) return;
    const canonical = `${KY_DLG_CITY_VIEW_BASE}?City_ID=${rawId}`;
    if (!byId.has(rawId)) byId.set(rawId, canonical);
  });
  return [...byId.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([cityId, url]) => ({ cityId, url }));
}

type ElectedRoleSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

function classifyKyDlgCityTitle(rawTitle: string, govType: string | null): ElectedRoleSpec | null {
  const norm = words(rawTitle).toLowerCase();
  if (norm === '') return null;
  const isCommissionGov = govType !== null && /\b(?:commission|city\s+manager)\b/iu.test(govType);

  if (norm === 'mayor') {
    return { officeTitle: 'Mayor', bodyName: null, role: null };
  }
  if (norm === 'vice mayor' || norm === 'mayor pro tem' || norm === 'mayor pro-tem') {
    return isCommissionGov
      ? {
          officeTitle: 'City Commissioner',
          bodyName: 'Board of Commissioners',
          role: words(rawTitle),
        }
      : {
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          role: words(rawTitle),
        };
  }
  if (
    norm === 'city council' ||
    norm === 'city council member' ||
    norm === 'council member' ||
    norm === 'councilmember' ||
    norm === 'councilman' ||
    norm === 'councilwoman' ||
    norm === 'alderman' ||
    norm === 'alderwoman' ||
    norm === 'metro council' ||
    norm === 'urban county council'
  ) {
    return { officeTitle: 'City Council Member', bodyName: 'City Council', role: null };
  }
  if (
    norm === 'city commission' ||
    norm === 'city commissioner' ||
    norm === 'commissioner' ||
    norm === 'board of commissioners'
  ) {
    return {
      officeTitle: 'City Commissioner',
      bodyName: 'Board of Commissioners',
      role: null,
    };
  }
  return null;
}

export type ParsedKyDlgCityPage = {
  readonly cityName: string;
  readonly county: string | null;
  readonly govType: string | null;
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
};

function readLabelValue(
  $: ReturnType<typeof load>,
  selector: string,
  label: string,
): string | null {
  const wanted = label.toLowerCase();
  for (const row of $(`${selector} table tr`).toArray()) {
    const cells = $(row).find('td');
    if (cells.length < 2) continue;
    const key = words(cells.eq(0).text()).toLowerCase();
    if (key === wanted) {
      const val = words(cells.eq(1).text());
      return val === '' ? null : val;
    }
  }
  return null;
}

/**
 * Parses one Kentucky DLG `16_CityView.cfm?City_ID=<id>` HTML page into Mayor and City Council /
 * City Commission `DirectoryRow` entries. Drops all addresses, ZIPs, phones, emails, and appointed
 * staff rows at parse time, and marks `asOf: null` because DLG city pages carry no edition date.
 */
export function parseKyDlgCityPageHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): ParsedKyDlgCityPage | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cityFromSection = readLabelValue($, '#LeftSection', 'city name:');
  const h1City = words($('h1').first().text())
    .replace(/^City\s+of\s+/iu, '')
    .trim();
  const cityName = cityFromSection ?? (h1City !== '' ? h1City : null);
  if (cityName === null || UNINCORPORATED_MARKER.test(cityName)) return null;

  const rawCounty = readLabelValue($, '#RightSection', 'county:');
  const county =
    rawCounty !== null && /^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(rawCounty)
      ? rawCounty.replace(/\s+County$/iu, '').trim()
      : null;
  const govType = readLabelValue($, '#RightSection', 'gov. type:');

  const desktopTable = $('div#BigOnly table').first();
  if (desktopTable.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const tr of desktopTable.find('tr').toArray()) {
    const cells = $(tr).children('td');
    if (cells.length < 3) continue;
    const first = words(cells.eq(0).text());
    const last = words(cells.eq(1).text());
    const rawTitle = words(cells.eq(2).text());
    // Skip header row (`FIRST NAME | LAST NAME | TITLE`).
    if (first.toUpperCase() === 'FIRST NAME' && last.toUpperCase() === 'LAST NAME') continue;

    const spec = classifyKyDlgCityTitle(rawTitle, govType);
    if (spec === null) continue;

    const rawName = cleanPersonName(`${first} ${last}`);
    if (rawName === '' || BLOCKED_NAME.test(rawName)) continue;

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${cityName} | ${rawTitle} | ${rawName}`);
      continue;
    }

    const dedupKey = `${cityName.toLowerCase()}|${spec.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: KY_DLG_CITIES.key,
        unit: { state: 'KY', name: cityName, kind: 'city', county },
        officeTitle: spec.officeTitle,
        bodyName: spec.bodyName,
        holder,
        role: spec.role,
        selection: 'elected',
        formOfGovernment: govType,
        sourceUrl: source.sourceUrl,
        quote: words(`${cityName} | ${rawTitle} | ${holder.full}`),
        readOn: source.readOn,
        asOf: null,
      }),
    );
  }

  rows.sort(
    (a, b) =>
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );

  return {
    cityName,
    county,
    govType,
    rows,
    unread: withoutContact(unread),
  };
}

async function fetchCityList(ctx: RunContext): Promise<FetchedBody> {
  const result = await ctx.fetcher.fetch({
    url: KY_DLG_CITY_LIST_URL,
    class: 'adapter',
    method: 'POST',
    body: CITY_LIST_POST_BODY,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    maxBytes: MAX_LIST_BYTES,
    state: 'KY',
  });
  if (result.kind === 'not_modified') return { kind: 'fetch_error', url: KY_DLG_CITY_LIST_URL };
  if (result.kind !== 'ok') return failureOf(KY_DLG_CITY_LIST_URL, result);
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return { kind: 'fetch_error', url: KY_DLG_CITY_LIST_URL };
  return {
    kind: 'ok',
    url: KY_DLG_CITY_LIST_URL,
    finalUrl: result.finalUrl,
    bytes,
    contentType: result.contentType,
  };
}

/**
 * Fetches the Kentucky DLG Municipal Listing and reads each city's Mayor and Council / Commission
 * members through the fetcher, stripping all personal contact fields.
 */
export async function readKyDlgCities(
  ctx: RunContext,
  opts?: { readonly maxCities?: number },
): Promise<DirectoryRead> {
  const directory = KY_DLG_CITIES.key;
  const listRes = await fetchCityList(ctx);
  if (listRes.kind !== 'ok') return readFailure(directory, listRes);

  const listHtml = new TextDecoder('utf-8').decode(listRes.bytes);
  const links = parseKyDlgCityListHtml(listHtml, listRes.finalUrl);
  if (links.length === 0) {
    return { kind: 'format', directory, url: listRes.finalUrl };
  }

  const limit =
    opts?.maxCities !== undefined ? Math.min(opts.maxCities, links.length) : links.length;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let pages = 1;

  for (const link of links.slice(0, limit)) {
    const cityRes = await fetchBody(ctx, link.url, {
      class: 'adapter',
      maxBytes: MAX_CITY_BYTES,
      state: 'KY',
    });
    if (cityRes.kind !== 'ok') {
      if (cityRes.kind === 'refused') refused.push(link.url);
      else failed.push(link.url);
      continue;
    }
    pages += 1;
    const html = new TextDecoder('utf-8').decode(cityRes.bytes);
    const parsed = parseKyDlgCityPageHtml(html, {
      sourceUrl: link.url,
      readOn: ctx.today,
    });
    if (parsed === null) continue;
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );

  const clean = cleanRows(allRows);
  if (clean.rows.length === 0) {
    return { kind: 'format', directory, url: KY_DLG_CITY_HOME_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pages, clean.droppedContact, allUnread.length),
    refused,
    failed,
    unreadLines: withoutContact(allUnread),
  };
}
