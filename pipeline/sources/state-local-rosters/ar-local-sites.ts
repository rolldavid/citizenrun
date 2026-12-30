// Arkansas direct county Quorum Court and municipal council website reader (`ar-local-sites`).
//
// Reads the verified direct official websites in `data/ar-local-official-sites.json`:
// 1. Five live county Quorum Court pages (Greene, Logan, Cleburne, Franklin, and Sevier counties:
//    51 Justices of the Peace), avoiding the unreliable `portal.arkansas.gov/counties` portal.
// 2. Open Arkansas municipal `.gov` council sites (68 deduplicated live cities/towns).
//
// Turnover, unfiled-seat, and integrity rules:
// - All Arkansas Justice of the Peace and most municipal council terms end on 2026-12-31. Pages
//   read before 2027-01-04 carry the outgoing 2025-2026 court/council (`termEnd: '2026-12-31'`);
//   pages read on or after 2027-01-04 (and refreshed 2027-02-01 and monthly thereafter) record the
//   current read date and term.
// - Rejects `portal.arkansas.gov` URLs, 114-byte stub pages, and parked/suspicious domains.
// - Never writes `"vacant"` when nobody filed for a council seat; records an explicit
//   `unfiledSeats` signal leaving the holder open instead.
// - Strips all personal contact data immediately in memory (`cleanRows`).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { z } from 'zod';
import { isSuspiciousPage } from '../../crawlers/domain-guard.ts';
import { readMembers } from '../../crawlers/parsers/bodies/members.ts';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { textKeys } from '../../extract/grounding.ts';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { stripArCandidateTitles } from './ar-county-unopposed-notices.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';

export const SOURCE_IDS = ['ar-local-sites'] as const;

export const AR_LOCAL_SITES_KEY = 'ar-local-sites';
export const AR_JP_TURNOVER_REFRESH_DATE = '2027-01-04';
export const AR_JP_SECOND_REFRESH_DATE = '2027-02-01';
export const AR_PRE_2027_TERM_END = '2026-12-31';

export const AR_LOCAL_SITES: DirectorySource = {
  key: AR_LOCAL_SITES_KEY,
  state: 'AR',
  name: 'Arkansas Direct County Quorum Court and Municipal Council Pages',
  publisher: 'Arkansas County and Municipal Governments',
  url: 'https://greenecounty.arkansas.gov/elected-officials/',
  hosts: [
    'greenecounty.arkansas.gov',
    'logancountyark.org',
    'cleburnear.countycommons.us',
    'franklincountyar.gov',
    'www.seviercountyar.org',
  ],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://greenecounty.arkansas.gov/elected-officials/',
    sentence:
      'Direct official Arkansas county Quorum Court pages (Greene, Logan, Cleburne, Franklin, Sevier) and live municipal .gov council websites; excludes portal.arkansas.gov/counties, refuses stub/parked pages, never labels unfiled seats as vacant, and strips all contact fields.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Reads five direct Arkansas county Quorum Court pages (51 Justices of the Peace) and verified live .gov municipal council websites from data/ar-local-official-sites.json; enforces 2027-01-04 turnover refresh awareness, blocks portal.arkansas.gov, and strips all personal contact data.',
};

const MAX_PAGE_BYTES = 2_500_000;
const MIN_PAGE_BYTES = 200;
const DEFAULT_PACE_MS = 1_000;

const ArCountySiteSchema = z.strictObject({
  county: z.string().min(3),
  geoid: z.string().regex(/^05\d{3}$/u),
  url: z.url(),
  fallbackUrl: z.url(),
  expectedJustices: z.number().int().min(9).max(15),
});

const ArCitySiteSchema = z.strictObject({
  city: z.string().min(2),
  county: z.string().min(3),
  officeSlug: z.string().min(3),
  seats: z.number().int().min(3).max(15).nullable(),
  url: z.url(),
});

const ArLocalSitesRegistrySchema = z.strictObject({
  version: z.literal(1),
  verified_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  counties: z.array(ArCountySiteSchema),
  cities: z.array(ArCitySiteSchema),
});

export type ArCountySiteEntry = z.infer<typeof ArCountySiteSchema>;
export type ArCitySiteEntry = z.infer<typeof ArCitySiteSchema>;
export type ArLocalSitesRegistry = z.infer<typeof ArLocalSitesRegistrySchema>;

let cachedRegistry: ArLocalSitesRegistry | null = null;

/** Loads the verified Arkansas county and municipal site list from `data/ar-local-official-sites.json`. */
export async function loadArLocalOfficialSites(): Promise<ArLocalSitesRegistry> {
  if (cachedRegistry !== null) return cachedRegistry;
  const raw = await readFile(join(dataDir(), 'ar-local-official-sites.json'), 'utf8');
  cachedRegistry = ArLocalSitesRegistrySchema.parse(JSON.parse(raw));
  return cachedRegistry;
}

/**
 * Returns `true` when `rawUrl` points to the unreliable Arkansas state county portal
 * (`portal.arkansas.gov/counties`), which must never be used to source county officers or JPs.
 */
export function isBlockedArStatePortalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === 'portal.arkansas.gov' || host === 'www.portal.arkansas.gov';
  } catch {
    return true;
  }
}

const EXCLUDED_AR_STAFF_RE =
  /\b(?:city\s+clerk|town\s+clerk|recorder|treasurer|city\s+attorney|police\s+chief|fire\s+chief|public\s+works|water\s+superintendent|code\s+enforcement|building\s+inspector|animal\s+control|city\s+planner|administrative\s+assistant|deputy|staff|secretary|webmaster|contact\s+us)\b/iu;

const NO_FILER_RE = /\b(?:no\s+candidate(?:\s+filed)?|no\s+filer|none\s+filed|unfiled)\b/iu;

const JP_DISTRICT_LINE_RE =
  /\b(?:justice\s+of\s+the\s+peace|j\.?p\.?|district|dist\.?)\s*(?:no\.?|#)?\s*(\d{1,2})\s*[:–—,-]\s*(.+)$/iu;

const NAME_THEN_JP_DISTRICT_RE =
  /^([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\s*[,–—-]\s*(?:justice\s+of\s+the\s+peace|j\.?p\.?|district|dist\.?)\s*(?:no\.?|#)?\s*(\d{1,2})\b/iu;

export type ArQuorumCourtParseResult = {
  readonly status: 'ok' | 'blocked_portal' | 'stub_or_suspicious' | 'fewer_than_nine' | 'empty';
  readonly rows: readonly DirectoryRow[];
  readonly districtCount: number;
  readonly isPre2027Court: boolean;
  readonly droppedPiiCount: number;
};

/**
 * Parses an Arkansas county Quorum Court page (Greene, Logan, Cleburne, Franklin, or Sevier) into
 * Justice of the Peace `DirectoryRow` entries keyed by district number. Refuses
 * `portal.arkansas.gov`, stub/parked pages, and sets `termEnd: '2026-12-31'` when read before the
 * January 4, 2027 turnover date.
 */
export function parseArCountyQuorumCourtPage(
  html: string,
  countyEntry: ArCountySiteEntry,
  sourceUrl: string,
  readOn: string,
): ArQuorumCourtParseResult {
  if (isBlockedArStatePortalUrl(sourceUrl)) {
    return {
      status: 'blocked_portal',
      rows: [],
      districtCount: 0,
      isPre2027Court: false,
      droppedPiiCount: 0,
    };
  }
  if (Buffer.byteLength(html, 'utf8') < MIN_PAGE_BYTES) {
    return {
      status: 'stub_or_suspicious',
      rows: [],
      districtCount: 0,
      isPre2027Court: false,
      droppedPiiCount: 0,
    };
  }
  const pageText = extractHtmlText(html);
  if (words(pageText).length < 20 || isSuspiciousPage(pageText)) {
    return {
      status: 'stub_or_suspicious',
      rows: [],
      districtCount: 0,
      isPre2027Court: false,
      droppedPiiCount: 0,
    };
  }

  const byDistrict = new Map<
    string,
    { readonly district: string; readonly holder: HolderName; readonly quote: string }
  >();

  const tryAddJp = (districtNum: string, rawName: string, rawQuote: string): void => {
    const num = Number(districtNum);
    if (!Number.isInteger(num) || num < 1 || num > 15) return;
    const scrubbed = words(
      scrubPiiText(rawName)
        .text.replace(/\b\d{3}-\d{4}\b/gu, '')
        .replace(/\(\s*[,;:\s-]*\)/gu, ' ')
        .replace(/[,;:\s-]+$/u, ''),
    );
    const cleaned = stripArCandidateTitles(scrubbed);
    if (cleaned === '' || containsPii(cleaned) || EXCLUDED_AR_STAFF_RE.test(cleaned)) return;
    if (/\b(?:vacant|vacancy|tbd|open|none)\b/iu.test(cleaned)) return;
    const holder = holderName(cleaned);
    if (!holder?.first || !holder.last || hasUnsafeComma(cleaned, holder)) return;
    const seatKey = `District ${String(num)}`;
    const scrubbedQuote = words(
      scrubPiiText(rawQuote)
        .text.replace(/\b\d{3}-\d{4}\b/gu, '')
        .replace(/\(\s*[,;:\s-]*\)/gu, ' ')
        .replace(/[,;:\s-]+$/u, ''),
    );
    if (!byDistrict.has(seatKey)) {
      byDistrict.set(seatKey, {
        district: seatKey,
        holder,
        quote: scrubbedQuote.slice(0, 180),
      });
    }
  };

  // Strategy 1: HTML tables with district + name columns.
  const $ = load(html);
  $('table tr').each((_idx, tr) => {
    const cells = $(tr)
      .children('td, th')
      .toArray()
      .map((c) => words(scrubPiiText($(c).text()).text));
    if (cells.length < 2) return;
    const joined = cells.join(' | ');
    const d0 = /(?:district|dist\.?|j\.?p\.?)\s*(?:no\.?|#)?\s*(\d{1,2})\b/iu.exec(cells[0] ?? '');
    const d1 = /(?:district|dist\.?|j\.?p\.?)\s*(?:no\.?|#)?\s*(\d{1,2})\b/iu.exec(cells[1] ?? '');
    if (d0?.[1] && cells[1]) {
      tryAddJp(d0[1], cells[1], joined);
    } else if (d1?.[1] && cells[0]) {
      tryAddJp(d1[1], cells[0], joined);
    }
  });

  // Strategy 2: Structured text lines (`District 1: Jane Doe` or `Jane Doe - JP District 1`).
  for (const rawLine of pageText.split(/\r?\n/u)) {
    const line = words(scrubPiiText(rawLine).text);
    if (line === '') continue;
    const m1 = JP_DISTRICT_LINE_RE.exec(line);
    if (m1?.[1] && m1[2]) {
      tryAddJp(m1[1], m1[2], line);
      continue;
    }
    const m2 = NAME_THEN_JP_DISTRICT_RE.exec(line);
    if (m2?.[1] && m2[2]) {
      tryAddJp(m2[2], m2[1], line);
    }
  }

  if (byDistrict.size === 0) {
    return {
      status: 'empty',
      rows: [],
      districtCount: 0,
      isPre2027Court: readOn < AR_JP_TURNOVER_REFRESH_DATE,
      droppedPiiCount: 0,
    };
  }

  const isPre2027Court = readOn < AR_JP_TURNOVER_REFRESH_DATE;
  const countyShort = countyEntry.county.replace(/\s+County$/iu, '');
  const rawRows: DirectoryRow[] = [];

  for (const jp of byDistrict.values()) {
    const row = directoryRow({
      directory: AR_LOCAL_SITES_KEY,
      unit: {
        state: 'AR',
        kind: 'county',
        name: countyEntry.county,
        county: countyShort,
      },
      officeTitle: 'Justice of the Peace',
      bodyName: 'Quorum Court',
      seat: jp.district,
      holder: jp.holder,
      role: 'Justice of the Peace',
      termEnd: isPre2027Court ? AR_PRE_2027_TERM_END : null,
      selection: 'elected',
      asOf: readOn,
      readOn,
      sourceUrl,
      quote: `${countyEntry.county} Quorum Court (${readOn}): ${jp.quote}`,
    });
    if (!rowCarriesContact(row)) {
      rawRows.push(row);
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    status: cleaned.rows.length < 9 ? 'fewer_than_nine' : 'ok',
    rows: cleaned.rows,
    districtCount: cleaned.rows.length,
    isPre2027Court,
    droppedPiiCount: cleaned.droppedContact,
  };
}

/** Discovers the most likely council/government page URL from an Arkansas municipal homepage. */
export function discoverArCouncilLink(html: string, baseUrl: string): string | null {
  const $ = load(html);
  let baseHost: string;
  try {
    baseHost = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }

  let bestUrl: string | null = null;
  let bestScore = -1;

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '' || /^(?:mailto:|tel:|javascript:|#)/iu.test(href)) return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (resolved.hostname.toLowerCase() !== baseHost) return;
    if (isBlockedArStatePortalUrl(resolved.href)) return;

    const hay = `${resolved.pathname} ${words($(el).text())}`.toLowerCase();
    let score = 0;
    if (/\b(?:city-?council|town-?council|council-?members?|aldermen|alderman)\b/u.test(hay)) {
      score += 10;
    } else if (/\bcouncil\b/u.test(hay)) {
      score += 7;
    } else if (
      /\b(?:elected-?officials?|governing-?body|mayor-?and-?council|government)\b/u.test(hay)
    ) {
      score += 4;
    }
    if (score > bestScore) {
      bestScore = score;
      bestUrl = resolved.href;
    }
  });

  return bestScore > 0 ? bestUrl : null;
}

export type ArCityCouncilParseResult = {
  readonly status: 'ok' | 'stub_or_suspicious' | 'held_overflow' | 'empty';
  readonly rows: readonly DirectoryRow[];
  readonly unfiledSeats: readonly string[];
  readonly droppedPiiCount: number;
};

/**
 * Parses an Arkansas municipal council page into contact-free `DirectoryRow` records. Refuses
 * 114-byte stub pages and parked domains, strips staff roles, enforces board capacity, and records
 * explicit `unfiledSeats` without ever writing `"vacant"` where nobody filed.
 */
export function parseArCityCouncilPage(
  html: string,
  cityEntry: ArCitySiteEntry,
  sourceUrl: string,
  readOn: string,
): ArCityCouncilParseResult {
  if (isBlockedArStatePortalUrl(sourceUrl) || Buffer.byteLength(html, 'utf8') < MIN_PAGE_BYTES) {
    return { status: 'stub_or_suspicious', rows: [], unfiledSeats: [], droppedPiiCount: 0 };
  }
  const pageText = extractHtmlText(html);
  if (words(pageText).length < 20 || isSuspiciousPage(pageText)) {
    return { status: 'stub_or_suspicious', rows: [], unfiledSeats: [], droppedPiiCount: 0 };
  }

  const unfiledSeats: string[] = [];
  for (const rawLine of pageText.split(/\r?\n/u)) {
    const line = words(scrubPiiText(rawLine).text);
    if (NO_FILER_RE.test(line)) {
      unfiledSeats.push(line.slice(0, 120));
    }
  }

  const found = new Map<
    string,
    {
      readonly holder: HolderName;
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly role: string;
      readonly seat: string | null;
      readonly quote: string;
    }
  >();

  const addMember = (
    rawName: string,
    rawRole: string | null,
    rawSeat: string | null,
    rawQuote: string,
  ): void => {
    const scrubbedName = scrubPiiText(rawName).text;
    const scrubbedRole = rawRole ? scrubPiiText(rawRole).text : '';
    if (EXCLUDED_AR_STAFF_RE.test(scrubbedRole) || EXCLUDED_AR_STAFF_RE.test(scrubbedName)) return;
    if (/\b(?:vacant|vacancy|no\s+candidate|unfilled|open\s+seat)\b/iu.test(scrubbedName)) return;

    const cleanedName = stripArCandidateTitles(scrubbedName);
    if (cleanedName === '' || containsPii(cleanedName)) return;
    const holder = holderName(cleanedName);
    if (!holder?.first || !holder.last || hasUnsafeComma(cleanedName, holder)) return;

    const isMayor = /\bmayor\b/iu.test(scrubbedRole) && !/\bvice\s+mayor\b/iu.test(scrubbedRole);
    const key = `${isMayor ? 'mayor' : 'council'}|${holder.first.toLowerCase()}|${holder.last.toLowerCase()}`;
    if (!found.has(key)) {
      found.set(key, {
        holder,
        officeTitle: isMayor ? 'Mayor' : 'City Council Member',
        bodyName: isMayor ? null : 'City Council',
        role: isMayor ? 'Mayor' : scrubbedRole !== '' ? scrubbedRole : 'Council Member',
        seat: rawSeat,
        quote: words(scrubPiiText(rawQuote).text).slice(0, 180),
      });
    }
  };

  // Structured ward/position lines first.
  const wardLineRe =
    /^(Ward\s+\d+(?:,\s*Pos(?:ition)?\.?\s*\d+)?|Position\s+\d+|Mayor|Alderman|Alderwoman|Council\s*Member)\s*[:–—,-]\s*(.+)$/iu;
  for (const rawLine of pageText.split(/\r?\n/u)) {
    const line = words(scrubPiiText(rawLine).text);
    if (line === '' || NO_FILER_RE.test(line)) continue;
    const m = wardLineRe.exec(line);
    if (m?.[1] && m[2]) {
      const prefix = words(m[1]);
      const seat = /\b(?:ward|pos)/iu.test(prefix) ? prefix : null;
      const role = seat !== null ? 'Council Member' : prefix;
      addMember(m[2], role, seat, line);
    }
  }

  // Fallback to generic body member parser when a council heading is present.
  if (
    found.size === 0 &&
    /\b(?:city\s+council|town\s+council|aldermen|alderman)\b/iu.test(pageText)
  ) {
    const generic = readMembers(html, sourceUrl, textKeys(pageText));
    for (const member of generic.members) {
      addMember(member.name.full, member.role, null, member.quote);
    }
  }

  const councilMembers = [...found.values()].filter((m) => m.officeTitle !== 'Mayor');
  if (cityEntry.seats !== null && councilMembers.length > cityEntry.seats) {
    return { status: 'held_overflow', rows: [], unfiledSeats, droppedPiiCount: 0 };
  }

  if (found.size === 0) {
    return { status: 'empty', rows: [], unfiledSeats, droppedPiiCount: 0 };
  }

  const isPre2027 = readOn < AR_JP_TURNOVER_REFRESH_DATE;
  const countyShort = cityEntry.county.replace(/\s+County$/iu, '');
  const rawRows: DirectoryRow[] = [];

  for (const m of found.values()) {
    const row = directoryRow({
      directory: AR_LOCAL_SITES_KEY,
      unit: {
        state: 'AR',
        kind: 'city',
        name: cityEntry.city,
        county: countyShort,
      },
      officeTitle: m.officeTitle,
      bodyName: m.bodyName,
      seat: m.seat,
      holder: m.holder,
      role: m.role,
      termEnd: isPre2027 ? AR_PRE_2027_TERM_END : null,
      selection: 'elected',
      asOf: readOn,
      readOn,
      sourceUrl,
      quote: `${cityEntry.city} (${readOn}): ${m.quote}`,
    });
    if (!rowCarriesContact(row)) {
      rawRows.push(row);
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    status: cleaned.rows.length > 0 ? 'ok' : 'empty',
    rows: cleaned.rows,
    unfiledSeats,
    droppedPiiCount: cleaned.droppedContact,
  };
}

async function streamArSiteHtml(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly url: string; readonly html: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string; readonly networkError?: boolean }
> {
  if (isBlockedArStatePortalUrl(url)) return { kind: 'fetch_error', url };
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'AR',
      maxBytes: MAX_PAGE_BYTES,
      transientStream: true,
      followRedirect: (next) => !isBlockedArStatePortalUrl(next),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    const fail = failureOf(url, res);
    if (fail.kind === 'fetch_error' && res.kind === 'error' && res.reason === 'network') {
      return { ...fail, networkError: true };
    }
    return fail;
  }
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  if (isBlockedArStatePortalUrl(res.finalUrl)) return { kind: 'fetch_error', url: res.finalUrl };
  return {
    kind: 'ok',
    url: res.finalUrl,
    html: Buffer.from(Buffer.concat(chunks)).toString('utf8'),
  };
}

export type ReadArLocalSitesOptions = {
  readonly counties?: readonly ArCountySiteEntry[];
  readonly cities?: readonly ArCitySiteEntry[];
  readonly maxCities?: number;
  readonly paceMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number): Promise<void> =>
  ms <= 0
    ? Promise.resolve()
    : new Promise((resolve) => {
        setTimeout(resolve, ms);
      });

/**
 * Fetches and parses the 5 direct Arkansas county Quorum Court pages (51 JPs) and verified open
 * Arkansas municipal `.gov` council sites from `data/ar-local-official-sites.json`.
 */
export async function readArLocalSites(
  ctx: RunContext,
  options: ReadArLocalSitesOptions = {},
): Promise<DirectoryRead> {
  const directory = AR_LOCAL_SITES_KEY;
  const registry =
    options.counties !== undefined && options.cities !== undefined
      ? { counties: options.counties, cities: options.cities }
      : await loadArLocalOfficialSites();
  const counties = options.counties ?? registry.counties;
  const cities = (options.cities ?? registry.cities).slice(
    0,
    Math.max(0, options.maxCities ?? (options.cities ?? registry.cities).length),
  );
  const paceMs = options.paceMs ?? DEFAULT_PACE_MS;
  const sleep = options.sleep ?? defaultSleep;

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedPii = 0;
  let requests = 0;
  let consecutiveNetworkErrors = 0;
  let lastWasNetworkError = false;
  let networkOffline = false;

  const pace = async (): Promise<void> => {
    if (requests > 0 && paceMs > 0 && !lastWasNetworkError) await sleep(paceMs);
    requests += 1;
  };

  const recordOutcome = (
    outcome:
      | { readonly kind: 'ok' }
      | { readonly kind: 'refused' }
      | { readonly kind: 'deferred' }
      | { readonly kind: 'fetch_error'; readonly networkError?: boolean },
  ): boolean => {
    if (outcome.kind === 'fetch_error' && outcome.networkError === true) {
      lastWasNetworkError = true;
      consecutiveNetworkErrors += 1;
      return documents === 0 && consecutiveNetworkErrors >= 3;
    }
    lastWasNetworkError = false;
    consecutiveNetworkErrors = 0;
    return false;
  };

  for (const county of counties) {
    await pace();
    let res = await streamArSiteHtml(ctx, county.url);
    networkOffline = recordOutcome(res);
    if (!networkOffline && res.kind === 'fetch_error' && county.fallbackUrl !== county.url) {
      await pace();
      res = await streamArSiteHtml(ctx, county.fallbackUrl);
      networkOffline = recordOutcome(res);
    }
    if (res.kind === 'deferred') break;
    if (res.kind === 'refused') {
      refused.push(res.url);
      continue;
    }
    if (res.kind !== 'ok') {
      failed.push(county.url);
      if (networkOffline) break;
      continue;
    }

    documents += 1;
    const parsed = parseArCountyQuorumCourtPage(res.html, county, res.url, ctx.today);
    droppedPii += parsed.droppedPiiCount;
    if (parsed.rows.length > 0) {
      allRows.push(...parsed.rows);
    }
    if (parsed.status === 'fewer_than_nine') {
      unreadLines.push(
        `AR ${county.county} Quorum Court alarm: parsed ${String(parsed.districtCount)} districts (< 9)`,
      );
    } else if (parsed.status !== 'ok') {
      unreadLines.push(`AR ${county.county}: ${parsed.status}`);
    }
  }

  for (const city of cities) {
    if (networkOffline) break;
    await pace();
    const homeRes = await streamArSiteHtml(ctx, city.url);
    networkOffline = recordOutcome(homeRes);
    if (homeRes.kind === 'deferred') break;
    if (homeRes.kind === 'refused') {
      refused.push(homeRes.url);
      continue;
    }
    if (homeRes.kind !== 'ok') {
      failed.push(city.url);
      if (networkOffline) break;
      continue;
    }

    documents += 1;
    let targetUrl = homeRes.url;
    let targetHtml = homeRes.html;
    let parsed = parseArCityCouncilPage(targetHtml, city, targetUrl, ctx.today);

    if (parsed.status === 'empty') {
      const councilLink = discoverArCouncilLink(homeRes.html, homeRes.url);
      if (councilLink !== null && councilLink !== homeRes.url) {
        await pace();
        const subRes = await streamArSiteHtml(ctx, councilLink);
        if (subRes.kind === 'ok') {
          documents += 1;
          targetUrl = subRes.url;
          targetHtml = subRes.html;
          parsed = parseArCityCouncilPage(targetHtml, city, targetUrl, ctx.today);
        }
      }
    }

    droppedPii += parsed.droppedPiiCount;
    if (parsed.status === 'ok') {
      allRows.push(...parsed.rows);
    } else if (parsed.status !== 'empty') {
      unreadLines.push(`AR ${city.city}: ${parsed.status}`);
    }
    for (const unfiled of parsed.unfiledSeats) {
      unreadLines.push(`AR ${city.city} unfiled seat (holder left open, not vacant): ${unfiled}`);
    }
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedPii + cleaned.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines,
  };
}
