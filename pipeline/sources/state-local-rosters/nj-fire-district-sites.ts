// New Jersey Fire District free directory and official commissioner site reader
// (`nj-fire-district-sites`).
//
// Reads the free directory at `https://www.njfiredistricts.org/` (177 entries across 37 pages)
// together with the verified district commissioner sites in `data/nj-fire-district-sites.json`.
// Makes zero paid search calls.
//
// Critical contamination and integrity guards:
// - Rejects the shared `ContactUs.aspx` placeholder URL on `njfiredistricts.org` (which otherwise
//   redirects/links to Franklin Township Fire District 2 and contaminates 38 unrelated boards).
// - Verifies each fetched commissioner page carries the district's municipality stem (and district
//   number when the municipality has multiple fire districts) before attributing any names.
// - Detects and drops identical 5-person commissioner rosters appearing across unrelated districts
//   so a shared fallback/template page can never copy one district's board into another.
// - Excludes operational fire officers (Fire Chief, Deputy Chief, Captain, Lieutenant, Fire
//   Official) and appointed staff/advisors (Solicitor, Attorney, Auditor, Administrator).
// - Enforces the statutory 5-seat cap (N.J.S.A. 40A:14-70(a)), holding boards with >5 names.
// - Strips all personal contact data in memory and verifies every row through `cleanRows`.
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
export {
  NJ_FIRE_CHRON_2027_URL,
  NJ_FIRE_UNVERIFIED_GUIDANCE_PREFIX,
  NJ_PROVEN_FEBRUARY_FIRE_DISTRICTS,
  NJ_PROVEN_NOVEMBER_FIRE_DISTRICTS,
  extractNjNovemberFireDistrictsFromResults,
  resolveAllNjFireDistrictSchedules,
  resolveNjFireDistrictSchedule,
} from './nj-fire-schedules.ts';
export type {
  NjFireScheduleProof,
  NjFireScheduleResolution,
  NjFireScheduleStatus,
} from './nj-fire-schedules.ts';

export const SOURCE_IDS = ['nj-fire-district-sites'] as const;

export const NJ_FIRE_DISTRICT_SITES_KEY = 'nj-fire-district-sites';
export const NJ_FIRE_DIRECTORY_URL = 'https://www.njfiredistricts.org/';
export const NJ_FIRE_BOARD_MAX_SEATS = 5;

export const NJ_FIRE_DISTRICT_SITES: DirectorySource = {
  key: NJ_FIRE_DISTRICT_SITES_KEY,
  state: 'NJ',
  name: 'New Jersey Fire Districts Free Directory and Official Commissioner Pages',
  publisher: 'New Jersey Association of Fire Districts and Local Boards of Fire Commissioners',
  url: NJ_FIRE_DIRECTORY_URL,
  hosts: ['www.njfiredistricts.org', 'njfiredistricts.org'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: NJ_FIRE_DIRECTORY_URL,
    sentence:
      'Public directory of New Jersey Boards of Fire Commissioners and official district commissioner pages; rejects shared ContactUs.aspx placeholders, verifies district identity, enforces the 5-seat N.J.S.A. 40A:14-70 cap, and strips all personal contact fields.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Reads njfiredistricts.org free directory listings and verified New Jersey fire district commissioner sites from data/nj-fire-district-sites.json without paid search APIs; blocks ContactUs.aspx placeholders and cross-district roster contamination, excludes fire chiefs and staff, enforces 5-seat capacity, and strips PII.',
};

const MAX_PAGE_BYTES = 2_500_000;
const DEFAULT_PACE_MS = 1_000;

const NjFireDistrictSiteSchema = z.strictObject({
  unitKey: z.string().regex(/^census:\d{6}$/u),
  officeSlug: z.string().min(3),
  board: z.string().min(3),
  county: z.string().min(3),
  seats: z.number().int().min(1).max(NJ_FIRE_BOARD_MAX_SEATS),
  url: z.url(),
  sourceOrigin: z.enum(['free_directory', 'verified_district_site']),
});

const NjFireDistrictSitesFileSchema = z.strictObject({
  version: z.literal(1),
  verified_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  directory_url: z.url(),
  districts: z.array(NjFireDistrictSiteSchema),
});

export type NjFireDistrictSiteEntry = z.infer<typeof NjFireDistrictSiteSchema>;

let cachedSites: readonly NjFireDistrictSiteEntry[] | null = null;

/** Loads the verified New Jersey fire district website registry from `data/nj-fire-district-sites.json`. */
export async function loadNjFireDistrictSites(): Promise<readonly NjFireDistrictSiteEntry[]> {
  if (cachedSites !== null) return cachedSites;
  const raw = await readFile(join(dataDir(), 'nj-fire-district-sites.json'), 'utf8');
  const parsed = NjFireDistrictSitesFileSchema.parse(JSON.parse(raw));
  cachedSites = parsed.districts.filter((d) => !isNjFirePlaceholderUrl(d.url));
  return cachedSites;
}

const PLACEHOLDER_PATH_RE =
  /^\/(?:contactus|contact|about|default|home|index|directory|links|members)\.aspx$/iu;

/**
 * Returns `true` when `rawUrl` is the known shared `njfiredistricts.org/ContactUs.aspx`
 * placeholder or a top-level generic directory page that does not belong to a specific district.
 */
export function isNjFirePlaceholderUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return true;
  const trimmed = rawUrl.trim();
  if (trimmed === '') return true;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return true;
  const host = parsed.hostname.toLowerCase().replace(/^www\./u, '');
  const path = parsed.pathname.replace(/\/+$/u, '');
  if (host === 'njfiredistricts.org') {
    if (path === '' || PLACEHOLDER_PATH_RE.test(path)) return true;
    // Allow district-specific subpaths such as /HowellFireDistrict3/Home.aspx or /wallfiredistrict3/Home.aspx.
    const segments = path.split('/').filter(Boolean);
    if (segments.length === 0) return true;
    if (/^(?:contactus|contact|about|directory|news|events|links)/iu.test(segments[0] ?? '')) {
      return true;
    }
  }
  if (/contactus\.aspx$/iu.test(path)) return true;
  return false;
}

export type NjFireDirectoryListing = {
  readonly boardName: string;
  readonly county: string | null;
  readonly websiteUrl: string | null;
  readonly rejectedPlaceholder: boolean;
};

/**
 * Parses one directory listing page from `https://www.njfiredistricts.org/` into fire district
 * website entries, explicitly rejecting `ContactUs.aspx` and generic placeholder links.
 */
export function parseNjFireDirectoryPage(
  html: string,
  baseUrl = NJ_FIRE_DIRECTORY_URL,
): readonly NjFireDirectoryListing[] {
  const $ = load(html);
  const out: NjFireDirectoryListing[] = [];
  const seen = new Set<string>();

  $('tr, .district-entry, .directory-item, li').each((_idx, el) => {
    const text = words($(el).text());
    if (!/\bfire\s+dist(?:rict)?\b/iu.test(text)) return;

    const cells = $(el).children('td');
    const rawBoard =
      cells.length > 0
        ? words(cells.eq(0).text())
        : words($(el).find('h2, h3, strong, a').first().text());
    if (rawBoard === '' || !/\bfire\s+dist(?:rict)?\b/iu.test(rawBoard)) return;
    if (containsPii(rawBoard)) return;

    const countyCell = cells.length >= 2 ? words(cells.eq(1).text()) : '';
    const countyMatch = /\b([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+County\b/iu.exec(
      countyCell !== '' ? countyCell : text,
    );
    const county = countyMatch?.[1] ? `${words(countyMatch[1])} County` : null;

    let href = '';
    $(el)
      .find('a[href]')
      .each((_aIdx, a) => {
        if (href !== '') return;
        const rawHref = $(a).attr('href')?.trim() ?? '';
        if (rawHref === '' || /^(?:mailto:|tel:|javascript:|#)/iu.test(rawHref)) return;
        href = rawHref;
      });

    let resolvedUrl: string | null = null;
    if (href !== '') {
      try {
        resolvedUrl = new URL(href, baseUrl).href;
      } catch {
        resolvedUrl = null;
      }
    }

    const rejectedPlaceholder = resolvedUrl !== null && isNjFirePlaceholderUrl(resolvedUrl);
    const websiteUrl = rejectedPlaceholder ? null : resolvedUrl;
    const dedupeKey = `${rawBoard.toLowerCase()}|${(county ?? '').toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    out.push({
      boardName: rawBoard,
      county,
      websiteUrl,
      rejectedPlaceholder,
    });
  });

  return out;
}

const NJ_STOP_WORDS = new Set([
  'fire',
  'district',
  'dist',
  'no',
  'number',
  'board',
  'of',
  'commissioners',
  'township',
  'twp',
  'borough',
  'boro',
  'city',
  'town',
  'village',
  'nj',
  'new',
  'jersey',
  'the',
]);

function extractDistrictIdentity(boardName: string): {
  readonly placeStems: readonly string[];
  readonly districtNumber: string | null;
} {
  const numMatch = /\b(?:district|dist\.?|zone)\s*(?:no\.?|number|#)?\s*(\d{1,2})\b/iu.exec(
    boardName,
  );
  const districtNumber = numMatch?.[1] ?? null;
  const stems = boardName
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/gu, ' ')
    .split(/\s+/u)
    .filter((tok) => tok.length >= 3 && !/^\d+$/u.test(tok) && !NJ_STOP_WORDS.has(tok));
  return { placeStems: stems, districtNumber };
}

/**
 * Verifies that fetched page text belongs to `district` (matching municipality stem and, when a
 * district number is present, not contradicting it with a different district number). Prevents
 * Franklin District 2 or another district's page from being attributed to the wrong board.
 */
export function pageMatchesNjFireDistrict(
  pageText: string,
  district: Pick<NjFireDistrictSiteEntry, 'board' | 'county'>,
): boolean {
  const lower = pageText.toLowerCase();
  const { placeStems, districtNumber } = extractDistrictIdentity(district.board);
  if (placeStems.length === 0) return false;

  const stemHits = placeStems.filter((stem) =>
    new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'iu').test(lower),
  );
  if (stemHits.length === 0) return false;
  if (placeStems.length >= 2 && stemHits.length < Math.min(2, placeStems.length)) {
    // Allow single-stem match when the first stem is distinctive (e.g. "buena" in "Buena Borough").
    if (!stemHits.includes(placeStems[0] ?? '')) return false;
  }

  if (districtNumber !== null) {
    const mentionedNums = new Set<string>();
    const re =
      /\b(?:fire\s+dist(?:rict)?|dist(?:rict)?|zone)\s*(?:no\.?|number|#)?\s*(\d{1,2})\b/giu;
    let m: RegExpExecArray | null;
    while ((m = re.exec(lower)) !== null) {
      if (m[1]) mentionedNums.add(m[1]);
    }
    if (mentionedNums.size > 0 && !mentionedNums.has(districtNumber)) {
      return false;
    }
  }
  return true;
}

const EXCLUDED_FIRE_STAFF_RE =
  /\b(?:fire\s+chief|deputy\s+chief|assistant\s+chief|battalion\s+chief|captain|lieutenant|fire\s+official|fire\s+marshal|fire\s+inspector|fire\s+prevention|solicitor|attorney|counsel|auditor|accountant|\bcpa\b|administrator|administrative\s+assistant|recording\s+secretary|business\s+administrator|qpa|purchasing\s+agent|engineer|mechanic|dispatcher|emt\b|paramedic|chief\s+of\s+department|line\s+officer)\b/iu;

const COMMISSIONER_ROLE_RE =
  /\b(chair(?:man|woman|person)?|vice\s*[- ]?chair(?:man|woman|person)?|president|vice\s*[- ]?president|secretary|treasurer|clerk|commissioner|board\s+member)\b/iu;

const LINE_ROLE_NAME_RE =
  /^(Chairman|Chairperson|Chairwoman|Chair|Vice\s*[- ]?Chair(?:man|woman|person)?|President|Vice\s*[- ]?President|Secretary|Treasurer|Clerk|Commissioner)\s*[:–—-]\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV))?)$/u;

const LINE_NAME_ROLE_RE =
  /^([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\s*[,–—-]\s*(Chairman|Chairperson|Chairwoman|Chair|Vice\s*[- ]?Chair(?:man|woman|person)?|President|Vice\s*[- ]?President|Secretary|Treasurer|Clerk|Commissioner)$/u;

const NON_PERSON_TOKEN_RE =
  /\b(?:vacant|vacancy|open\s+seat|unfilled|tbd|none|fire\s+company|fire\s+department|fire\s+district|commissioners?|station|engine|ladder|rescue|contact\s+us|home|about|meetings?|minutes|budget|audit|election|notice|public)\b/iu;

export type NjFireSiteParseResult = {
  readonly status: 'ok' | 'suspicious' | 'wrong_district' | 'held_overflow' | 'empty';
  readonly rows: readonly DirectoryRow[];
  readonly droppedPiiCount: number;
};

/**
 * Parses a single New Jersey Fire District commissioner page HTML into verified, contact-free
 * `DirectoryRow` records. Enforces district identity, excludes operational fire chiefs and
 * appointed advisors, enforces the 5-seat statutory board cap, and strips all PII.
 */
export function parseNjFireDistrictPage(
  html: string,
  district: NjFireDistrictSiteEntry,
  sourceUrl: string,
  readOn: string,
): NjFireSiteParseResult {
  if (isNjFirePlaceholderUrl(sourceUrl)) {
    return { status: 'wrong_district', rows: [], droppedPiiCount: 0 };
  }
  const pageText = extractHtmlText(html);
  if (words(pageText).length < 25 || isSuspiciousPage(pageText)) {
    return { status: 'suspicious', rows: [], droppedPiiCount: 0 };
  }
  if (!pageMatchesNjFireDistrict(pageText, district)) {
    return { status: 'wrong_district', rows: [], droppedPiiCount: 0 };
  }

  const found = new Map<
    string,
    { readonly holder: HolderName; readonly role: string; readonly quote: string }
  >();

  const cleanFragment = (raw: string): string =>
    words(
      scrubPiiText(raw)
        .text.replace(/\b\d{3}-\d{4}\b/gu, '')
        .replace(/\(\s*[,;:\s-]*\)/gu, ' ')
        .replace(/[,;:\s-]+$/u, ''),
    );

  const addCandidate = (rawName: string, rawRole: string | null, rawQuote: string): void => {
    const scrubbedName = cleanFragment(rawName);
    const scrubbedRole = rawRole ? cleanFragment(rawRole) : '';
    const scrubbedQuote = cleanFragment(rawQuote);
    if (scrubbedRole !== '' && EXCLUDED_FIRE_STAFF_RE.test(scrubbedRole)) return;
    if (EXCLUDED_FIRE_STAFF_RE.test(scrubbedName) || EXCLUDED_FIRE_STAFF_RE.test(scrubbedQuote)) {
      return;
    }
    if (NON_PERSON_TOKEN_RE.test(scrubbedName)) return;
    if (containsPii(scrubbedName) || containsPii(scrubbedRole)) return;

    const holder = holderName(scrubbedName);
    if (!holder?.first || !holder.last || hasUnsafeComma(scrubbedName, holder)) return;
    const roleMatch = COMMISSIONER_ROLE_RE.exec(scrubbedRole);
    const role = roleMatch?.[1] ? words(roleMatch[1]) : 'Commissioner';
    const key = `${holder.first.toLowerCase()}|${holder.last.toLowerCase()}`;
    if (!found.has(key)) {
      found.set(key, {
        holder,
        role,
        quote: words(scrubbedQuote).slice(0, 200),
      });
    }
  };

  // Strategy 1: Structured commissioner lines (`Role: Name` or `Name - Role`) inside board sections.
  const lines = pageText
    .split(/\r?\n/u)
    .map((l) => cleanFragment(l))
    .filter(Boolean);
  for (const line of lines) {
    if (EXCLUDED_FIRE_STAFF_RE.test(line)) continue;
    const rFirst = LINE_ROLE_NAME_RE.exec(line);
    if (rFirst?.[1] && rFirst[2]) {
      addCandidate(rFirst[2], rFirst[1], line);
      continue;
    }
    const nFirst = LINE_NAME_ROLE_RE.exec(line);
    if (nFirst?.[1] && nFirst[2]) {
      addCandidate(nFirst[1], nFirst[2], line);
    }
  }

  // Strategy 2: HTML tables and generic body-member parser fallback when commissioner heading present.
  if (found.size === 0 && /\b(?:board\s+of\s+)?fire\s+commissioners?\b/iu.test(pageText)) {
    const $ = load(html);
    $('table tr').each((_idx, tr) => {
      const cells = $(tr)
        .children('td, th')
        .toArray()
        .map((c) => words(scrubPiiText($(c).text()).text));
      if (cells.length < 2) return;
      const joined = cells.join(' | ');
      if (EXCLUDED_FIRE_STAFF_RE.test(joined)) return;
      const [c0 = '', c1 = ''] = cells;
      if (COMMISSIONER_ROLE_RE.test(c0)) {
        addCandidate(c1, c0, joined);
      } else if (COMMISSIONER_ROLE_RE.test(c1)) {
        addCandidate(c0, c1, joined);
      }
    });
  }

  if (found.size === 0 && /\b(?:board\s+of\s+)?fire\s+commissioners?\b/iu.test(pageText)) {
    const generic = readMembers(html, sourceUrl, textKeys(pageText));
    for (const member of generic.members) {
      addCandidate(member.name.full, member.role, member.quote);
    }
  }

  if (found.size === 0) {
    return { status: 'empty', rows: [], droppedPiiCount: 0 };
  }

  const maxSeats = Math.min(NJ_FIRE_BOARD_MAX_SEATS, district.seats);
  if (found.size > maxSeats) {
    return { status: 'held_overflow', rows: [], droppedPiiCount: 0 };
  }

  const rawRows: DirectoryRow[] = [];
  for (const entry of found.values()) {
    const row = directoryRow({
      directory: NJ_FIRE_DISTRICT_SITES_KEY,
      unit: {
        state: 'NJ',
        kind: 'special_district',
        name: district.board,
        county: district.county.replace(/\s+County$/iu, ''),
      },
      officeTitle: 'Fire Commissioner',
      bodyName: 'Board of Fire Commissioners',
      holder: entry.holder,
      role: entry.role,
      selection: 'elected',
      readOn,
      sourceUrl,
      quote: `${district.board}: ${entry.quote}`,
    });
    if (!rowCarriesContact(row)) {
      rawRows.push(row);
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    status: cleaned.rows.length > 0 ? 'ok' : 'empty',
    rows: cleaned.rows,
    droppedPiiCount: cleaned.droppedContact,
  };
}

/**
 * Cross-district contamination guard: if the exact same multi-member commissioner roster (>= 3
 * identical full names) appears under two or more distinct districts (the Franklin District 2 /
 * ContactUs.aspx failure mode), drops the duplicated rows across all colliding districts.
 */
export function dropCrossDistrictContaminatedRosters(rows: readonly DirectoryRow[]): {
  readonly rows: readonly DirectoryRow[];
  readonly contaminatedUnits: readonly string[];
} {
  const byUnit = new Map<string, DirectoryRow[]>();
  for (const row of rows) {
    const unitId = `${(row.unit.county ?? '').toLowerCase()}|${row.unit.name.toLowerCase()}`;
    const list = byUnit.get(unitId) ?? [];
    list.push(row);
    byUnit.set(unitId, list);
  }

  const rosterToUnits = new Map<string, string[]>();
  for (const [unitId, unitRows] of byUnit.entries()) {
    const names = [
      ...new Set(unitRows.map((r) => (r.holder?.full ?? '').toLowerCase()).filter(Boolean)),
    ].sort();
    if (names.length < 3) continue;
    const sig = names.join('|');
    const list = rosterToUnits.get(sig) ?? [];
    list.push(unitId);
    rosterToUnits.set(sig, list);
  }

  const contaminated = new Set<string>();
  for (const units of rosterToUnits.values()) {
    if (units.length > 1) {
      for (const u of units) contaminated.add(u);
    }
  }

  if (contaminated.size === 0) {
    return { rows, contaminatedUnits: [] };
  }

  const filtered = rows.filter((row) => {
    const unitId = `${(row.unit.county ?? '').toLowerCase()}|${row.unit.name.toLowerCase()}`;
    return !contaminated.has(unitId);
  });
  return {
    rows: filtered,
    contaminatedUnits: [...contaminated].sort(),
  };
}

export type ReadNjFireDistrictSitesOptions = {
  readonly districts?: readonly NjFireDistrictSiteEntry[];
  readonly maxDistricts?: number;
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
 * Fetches and parses official New Jersey Fire District commissioner pages from the free directory
 * and verified site list in `data/nj-fire-district-sites.json`. Refuses `ContactUs.aspx`
 * placeholders, skips non-HTML PDFs, enforces district identity and 5-seat capacity, and runs the
 * cross-district contamination guard before returning contact-free rows.
 */
export async function readNjFireDistrictSites(
  ctx: RunContext,
  options: ReadNjFireDistrictSitesOptions = {},
): Promise<DirectoryRead> {
  const directory = NJ_FIRE_DISTRICT_SITES_KEY;
  const allDistricts = options.districts ?? (await loadNjFireDistrictSites());
  const limit = options.maxDistricts ?? allDistricts.length;
  const paceMs = options.paceMs ?? DEFAULT_PACE_MS;
  const sleep = options.sleep ?? defaultSleep;

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedPii = 0;
  let requestCount = 0;
  let consecutiveNetworkErrors = 0;
  let lastWasNetworkError = false;

  for (const district of allDistricts.slice(0, Math.max(0, limit))) {
    if (isNjFirePlaceholderUrl(district.url)) {
      unreadLines.push(`NJ ${district.board}: skipped placeholder URL`);
      continue;
    }
    if (/\.pdf(?:$|\?)/iu.test(district.url)) {
      // PDF budget/audit links require document-specific extraction rather than HTML page parsing.
      continue;
    }
    if (requestCount > 0 && paceMs > 0 && !lastWasNetworkError) await sleep(paceMs);
    requestCount += 1;

    const chunks: Uint8Array[] = [];
    const res = await ctx.fetcher.stream(
      {
        url: district.url,
        class: 'adapter',
        state: 'NJ',
        maxBytes: MAX_PAGE_BYTES,
        transientStream: true,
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
      const isNetworkError = res.kind === 'error' && res.reason === 'network';
      lastWasNetworkError = isNetworkError;
      consecutiveNetworkErrors = isNetworkError ? consecutiveNetworkErrors + 1 : 0;
      const fail = failureOf(district.url, res);
      if (fail.kind === 'deferred') break;
      if (fail.kind === 'refused') refused.push(fail.url);
      else failed.push(district.url);
      if (documents === 0 && consecutiveNetworkErrors >= 3) break;
      continue;
    }
    lastWasNetworkError = false;
    consecutiveNetworkErrors = 0;
    if (res.aborted || res.status !== 200) {
      failed.push(district.url);
      continue;
    }

    if (isNjFirePlaceholderUrl(res.finalUrl)) {
      unreadLines.push(`NJ ${district.board}: redirected to placeholder URL`);
      continue;
    }

    documents += 1;
    const html = Buffer.from(Buffer.concat(chunks)).toString('utf8');
    const parsed = parseNjFireDistrictPage(html, district, res.finalUrl, ctx.today);
    droppedPii += parsed.droppedPiiCount;
    if (parsed.status === 'ok') {
      rows.push(...parsed.rows);
    } else if (parsed.status !== 'empty') {
      unreadLines.push(`NJ ${district.board}: ${parsed.status}`);
    }
  }

  const guarded = dropCrossDistrictContaminatedRosters(rows);
  for (const unitId of guarded.contaminatedUnits) {
    unreadLines.push(`NJ ${unitId}: dropped duplicated cross-district roster`);
  }

  const cleaned = cleanRows(guarded.rows);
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
