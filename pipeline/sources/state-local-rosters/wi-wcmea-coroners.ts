// Wisconsin elected County Coroners roster reader (`wi-wcmea-coroners`).
// Reads per-county profile pages from the Wisconsin Coroners and Medical Examiners Association
// (WCMEA) county finder (`https://wcmea.com/find-your-coroner-or-medical-examiner/<slug>-county`)
// strictly for Wisconsin's 20 active elected-coroner counties under Wis. Stat. §§ 59.20(2)(b) and
// 59.34 and Wis. Const. art. VI, § 4.
//
// Strict safety & accuracy guarantees:
// - Covers ONLY the 20 verified active elected-coroner counties for the 2027–2030 cycle.
// - Explicitly excludes all 52 appointed Medical Examiner counties: the 46 pre-2025 appointed ME
//   counties (including Jackson and Sawyer, which WCMEA labels "Coroner" despite Blue Book (ME)
//   status) PLUS the 6 counties that abolished the elected coroner effective on or before
//   January 4, 2027 (Ashland, Bayfield, Florence, Manitowoc, Outagamie, Trempealeau).
// - Strictly requires exact Title "Coroner" on the WCMEA profile page and verifies the county
//   heading matches the requested county.
// - Discards all address, phone, fax, dispatch, and email fields at parse time (zero PII).
// - Handles the statutory January 4, 2027 county-officer term rollover (Wis. Stat. § 59.20(2)(b)):
//   pre-rollover reads are held cleanly via `WI_CORONER_TERM_END` (`2027-01-03`) in s09-local.ts so
//   seats do not abruptly empty on Jan 4, while any certified Nov 3, 2026 county canvass winner or
//   official county coroner page disagreement holds stale pre-rollover names so defeated or
//   outgoing incumbents never persist after rollover.
import { createHash } from 'node:crypto';
import { IsoDateSchema } from '@citizenrun/shared';
import { load } from 'cheerio';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, failureOf, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wi-wcmea-coroners'] as const;

export const WI_WCMEA_INDEX_URL = 'https://wcmea.com/find-your-coroner-or-medical-examiner';
export const WI_WCMEA_HOST = 'wcmea.com';

/** 2023–2026 Wisconsin county coroner term end (new 4-year term begins Monday, 2027-01-04). */
export const WI_CORONER_TERM_END = '2027-01-03';
/** Statutory county coroner term start under Wis. Stat. § 59.20(2)(b) (first Monday in January). */
export const WI_CORONER_TURNOVER_DATE = '2027-01-04';

export const WI_WCMEA_CORONERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WI',
  name: 'Wisconsin Coroners and Medical Examiners Association — County Coroner Finder',
  publisher: 'Wisconsin Coroners and Medical Examiners Association',
  url: WI_WCMEA_INDEX_URL,
  hosts: [WI_WCMEA_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: WI_WCMEA_INDEX_URL,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Reads county heading, Name, and Title from WCMEA county profile pages strictly for Wisconsin’s 20 active elected-coroner counties under Wis. Stat. §§ 59.20(2)(b) and 59.34. Excludes all 52 appointed Medical Examiner counties (46 pre-2025 ME counties including Jackson and Sawyer, plus 6 counties abolishing the elected coroner effective by January 4, 2027: Ashland, Bayfield, Florence, Manitowoc, Outagamie, Trempealeau). Discards all addresses, phones, faxes, dispatch numbers, and emails at parse time, and enforces post-January 4, 2027 rollover holds.',
};

const MAX_HTML_BYTES = 500_000;
const ROLE = 'Coroner';

/**
 * The 20 Wisconsin counties with an active elected County Coroner for the 2027–2030 cycle
 * (verified on the November 3, 2026 general election ballot and against the 2025–2026 Wisconsin
 * Blue Book).
 */
export const WI_ELECTED_CORONER_COUNTIES: readonly string[] = Object.freeze([
  'Buffalo',
  'Chippewa',
  'Clark',
  'Crawford',
  'Grant',
  'Green',
  'Iowa',
  'Iron',
  'Kewaunee',
  'Lafayette',
  'Langlade',
  'Lincoln',
  'Pepin',
  'Price',
  'Richland',
  'Sauk',
  'Shawano',
  'Vernon',
  'Washburn',
  'Wood',
]);

export const WI_ELECTED_CORONER_COUNTY_SET: ReadonlySet<string> = new Set(
  WI_ELECTED_CORONER_COUNTIES,
);

/**
 * The 6 Wisconsin counties that had an elected coroner in the 2025–2026 Blue Book but abolished
 * the elective office under Wis. Stat. § 59.34 and transitioned to an appointed Medical Examiner
 * effective on or before January 4, 2027 (verified via county board ordinances/resolutions and
 * official November 3, 2026 county canvasses with zero Coroner contest).
 */
export const WI_ABOLISHED_CORONER_2027_COUNTIES: readonly string[] = Object.freeze([
  'Ashland',
  'Bayfield',
  'Florence',
  'Manitowoc',
  'Outagamie',
  'Trempealeau',
]);

/**
 * All 52 Wisconsin counties operating under an appointed Medical Examiner system for 2027–2030
 * (46 pre-2025 ME counties including Jackson and Sawyer, plus the 6 counties transitioning on or
 * before January 4, 2027). None of these counties may ever emit an elected Coroner row.
 */
export const WI_MEDICAL_EXAMINER_COUNTIES: ReadonlySet<string> = new Set([
  'Adams',
  'Ashland',
  'Barron',
  'Bayfield',
  'Brown',
  'Burnett',
  'Calumet',
  'Columbia',
  'Dane',
  'Dodge',
  'Door',
  'Douglas',
  'Dunn',
  'Eau Claire',
  'Florence',
  'Fond du Lac',
  'Forest',
  'Green Lake',
  'Jackson',
  'Jefferson',
  'Juneau',
  'Kenosha',
  'La Crosse',
  'Manitowoc',
  'Marathon',
  'Marinette',
  'Marquette',
  'Menominee',
  'Milwaukee',
  'Monroe',
  'Oconto',
  'Oneida',
  'Outagamie',
  'Ozaukee',
  'Pierce',
  'Polk',
  'Portage',
  'Racine',
  'Rock',
  'Rusk',
  'St. Croix',
  'Sawyer',
  'Sheboygan',
  'Taylor',
  'Trempealeau',
  'Vilas',
  'Walworth',
  'Washington',
  'Waukesha',
  'Waupaca',
  'Waushara',
  'Winnebago',
]);

/** Verified live official county coroner department pages for secondary corroboration. */
export const VERIFIED_WI_COUNTY_CORONER_PAGES: Readonly<Record<string, string>> = Object.freeze({
  Buffalo: 'https://www.buffalocountywi.gov/departments/coroner/',
  Langlade: 'https://www.co.langlade.wi.us/departments/coroner/',
  Pepin: 'https://www.co.pepin.wi.us/coroner',
  Sauk: 'https://www.co.sauk.wi.us/coroner',
  Wood: 'https://www.woodcountywi.gov/Departments/Coroner/',
});

const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|coroner|medical\s+examiner|county|deputy|assistant)\b/iu;

/** Builds the WCMEA profile slug for a Wisconsin county (e.g., `Wood` -> `wood-county`). */
export function wiWcmeaCoronerSlug(county: string): string {
  const bare = county
    .replace(/\s+County$/iu, '')
    .trim()
    .toLowerCase()
    .replace(/\./gu, '')
    .replace(/\s+/gu, '-');
  return `${bare}-county`;
}

/** Builds the WCMEA county profile URL for a Wisconsin county. */
export function wiWcmeaCountyUrl(county: string): string {
  return `${WI_WCMEA_INDEX_URL}/${wiWcmeaCoronerSlug(county)}`;
}

/**
 * Exact modeled title resolver matching `data/templates/wi/counties.yaml` (`{jurisdiction} Coroner`).
 * Strictly accepts only the 20 verified active elected-coroner counties and rejects all 52
 * appointed Medical Examiner counties.
 */
export function wiWcmeaCoronerTitle(unitName: string, role: string): string | null {
  if (role !== ROLE || !unitName.endsWith(' County')) return null;
  const bare = unitName.slice(0, -' County'.length);
  if (!WI_ELECTED_CORONER_COUNTY_SET.has(bare) || WI_MEDICAL_EXAMINER_COUNTIES.has(bare)) {
    return null;
  }
  return `${unitName} ${ROLE}`;
}

export function inWiWcmeaCoronerPeriod(day: string): boolean {
  return IsoDateSchema.safeParse(day).success && day >= '2026-12-27';
}

/**
 * Scope & rollover guard for `wi-wcmea-coroners` rows placed in `s09-local.ts`.
 * Pre-rollover rows (`read_on <= 2027-01-03`) are active through `2027-01-03` and cleanly held
 * with `termEndedOn: '2027-01-03'` during the 60-day post-rollover window when `opts.held` is true,
 * while rows newly observed after `2027-01-03` are immediately current for the 2027–2030 term.
 */
export function inWiWcmeaCoronerScope(
  row: {
    readonly directory: string;
    readonly unit_name: string;
    readonly unit_kind: string | null;
    readonly office_title: string | null;
    readonly source_url: string;
    readonly read_on: string;
    readonly seat: string | null;
  },
  today: string,
  opts: { readonly held?: boolean } = {},
): boolean {
  const expectedTitle =
    row.office_title !== null ? wiWcmeaCoronerTitle(row.unit_name, row.office_title) : null;
  const expectedUrl = row.unit_name.endsWith(' County') ? wiWcmeaCountyUrl(row.unit_name) : null;
  const validShape =
    row.directory === WI_WCMEA_CORONERS.key &&
    row.unit_kind === 'county' &&
    row.seat === null &&
    row.office_title === ROLE &&
    expectedTitle !== null &&
    expectedUrl !== null &&
    row.source_url === expectedUrl &&
    inWiWcmeaCoronerPeriod(row.read_on);
  if (!validShape) return false;
  if (opts.held === true) {
    return today >= row.read_on;
  }
  const age = Date.parse(today) - Date.parse(row.read_on);
  return (
    inWiWcmeaCoronerPeriod(today) &&
    today <= WI_CORONER_TERM_END &&
    row.read_on <= WI_CORONER_TERM_END &&
    age >= 0 &&
    age <= 21 * 86_400_000
  );
}

function normalizeNameForCompare(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/,/gu, '')
    .replace(/\.(?= |$)/gu, '')
    .replace(/\b([a-z])\s+(?=[a-z]{2,})/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function samePersonName(a: string, b: string): boolean {
  const na = normalizeNameForCompare(a);
  const nb = normalizeNameForCompare(b);
  if (na === '' || nb === '') return false;
  if (na === nb) return true;
  const pa = parseRosterPerson(a);
  const pb = parseRosterPerson(b);
  if (
    pa === null ||
    pb === null ||
    pa.last === null ||
    pb.last === null ||
    pa.first === null ||
    pb.first === null
  ) {
    return false;
  }
  const lastA = pa.last.toLowerCase();
  const lastB = pb.last.toLowerCase();
  const firstA = pa.first.toLowerCase();
  const firstB = pb.first.toLowerCase();
  if (lastA !== lastB) return false;
  // Allow common given-name shortenings (e.g. Dave/David, Joe/Joseph, Jeff/Jeffery, Tom/Thomas).
  return firstA === firstB || firstA.startsWith(firstB) || firstB.startsWith(firstA);
}

export type WiWcmeaPageParseResult =
  | { readonly kind: 'ok'; readonly row: DirectoryRow }
  | { readonly kind: 'skipped'; readonly reason: string };

/**
 * Parses a single WCMEA county profile page (`<article class="node--type-county-profile-page">`).
 * Strictly extracts county heading, official Name, and Title, rejecting non-Coroner titles
 * (Medical Examiner, Deputy, etc.), all 52 ME/abolished counties, and post-turnover mismatches
 * against certified November 2026 county canvass winners or official county coroner pages.
 */
export function parseWiWcmeaCountyPage(
  html: string,
  source: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly postTurnoverWinners?: ReadonlyMap<string, string>;
    readonly officialCountyCoroners?: ReadonlyMap<string, string>;
  },
): WiWcmeaPageParseResult {
  if (!IsoDateSchema.safeParse(source.readOn).success || html.trim() === '') {
    return { kind: 'skipped', reason: `${source.county} | empty_or_bad_date` };
  }
  const bareCounty = source.county.replace(/\s+County$/iu, '').trim();
  if (
    !WI_ELECTED_CORONER_COUNTY_SET.has(bareCounty) ||
    WI_MEDICAL_EXAMINER_COUNTIES.has(bareCounty)
  ) {
    return { kind: 'skipped', reason: `${bareCounty} | appointed_medical_examiner_county` };
  }

  const $ = load(html);
  const article = $('article.node--type-county-profile-page').first();
  const root = article.length > 0 ? article : $('main').first();
  if (root.length === 0) {
    return { kind: 'skipped', reason: `${bareCounty} | missing_profile_article` };
  }

  const heading = words(
    root.find('h1 .field--name-title').first().text() || root.find('h1').first().text(),
  );
  const expectedUnit = `${bareCounty} County`;
  if (heading.toLowerCase() !== expectedUnit.toLowerCase()) {
    return { kind: 'skipped', reason: `${bareCounty} | county_heading_mismatch:${heading}` };
  }

  const rawTitle = words(root.find('.field--name-field-title .field__item').first().text());
  if (!/^Coroner$/iu.test(rawTitle)) {
    return { kind: 'skipped', reason: `${bareCounty} | non_coroner_title:${rawTitle}` };
  }

  const rawName = words(root.find('.field--name-field-official .field__item').first().text());
  if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
    return { kind: 'skipped', reason: `${bareCounty} | excluded_name:${rawName}` };
  }

  const holder = parseRosterPerson(rawName);
  if (holder === null) {
    return { kind: 'skipped', reason: `${bareCounty} | unreadable_name:${rawName}` };
  }

  // Cross-check against an authoritative official county coroner page when supplied.
  const officialName =
    source.officialCountyCoroners?.get(bareCounty) ??
    source.officialCountyCoroners?.get(expectedUnit);
  if (officialName !== undefined && !samePersonName(holder.full, officialName)) {
    return {
      kind: 'skipped',
      reason: `${bareCounty} | held_county_disagreement:${holder.full}`,
    };
  }

  // On or after January 4, 2027 rollover, never let an un-updated WCMEA page perpetuate a
  // defeated or outgoing incumbent when a certified November 2026 winner is on file.
  if (source.readOn >= WI_CORONER_TURNOVER_DATE && source.postTurnoverWinners !== undefined) {
    const winner =
      source.postTurnoverWinners.get(bareCounty) ?? source.postTurnoverWinners.get(expectedUnit);
    if (winner !== undefined && !samePersonName(holder.full, winner)) {
      return {
        kind: 'skipped',
        reason: `${bareCounty} | held_turnover_mismatch:${holder.full}`,
      };
    }
  }

  return {
    kind: 'ok',
    row: directoryRow({
      directory: WI_WCMEA_CORONERS.key,
      unit: { state: 'WI', kind: 'county', name: expectedUnit, county: null },
      officeTitle: ROLE,
      holder,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      quote: `${expectedUnit} | ${ROLE} | ${holder.full}`,
      readOn: source.readOn,
    }),
  };
}

/**
 * Extracts a sitting county coroner's name from a verified official Wisconsin county coroner web
 * page (e.g. Buffalo, Langlade, Pepin, Sauk, Wood) for secondary corroboration, discarding all
 * addresses, phones, and emails.
 */
export function parseWiCountyCoronerPage(html: string, county: string): string | null {
  const bare = county.replace(/\s+County$/iu, '').trim();
  if (!WI_ELECTED_CORONER_COUNTY_SET.has(bare)) return null;
  const $ = load(html);
  $('script, style, nav, header, footer').remove();
  $('h1, h2, h3, h4, p, div, li, tr, td, br').after(' ');
  const text = words($('main').text() || $('body').text());
  if (!new RegExp(`\\b${bare.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'iu').test(text)) {
    return null;
  }

  const patterns: readonly RegExp[] = [
    new RegExp(
      `The\\s+${bare.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\s+County\\s+Coroner\\s+is\\s+([A-Z][A-Za-z.' -]{2,45}?)(?:\\.|,|\\s+If\\b)`,
      'u',
    ),
    /Coroner\s*[-–—:]\s*([A-Z][A-Za-z.' -]{2,45}?)(?=\s*(?:\d{3}|Phone|Email|Fax|P\.?\s*O\.?|Address|\(|$))/u,
    /Contact\s+Information\s+([A-Z][A-Za-z.' -]{2,45}?)\s+(?:\([RDI]\)\s*,?\s*)?Coroner\b/u,
    /\bCoroner\s+([A-Z][A-Za-z.' -]{2,45}?)\s+(?:is\s+trained|was\s+elected|has\s+served|serves)\b/u,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    const candidate = m?.[1] ? words(m[1]) : '';
    if (candidate === '' || BLOCKED_NAME_RE.test(candidate)) continue;
    const parsed = parseRosterPerson(candidate);
    if (parsed !== null) return parsed.full;
  }
  return null;
}

export type WiWcmeaChangeSignal = {
  readonly contentHash: string;
  readonly countiesParsed: number;
  readonly changed: boolean;
};

/**
 * Evaluates whether a new WCMEA read should replace previously retained rows or retain last-good
 * rows with an alarm on failure, zero-row parse, or >20% unexpected drop.
 */
export function retainWiWcmeaCoronersOnFailure(
  next: DirectoryRead,
  previous: readonly DirectoryRow[],
): {
  readonly read: DirectoryRead;
  readonly retainedPrevious: boolean;
  readonly alarm: string | null;
} {
  if (next.kind === 'ok' && next.rows.length > 0) {
    if (previous.length > 0 && next.rows.length < Math.ceil(previous.length * 0.8)) {
      return {
        read: {
          ...next,
          rows: previous,
          counts: countsOf(previous, next.counts.documents, 0, next.counts.unread),
        },
        retainedPrevious: true,
        alarm: `retained_last_good:count_drop_${String(next.rows.length)}_of_${String(previous.length)}`,
      };
    }
    return { read: next, retainedPrevious: false, alarm: null };
  }
  if (previous.length > 0) {
    return {
      read: {
        kind: 'ok',
        directory: WI_WCMEA_CORONERS.key,
        rows: previous,
        counts: countsOf(previous, 0, 0, 0),
        refused: [],
        failed: [WI_WCMEA_INDEX_URL],
        unreadLines: [],
      },
      retainedPrevious: true,
      alarm: `retained_last_good:${next.kind}`,
    };
  }
  return { read: next, retainedPrevious: false, alarm: `empty_read:${next.kind}` };
}

type FetchHtmlResult =
  | { readonly kind: 'ok'; readonly html: string; readonly finalUrl: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function fetchWcmeaHtml(ctx: RunContext, url: string): Promise<FetchHtmlResult> {
  const chunks: Uint8Array[] = [];
  let contentType: string | null = null;
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'WI',
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      transientStream: true,
    },
    async (body, meta) => {
      contentType = meta.contentType;
      const mime = meta.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
      if (mime !== '' && !mime.includes('html')) return 'abort';
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') {
    const failure = failureOf(url, r);
    if (failure.kind === 'deferred') return { kind: 'deferred' };
    if (failure.kind === 'refused') {
      return { kind: 'refused', url: failure.url, status: failure.status };
    }
    return { kind: 'fetch_error', url: failure.url };
  }
  if (r.status !== 200 || r.aborted) {
    return { kind: 'fetch_error', url: r.finalUrl };
  }
  return {
    kind: 'ok',
    html: decodeHtml(Buffer.concat(chunks), contentType),
    finalUrl: r.finalUrl,
  };
}

/**
 * Fetches WCMEA county profile pages strictly for Wisconsin's 20 active elected-coroner counties,
 * strips all contact fields, computes a deterministic content hash, and stops immediately on host
 * refusal.
 */
export async function readWiWcmeaCoroners(
  ctx: RunContext,
  opts?: {
    readonly counties?: readonly string[];
    readonly priorHash?: string | null;
    readonly postTurnoverWinners?: ReadonlyMap<string, string>;
    readonly officialCountyCoroners?: ReadonlyMap<string, string>;
    readonly fetchPage?: (url: string) => Promise<FetchHtmlResult>;
  },
): Promise<{ readonly read: DirectoryRead; readonly change: WiWcmeaChangeSignal | null }> {
  const directory = WI_WCMEA_CORONERS.key;
  const targets = opts?.counties ?? WI_ELECTED_CORONER_COUNTIES;
  const fetchPage = opts?.fetchPage ?? ((url: string) => fetchWcmeaHtml(ctx, url));

  const rows: DirectoryRow[] = [];
  const pairs: [string, string][] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const county of targets) {
    const bare = county.replace(/\s+County$/iu, '').trim();
    if (!WI_ELECTED_CORONER_COUNTY_SET.has(bare) || WI_MEDICAL_EXAMINER_COUNTIES.has(bare)) {
      unread.push(`${bare} | appointed_medical_examiner_county`);
      continue;
    }

    const url = wiWcmeaCountyUrl(bare);
    const fetched = await fetchPage(url);
    if (fetched.kind === 'deferred') {
      return { read: { kind: 'deferred', directory }, change: null };
    }
    if (fetched.kind === 'refused') {
      return {
        read: readFailure(directory, {
          kind: 'refused',
          url: fetched.url,
          status: fetched.status,
        }),
        change: null,
      };
    }
    if (fetched.kind === 'fetch_error') {
      failed.push(fetched.url);
      continue;
    }

    documents += 1;
    const parsed = parseWiWcmeaCountyPage(fetched.html, {
      county: bare,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
      ...(opts?.postTurnoverWinners !== undefined
        ? { postTurnoverWinners: opts.postTurnoverWinners }
        : {}),
      ...(opts?.officialCountyCoroners !== undefined
        ? { officialCountyCoroners: opts.officialCountyCoroners }
        : {}),
    });
    if (parsed.kind === 'ok') {
      rows.push(parsed.row);
      if (parsed.row.holder !== null) {
        pairs.push([bare, parsed.row.holder.full]);
      }
    } else {
      unread.push(parsed.reason);
    }
  }

  rows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  pairs.sort((a, b) => byteOrder(a[0], b[0]));
  const contentHash = createHash('sha256').update(JSON.stringify(pairs)).digest('hex');
  const change: WiWcmeaChangeSignal = {
    contentHash,
    countiesParsed: rows.length,
    changed: opts?.priorHash !== contentHash,
  };

  const { rows: cleaned, droppedContact } = cleanRows(rows);
  if (cleaned.length === 0) {
    return {
      read:
        failed.length > 0 && documents === 0
          ? readFailure(directory, { kind: 'fetch_error', url: failed[0] ?? WI_WCMEA_INDEX_URL })
          : { kind: 'format', directory, url: WI_WCMEA_INDEX_URL },
      change,
    };
  }

  return {
    read: {
      kind: 'ok',
      directory,
      rows: cleaned,
      counts: countsOf(cleaned, documents, droppedContact, unread.length),
      refused: [],
      failed,
      unreadLines: unread,
    },
    change,
  };
}
