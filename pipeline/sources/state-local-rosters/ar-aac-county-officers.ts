// Arkansas sitting elected county constitutional row officers across all 75 Arkansas counties
// from the Association of Arkansas Counties county directory (`www.arcounties.org/county-search/`).
//
// Scope:
// - Reads the six elected county row offices NOT covered by the Arkansas Judiciary reader
//   (`ar.ts`, which reads County Judge and County Circuit Clerk) — County Sheriff, County Clerk,
//   County Treasurer, County Tax Collector, County Assessor, and County Coroner (Ark. Const.
//   art. 7, § 46; amend. 55) — plus Quorum Court Justices of the Peace (`District 1..N`).
// - On each county page, reads ONLY `<p><strong>Title</strong><br>Name` (stopping at the first
//   line break after each row officer's name) and the `Justices of the Peace` name list; phone
//   numbers, fax numbers, and mailing addresses are never parsed or retained, and every output row
//   passes `cleanRows`.
import { load } from 'cheerio';
import { z } from 'zod';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { AR_COUNTY_TERM_END, arCounties } from './ar.ts';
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
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const SOURCE_IDS = ['ar-aac-county-officers'] as const;

export const AR_AAC_INDEX_URL = 'https://www.arcounties.org/county-search/';
export const AR_AAC_ORIGIN = 'https://www.arcounties.org';
export const AR_COUNTY_COUNT = 75;

export const AR_AAC_COUNTY_OFFICERS: DirectorySource = {
  key: 'ar-aac-county-officers',
  state: 'AR',
  name: 'Association of Arkansas Counties Elected County Row Officers',
  publisher: 'Association of Arkansas Counties',
  url: AR_AAC_INDEX_URL,
  hosts: ['www.arcounties.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Reads sitting elected Arkansas County Sheriffs, County Clerks, County Treasurers, County Tax Collectors, County Assessors, and County Coroners across all 75 Arkansas counties from www.arcounties.org. Omits County Judge and Circuit Clerk (already read from arcourts.gov) and drops all phone, fax and street address lines at parse.',
};

const MAX_BYTES = 1_000_000;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|tbd|tba|unknown|open|unfilled|none|n\/a|interim|acting|pending|office|county|sheriff|clerk|treasurer|collector|assessor|coroner|phone|fax|address|po\s+box)\b/iu;

const IsoDateSchema = z.iso.date();

export type ArAacOfficerRole =
  | 'Sheriff'
  | 'Clerk'
  | 'Circuit Clerk'
  | 'Treasurer'
  | 'Tax Collector'
  | 'Assessor'
  | 'Coroner'
  | 'Justice of the Peace';

/**
 * The 16 Arkansas counties where one elected official serves as both County Clerk and Circuit
 * Clerk (Ark. Const. art. 7, § 19; 2026 ballots and UAEX Public Policy Center county office table).
 */
export const AR_COMBINED_CLERK_COUNTIES: ReadonlySet<string> = new Set([
  'Baxter County',
  'Calhoun County',
  'Fulton County',
  'Grant County',
  'Izard County',
  'Marion County',
  'Montgomery County',
  'Newton County',
  'Perry County',
  'Prairie County',
  'Pulaski County',
  'Scott County',
  'Searcy County',
  'Sharp County',
  'Stone County',
  'Yell County',
]);

/**
 * The 18 Arkansas counties where the Sheriff serves ex officio as Tax Collector from 2027
 * (Ark. Const. art. 7, § 46; UAEX May 2025 analysis). No separate Tax Collector office exists.
 */
export const AR_SHERIFF_COLLECTOR_COUNTIES: ReadonlySet<string> = new Set([
  'Arkansas County',
  'Bradley County',
  'Calhoun County',
  'Clark County',
  'Clay County',
  'Grant County',
  'Howard County',
  'Lee County',
  'Little River County',
  'Nevada County',
  'Phillips County',
  'Pike County',
  'Polk County',
  'Prairie County',
  'Scott County',
  'Sevier County',
  'St. Francis County',
  'Woodruff County',
]);

/**
 * The 6 Arkansas counties where the County Treasurer also serves as Tax Collector from 2027
 * (including Ouachita County, combined with Treasurer by 2023 legislation).
 */
export const AR_TREASURER_COLLECTOR_COUNTIES: ReadonlySet<string> = new Set([
  'Johnson County',
  'Lafayette County',
  'Monroe County',
  'Ouachita County',
  'Pulaski County',
  'Sebastian County',
]);

/**
 * The 5 Arkansas counties splitting Sheriff and Tax Collector into two separate offices taking
 * effect on 2027-01-01 (Hempstead by 2023 law; Montgomery Act 160, Perry Act 985, Poinsett Act 12,
 * Searcy Act 11 of 2025). Outgoing sheriffs listed under County Collector before the split must
 * not be seated on the new separate Tax Collector office.
 */
export const AR_TAX_COLLECTOR_SPLIT_2027_COUNTIES: ReadonlySet<string> = new Set([
  'Hempstead County',
  'Montgomery County',
  'Perry County',
  'Poinsett County',
  'Searcy County',
]);

const SPLIT_EFFECTIVE_DATE = '2027-01-01';

const COMBINED_CLERK_HEADINGS: ReadonlySet<string> = new Set([
  'county clerk/circuit clerk',
  'county clerk / circuit clerk',
  'county/ circuit clerk',
  'county/circuit clerk',
  'circuit/county clerk',
  'circuit / county clerk',
  'circuit and county clerk',
  'county and circuit clerk',
  'county clerk and circuit clerk',
  'circuit clerk/county clerk',
  'circuit clerk / county clerk',
]);

const LABEL_TO_ROLE: Readonly<Record<string, ArAacOfficerRole>> = Object.freeze({
  'county sheriff': 'Sheriff',
  sheriff: 'Sheriff',
  'county clerk': 'Clerk',
  'county treasurer': 'Treasurer',
  treasurer: 'Treasurer',
  'county collector': 'Tax Collector',
  'county tax collector': 'Tax Collector',
  collector: 'Tax Collector',
  'tax collector': 'Tax Collector',
  'county assessor': 'Assessor',
  assessor: 'Assessor',
  'county coroner': 'Coroner',
  coroner: 'Coroner',
});

const CANONICAL_AR_COUNTY_BY_SLUG: ReadonlyMap<string, string> = new Map(
  arCounties.map((entry) => {
    const slug = entry.url.split('/counties/')[1]?.replace(/\/$/u, '').toLowerCase() ?? '';
    return [slug, entry.county] as const;
  }),
);

export type ArAacCountyEntry = {
  readonly slug: string;
  readonly countyName: string;
  readonly url: string;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Resolves an exact Arkansas county row-officer or quorum-court title for `exactTitles` in `s09-local`. */
export function arAacOfficerTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  const cleanUnit = words(unitName);
  const cleanRole = words(role);
  if (cleanRole === 'Justice of the Peace') {
    if (seat === null) return null;
    const cleanSeat = words(seat);
    return /^District [1-9]\d*$/u.test(cleanSeat)
      ? `${cleanUnit} Justice of the Peace, ${cleanSeat}`
      : null;
  }
  if (seat !== null) return null;
  if (
    cleanRole === 'Sheriff' ||
    cleanRole === 'Clerk' ||
    cleanRole === 'Circuit Clerk' ||
    cleanRole === 'Treasurer' ||
    cleanRole === 'Tax Collector' ||
    cleanRole === 'Assessor' ||
    cleanRole === 'Coroner'
  ) {
    return `${cleanUnit} ${cleanRole}`;
  }
  return null;
}

/** Parses the AAC `/county-search/` index page into the 75 Arkansas county page URLs. */
export function parseArAacIndexHtml(html: string): readonly ArAacCountyEntry[] {
  const $ = load(html);
  const seen = new Set<string>();
  const entries: ArAacCountyEntry[] = [];

  $('a[href*="/counties/"]').each((_, el) => {
    const href = words($(el).attr('href') ?? '');
    const m = /\/counties\/([a-z0-9-]+)\/?$/iu.exec(href);
    if (!m?.[1]) return;
    const slug = m[1].toLowerCase();
    if (seen.has(slug)) return;
    const countyName = CANONICAL_AR_COUNTY_BY_SLUG.get(slug);
    if (!countyName) return;
    seen.add(slug);
    entries.push({
      slug,
      countyName,
      url: `${AR_AAC_ORIGIN}/counties/${slug}/`,
    });
  });

  entries.sort((a, b) => byteOrder(a.slug, b.slug));
  return entries;
}

function cleanPersonName(raw: string): string {
  return words(raw)
    .replace(/^(?:Hon\.?|Sheriff|Judge|Justice|JP|Dr\.?|Rev\.?)\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\s*["“][^"”]*["”]\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/\s+,/gu, ',')
    .replace(/,\s*$/u, '')
    .trim();
}

const SUFFIX_COMMA_SENTINEL = '\u0000';

/**
 * Splits a county page's comma-separated `Justices of the Peace` list into positional entries
 * (index `i` corresponds to `District ${i + 1}`). Preserves generational suffixes attached with a
 * comma (e.g., `, Jr.`) and splits trailing ` and ` joins without a comma (such as Cleburne County).
 */
export function splitArQuorumCourtNames(raw: string): readonly string[] {
  const normalized = words(raw);
  if (normalized === '') return [];
  const protectedSuffixes = normalized.replace(
    /,\s*(Jr\.?|Sr\.?|II|III|IV|V)\b/giu,
    `${SUFFIX_COMMA_SENTINEL} $1`,
  );
  const rawParts = protectedSuffixes
    .split(/(?:,\s*and\s+|,\s*|\s+and\s+)/iu)
    .map((part) => words(part.replaceAll(SUFFIX_COMMA_SENTINEL, ',')))
    .filter((part) => part !== '');
  return rawParts;
}

export type ArKnownNewWinner = {
  readonly countyName: string;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly winnerName: string;
};

export type ArCountyTurnoverGateResult = {
  readonly rows: readonly DirectoryRow[];
  readonly renewedCounties: readonly string[];
  readonly heldCounties: readonly string[];
};

/**
 * Returns true when at least one known newly elected winner for `countyName` appears on the county
 * page in the matching office and seat (matching by normalized full name).
 */
export function arCountyPageRenewedForNewTerm(
  countyName: string,
  countyRows: readonly DirectoryRow[],
  knownNewWinners: readonly ArKnownNewWinner[],
): boolean {
  const expected = knownNewWinners.filter(
    (w) => w.countyName.toLowerCase() === countyName.toLowerCase(),
  );
  if (expected.length === 0) return false;
  return expected.some((winner) => {
    const parsedWinner = holderName(cleanPersonName(winner.winnerName));
    if (parsedWinner === null) return false;
    const targetKey = nameKey(parsedWinner.first, parsedWinner.last);
    if (!targetKey) return false;
    return countyRows.some((row) => {
      if (row.holder === null) return false;
      if ((row.officeTitle ?? '').toLowerCase() !== winner.officeTitle.toLowerCase()) return false;
      if ((row.seat ?? null) !== winner.seat) return false;
      return nameKey(row.holder.first, row.holder.last) === targetKey;
    });
  });
}

/**
 * Applies the Arkansas county term-end and turnover rule across parsed county rows:
 * - On or before `AR_COUNTY_TERM_END` (`2026-12-31`), rows keep `termEnd: AR_COUNTY_TERM_END`.
 * - From `2027-01-01` onward, a county page is admitted as the new term ONLY when a known newly
 *   elected winner appears on that county page in the matching office. Un-updated pages keep
 *   `termEnd: AR_COUNTY_TERM_END` so prior-term justices and officers are never published as the
 *   new court.
 */
export function gateArCountyRowsForTurnover(
  rows: readonly DirectoryRow[],
  today: string,
  knownNewWinners: readonly ArKnownNewWinner[],
): ArCountyTurnoverGateResult {
  const byCounty = new Map<string, DirectoryRow[]>();
  for (const row of rows) {
    const list = byCounty.get(row.unit.name) ?? [];
    list.push(row);
    byCounty.set(row.unit.name, list);
  }
  const renewedCounties: string[] = [];
  const heldCounties: string[] = [];
  const gatedRows: DirectoryRow[] = [];

  for (const [countyName, countyRows] of byCounty) {
    const renewed =
      today > AR_COUNTY_TERM_END &&
      arCountyPageRenewedForNewTerm(countyName, countyRows, knownNewWinners);
    if (renewed) {
      renewedCounties.push(countyName);
      gatedRows.push(...countyRows);
    } else {
      if (today > AR_COUNTY_TERM_END) {
        heldCounties.push(countyName);
      }
      for (const row of countyRows) {
        gatedRows.push({ ...row, termEnd: AR_COUNTY_TERM_END });
      }
    }
  }
  renewedCounties.sort(byteOrder);
  heldCounties.sort(byteOrder);
  return { rows: gatedRows, renewedCounties, heldCounties };
}

/**
 * Parses one Association of Arkansas Counties county page into `DirectoryRow` records for the
 * six elected county row offices (Sheriff, Clerk, Treasurer, Tax Collector, Assessor, Coroner).
 */
export function parseArAacCountyHtml(
  html: string,
  countyName: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const paragraphs = $('p').toArray();
  if (paragraphs.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenRoles = new Set<ArAacOfficerRole>();
  const isCombinedClerkCounty = AR_COMBINED_CLERK_COUNTIES.has(countyName);
  const isSplit2027County = AR_TAX_COLLECTOR_SPLIT_2027_COUNTIES.has(countyName);

  for (const pEl of paragraphs) {
    const p = $(pEl);
    const strong = p.find('strong').first();
    if (strong.length === 0) continue;

    // Split paragraph HTML on `<br>` so split-strong headings such as Pulaski County's
    // `<strong>County Clerk</strong>/<strong>Circuit Clerk</strong><br>Name` keep the full
    // heading on segment 0 and the officer's name cleanly on segment 1.
    const innerHtml = p.html() ?? '';
    const segments = innerHtml
      .split(/<br\s*\/?>/iu)
      .map((seg) => words(load(`<span>${seg}</span>`).text()))
      .filter((seg) => seg !== '');
    if (segments.length < 2) continue;

    const rawHeading = (segments[0] ?? '').replace(/:$/u, '').toLowerCase();
    const firstLine = segments[1] ?? '';
    if (firstLine === '') continue;

    if (rawHeading === 'justices of the peace' && !seenRoles.has('Justice of the Peace')) {
      seenRoles.add('Justice of the Peace');
      const jpBody = segments.slice(1).join(', ');
      const jpNames = splitArQuorumCourtNames(jpBody);
      for (let i = 0; i < jpNames.length; i += 1) {
        const rawEntry = jpNames[i] ?? '';
        const district = `District ${String(i + 1)}`;
        if (/^(?:see\s+|phone|fax|address|mailing|p\.?\s*o\.?\s*box|\d)/iu.test(rawEntry)) {
          continue;
        }
        const cleaned = cleanPersonName(rawEntry);
        if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) continue;
        const holder = holderName(cleaned);
        if (holder === null || hasUnsafeComma(cleaned, holder)) {
          unread.push(`${countyName} | Justice of the Peace (${district}) | ${rawEntry}`);
          continue;
        }
        rows.push(
          directoryRow({
            directory: AR_AAC_COUNTY_OFFICERS.key,
            unit: { state: 'AR', name: countyName, kind: 'county', county: null },
            officeTitle: 'Justice of the Peace',
            seat: district,
            holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${countyName} — Justice of the Peace, ${district}: ${holder.full}`,
            readOn: source.readOn,
          }),
        );
      }
      continue;
    }

    let targetRoles: readonly ArAacOfficerRole[];
    if (COMBINED_CLERK_HEADINGS.has(rawHeading)) {
      targetRoles = isCombinedClerkCounty ? ['Clerk', 'Circuit Clerk'] : ['Clerk'];
    } else if (
      isCombinedClerkCounty &&
      (rawHeading === 'county circuit clerk' || rawHeading === 'circuit clerk')
    ) {
      targetRoles = ['Circuit Clerk'];
    } else {
      const singleRole = LABEL_TO_ROLE[rawHeading];
      if (!singleRole) continue;
      targetRoles = [singleRole];
    }

    const emitRoles = targetRoles.filter((role) => !seenRoles.has(role));
    if (emitRoles.length === 0) continue;

    // Skip combined-office pointer lines (e.g., "See Sheriff") or contact-looking first lines.
    if (/^(?:see\s+|phone|fax|address|mailing|p\.?\s*o\.?\s*box|\d)/iu.test(firstLine)) continue;

    const cleaned = cleanPersonName(firstLine);
    if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) continue;

    const holder = holderName(cleaned);
    if (holder === null || hasUnsafeComma(cleaned, holder)) {
      unread.push(`${countyName} | ${emitRoles[0] ?? rawHeading} | ${firstLine}`);
      continue;
    }

    for (const role of emitRoles) {
      seenRoles.add(role);
      rows.push(
        directoryRow({
          directory: AR_AAC_COUNTY_OFFICERS.key,
          unit: { state: 'AR', name: countyName, kind: 'county', county: null },
          officeTitle: role,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${countyName} — County ${role}: ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  // In the 5 counties splitting Sheriff and Tax Collector on 2027-01-01, do not seat the
  // outgoing combined Sheriff-Tax Collector onto the newly split separate Tax Collector office.
  const finalRows = isSplit2027County
    ? rows.filter((row) => {
        if (row.officeTitle !== 'Tax Collector') return true;
        if (source.readOn < SPLIT_EFFECTIVE_DATE) return false;
        const sheriff = rows.find((r) => r.officeTitle === 'Sheriff');
        if (
          sheriff?.holder &&
          row.holder &&
          sheriff.holder.full.toLowerCase() === row.holder.full.toLowerCase()
        ) {
          return false;
        }
        return true;
      })
    : rows;

  return { rows: finalRows, unread };
}

async function fetchTransientHtml(
  ctx: RunContext,
  url: string,
): Promise<
  { readonly kind: 'ok'; readonly html: string; readonly finalUrl: string } | FetchFailure
> {
  if (typeof ctx.fetcher.stream === 'function') {
    const chunks: Uint8Array[] = [];
    const streamed = await ctx.fetcher.stream(
      {
        url,
        state: 'AR',
        class: 'adapter',
        transientStream: true,
        maxBytes: MAX_BYTES,
      },
      async (body) => {
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    if (streamed.kind !== 'streamed') return failureOf(url, streamed);
    if (streamed.status !== 200 || streamed.aborted) return { kind: 'fetch_error', url };
    return {
      kind: 'ok',
      html: Buffer.concat(chunks).toString('utf8'),
      finalUrl: streamed.finalUrl,
    };
  }
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AR',
  });
  if (body.kind !== 'ok') return body;
  return { kind: 'ok', html: new TextDecoder().decode(body.bytes), finalUrl: body.finalUrl };
}

/** Fetches the AAC index page and all 75 Arkansas county pages via transient streaming. */
export async function readArAacCountyOfficers(
  ctx: RunContext,
  opts?: { readonly indexUrl?: string },
): Promise<DirectoryRead> {
  const indexUrl = opts?.indexUrl ?? AR_AAC_INDEX_URL;
  const indexBody = await fetchTransientHtml(ctx, indexUrl);
  if (indexBody.kind !== 'ok') {
    return readFailure(AR_AAC_COUNTY_OFFICERS.key, indexBody);
  }

  const entries = parseArAacIndexHtml(indexBody.html);
  if (entries.length === 0) {
    return { kind: 'format', directory: AR_AAC_COUNTY_OFFICERS.key, url: indexUrl };
  }

  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const entry of entries) {
    const body = await fetchTransientHtml(ctx, entry.url);
    if (body.kind !== 'ok') {
      if (body.kind === 'refused') refused.push(entry.url);
      else failed.push(entry.url);
      continue;
    }
    documents += 1;
    const parsed = parseArAacCountyHtml(body.html, entry.countyName, {
      sourceUrl: body.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(entry.url);
      continue;
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory: AR_AAC_COUNTY_OFFICERS.key, url: indexUrl };
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? ''),
  );

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: AR_AAC_COUNTY_OFFICERS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
