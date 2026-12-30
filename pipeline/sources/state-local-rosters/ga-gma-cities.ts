// Georgia Municipal Association (GMA) member city pages reader.
//
// Reads official Mayor and City Council / Alderman / Commissioner listings from
// `https://www.gacities.com/gma-cities-districts/<slug>/<fips_place>` across all
// Georgia GMA member municipalities (prioritizing Atlanta and Savannah, rotating
// 1/7 of cities per daily run via deterministic day-of-week sharding so every city
// refreshes weekly without overloading the host).
//
// Accuracy & safety guards:
// - Parses ONLY `(title, name)` pairs strictly between `Elected Officials` and
//   `Appointed Officials` / `Key Roles`.
// - Skips duplicate first entries when GMA prints the leading pair twice.
// - Maps `Mayor Pro Tem` (and `Vice Mayor`) as Council Member with role, NEVER a
//   second Mayor.
// - Combined Clerk + Council guard: NEVER loads an appointed City/Town Clerk even
//   when a title combines clerk and council.
// - Oversized-city hold and multi-mayor hold: holds any city listing more elected
//   officials than its verified seat count or more than one Mayor.
// - Undated league fallback: stamps `asOf: null` and registers GMA URLs in
//   `leagueFallback` so a city's own official page and certified results always win.
// - Zero PII: streams strictly in memory (`transientStream: true`) and drops any
//   phone, email, or street/PO-box address via `looksPersonal` and `cleanRows`.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { corroborateWithPeachFile } from './ga-ethics-local-filings.ts';
import type { PeachFileProof } from './ga-ethics-local-filings.ts';
import {
  GA_GMA_BASE_URL,
  GA_GMA_CITY_BY_FIPS,
  GA_GMA_CITY_BY_URL,
  GA_GMA_CITY_REGISTRY,
  GA_GMA_PRIORITY_PLACES,
} from './ga-gma-cities-registry.ts';
import type { GaGmaCityEntry } from './ga-gma-cities-registry.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export {
  GA_GMA_BASE_URL,
  GA_GMA_CITY_BY_FIPS,
  GA_GMA_CITY_BY_URL,
  GA_GMA_CITY_REGISTRY,
  GA_GMA_PRIORITY_PLACES,
};
export type { GaGmaCityEntry };

export const SOURCE_IDS = ['ga-gma-cities'] as const;

export const GA_GMA_CITIES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'GA',
  name: 'Georgia Municipal Association Member City Directories',
  publisher: 'Georgia Municipal Association',
  url: GA_GMA_BASE_URL,
  hosts: ['www.gacities.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'You may not use any robot, spider, or other automatic device on the site without prior written permission.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Streams Georgia Municipal Association city profile pages strictly in memory (`transientStream: true`), rotating 1/7 of member cities per daily run (Atlanta and Savannah prioritized first in shard 0). Reads only Mayor, Mayor Pro Tem (as council member), and Council/Alderman/Commissioner rows between Elected Officials and Appointed Officials, skips duplicate first entries, blocks combined Clerk+Council titles, holds oversized or multi-mayor rosters, stamps `asOf: null` as league fallback so city pages and certified results always win, and strips all contact data. Site terms sentence recorded as a note.',
};

const MAX_PAGE_BYTES = 1_500_000;
const MAX_CONSECUTIVE_FAILURES = 3;

const IsoDateSchema = z.iso.date();

const ELECTED_HEADING_RE = /^Elected\s+Officials$/iu;
const STOP_HEADING_RE =
  /^(?:Appointed\s+Officials|Key\s+Roles|Municipal\s+Staff|City\s+Staff|Town\s+Staff|Meeting\s+(?:Schedule|Times?|Information)|Office\s+Hours|City\s+Information|Municipal\s+Information|Contact\s+Information|Regional\s+Commission|Legislative\s+Delegation|Congressional\s+District)/iu;

const APPOINTED_OR_CLERK_TITLE_RE =
  /\b(?:clerk|city\s+manager|town\s+manager|county\s+manager|administrator|attorney|solicitor|judge|magistrate|chief|police|fire\s+chief|superintendent|director|engineer|planner|treasurer|finance|secretary|recorder|tax\s+(?:collector|commissioner)|building\s+inspector|public\s+works|utilities|marshal|constable|staff|assistant\s+(?:city|town|county|manager|clerk)|deputy\s+(?:clerk|manager|city|town)|interim|acting|former)\b/iu;

const MAYOR_PRO_TEM_RE =
  /\b(?:mayor\s+pro[\s-]*tem(?:pore)?|pro[\s-]*tem(?:pore)?\s+mayor|vice[\s-]*mayor)\b/iu;

const MAYOR_RE = /\bmayor\b/iu;

const COUNCIL_TITLE_RE =
  /\b(?:council(?:\s*(?:member|man|woman|person|or|president|vice\s+president))?|councilmember|councilman|councilwoman|councilperson|councilor|alderman|alderwoman|alderperson|commissioner|president\s+of\s+council)\b/iu;

const SEAT_LABEL_RE =
  /\b((?:District|Ward|Post|Seat|Place)\s+(?:[A-Z0-9]+(?:-[A-Z0-9]+)?)|At[- ]Large)\b/iu;

const PLACEHOLDER_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|none|tbd|open|pending|resigned|deceased|former|interim|acting|appointed|to\s+be\s+filled|city\s+hall|town\s+hall|not\s+listed|n\/a)\b/iu;

const NAME_PREFIX_RE =
  /^(?:Hon\.?|Honorable|Mayor|Councilmember|Councilman|Councilwoman|Alderman|Commissioner|Dr\.|Mr\.|Mrs\.|Ms\.|Rev\.)\s+/iu;

/** Returns true when `url` is a Georgia Municipal Association member city page URL. */
export function isGaGmaLeagueUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.startsWith(GA_GMA_BASE_URL);
}

/**
 * Deterministic day-of-week shard (`0..6`) for rotating 1/7 of Georgia GMA cities each day.
 * Returns null if `today` is not a valid ISO calendar date (`YYYY-MM-DD`).
 */
export function gaGmaShardForDay(today: string): number | null {
  if (!IsoDateSchema.safeParse(today).success) return null;
  const date = new Date(`${today}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date.getUTCDay();
}

/**
 * Returns the deterministic 1/7 slice of Georgia GMA cities scheduled for `today`.
 * Shard 0 always begins with priority cities Atlanta and Savannah.
 */
export function gaGmaCitiesForDay(today: string): readonly GaGmaCityEntry[] {
  const shard = gaGmaShardForDay(today);
  if (shard === null) return [];
  return GA_GMA_CITY_REGISTRY.filter((entry) => entry.shard === shard);
}

/** Extracts visible, entity-decoded non-empty lines from a GMA city HTML page. */
export function extractGaGmaLines(html: string): string[] {
  const withoutScripts = html
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/giu, ' ');
  const withBreaks = withoutScripts
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|span|td|th|tr|dt|dd)>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ');
  const safeText = withBreaks.replace(/</gu, '&lt;');
  const decoded = load(`<pre>${safeText}</pre>`)('pre').text();
  return decoded
    .split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '');
}

export type GaGmaOfficialPair = {
  readonly title: string;
  readonly name: string;
};

/**
 * Extracts deduplicated `(title, name)` pairs strictly between `Elected Officials`
 * and `Appointed Officials` / `Key Roles`, skipping repeated entries (such as the
 * GMA quirk where the first official pair is printed twice).
 */
export function extractGaGmaOfficialPairs(html: string): {
  readonly foundSection: boolean;
  readonly pairs: readonly GaGmaOfficialPair[];
} {
  const lines = extractGaGmaLines(html);
  const headingIdx = lines.findIndex((line) => ELECTED_HEADING_RE.test(line));
  if (headingIdx < 0) return { foundSection: false, pairs: [] };

  const start = headingIdx + 1;
  let end = lines.length;
  for (let i = start; i < lines.length; i++) {
    if (STOP_HEADING_RE.test(lines[i] ?? '')) {
      end = i;
      break;
    }
  }

  const section = lines.slice(start, end);
  const seen = new Set<string>();
  const pairs: GaGmaOfficialPair[] = [];

  for (let i = 0; i + 1 < section.length; i += 2) {
    const title = section[i] ?? '';
    const name = section[i + 1] ?? '';
    if (title === '' || name === '') continue;
    const dedupKey = `${title.toLowerCase()}|${name.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    pairs.push({ title, name });
  }

  return { foundSection: true, pairs };
}

export type ClassifiedGaGmaTitle = {
  readonly kind: 'mayor' | 'council';
  readonly officeTitle: 'Mayor' | 'Council Member';
  readonly bodyName: 'Office of the Mayor' | 'City Council';
  readonly role: string | null;
  readonly seat: string | null;
};

/**
 * Classifies a GMA elected-official title line.
 * - Rejects ANY clerk or appointed title (including combined Clerk + Council titles).
 * - Maps `Mayor Pro Tem` / `Vice Mayor` as `Council Member` with role, NEVER a second Mayor.
 * - Accepts Mayor and Council / Alderman / Commissioner titles.
 */
export function classifyGaGmaTitle(rawTitle: string): ClassifiedGaGmaTitle | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title)) return null;

  // Combined Clerk + Council & appointed-official guard runs FIRST.
  if (APPOINTED_OR_CLERK_TITLE_RE.test(title)) return null;

  const seatMatch = SEAT_LABEL_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1]) : null;

  // Mayor Pro Tem / Vice Mayor MUST be checked BEFORE Mayor so it is never a second Mayor.
  if (MAYOR_PRO_TEM_RE.test(title)) {
    return {
      kind: 'council',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: /\bvice[\s-]*mayor\b/iu.test(title) ? 'Vice Mayor' : 'Mayor Pro Tem',
      seat,
    };
  }

  if (MAYOR_RE.test(title)) {
    return {
      kind: 'mayor',
      officeTitle: 'Mayor',
      bodyName: 'Office of the Mayor',
      role: null,
      seat: null,
    };
  }

  if (COUNCIL_TITLE_RE.test(title)) {
    let role: string | null = null;
    if (/\b(?:council\s+president|president\s+of\s+council)\b/iu.test(title)) {
      role = 'Council President';
    } else if (/\bvice\s+president\b/iu.test(title)) {
      role = 'Council Vice President';
    }
    return {
      kind: 'council',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role,
      seat,
    };
  }

  return null;
}

export type ParseGaGmaCityResult = {
  readonly rows: readonly DirectoryRow[];
  readonly held: boolean;
  readonly holdReason: 'oversized_board' | 'multiple_mayors' | 'unknown_size' | null;
  readonly droppedContact: number;
  readonly unread: readonly string[];
};

function cleanCandidateName(rawName: string): string {
  return words(rawName).replace(NAME_PREFIX_RE, '').trim();
}

/**
 * Parses one Georgia Municipal Association city HTML page into `DirectoryRow`s
 * with all safety guards enforced (elected-only boundary, duplicate first-pair skip,
 * clerk exclusion, Mayor Pro Tem as council member, oversized/multi-mayor holds,
 * `asOf: null` undated league fallback, and zero PII).
 */
export function parseGaGmaCityHtml(
  html: string,
  entry: GaGmaCityEntry,
  opts: {
    readonly readOn: string;
    readonly sourceUrl?: string;
    readonly maxElectedSeats?: number | null;
  },
): ParseGaGmaCityResult | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;

  const { foundSection, pairs } = extractGaGmaOfficialPairs(html);
  if (!foundSection) return null;

  const sourceUrl = opts.sourceUrl ?? entry.url;
  const maxSeats =
    opts.maxElectedSeats !== undefined ? opts.maxElectedSeats : entry.maxElectedSeats;
  const unread: string[] = [];
  let droppedContact = 0;

  type AcceptedOfficial = {
    readonly classified: ClassifiedGaGmaTitle;
    readonly holder: NonNullable<ReturnType<typeof holderName>>;
    readonly personKey: string;
    readonly rawTitle: string;
  };

  const accepted: AcceptedOfficial[] = [];
  const seenPeople = new Set<string>();
  const mayorKeys = new Set<string>();

  for (const pair of pairs) {
    if (looksPersonal(pair.title) || looksPersonal(pair.name)) {
      droppedContact++;
      continue;
    }

    const classified = classifyGaGmaTitle(pair.title);
    if (classified === null) {
      unread.push(`GA GMA ${entry.city}: skipped title (${pair.title})`);
      continue;
    }

    const cleanedName = cleanCandidateName(pair.name);
    if (cleanedName === '' || PLACEHOLDER_NAME_RE.test(cleanedName)) continue;

    const parsedHolder = holderName(cleanedName);
    if (parsedHolder === null || hasUnsafeComma(cleanedName, parsedHolder)) {
      unread.push(`GA GMA ${entry.city}: skipped unparseable name`);
      continue;
    }

    const personKey =
      nameKey(parsedHolder.first, parsedHolder.last) ?? parsedHolder.full.toLowerCase();

    if (classified.kind === 'mayor') {
      mayorKeys.add(personKey);
    }

    // Avoid double-counting the same person if listed twice under different titles.
    if (seenPeople.has(personKey)) continue;
    seenPeople.add(personKey);

    accepted.push({
      classified,
      holder: parsedHolder,
      personKey,
      rawTitle: pair.title,
    });
  }

  // Multi-mayor hold (e.g., Danville printing two mayors).
  if (mayorKeys.size > 1) {
    unread.push(`GA GMA ${entry.city}: held city listing ${String(mayorKeys.size)} mayors`);
    return {
      rows: [],
      held: true,
      holdReason: 'multiple_mayors',
      droppedContact,
      unread,
    };
  }

  // Unknown verified size hold: never guess council size.
  if (maxSeats === null) {
    unread.push(`GA GMA ${entry.city}: held city without verified elected seat count`);
    return {
      rows: [],
      held: true,
      holdReason: 'unknown_size',
      droppedContact,
      unread,
    };
  }

  // Oversized-city hold (more elected officials than verified council + mayor size).
  if (accepted.length > maxSeats) {
    unread.push(
      `GA GMA ${entry.city}: held oversized roster (${String(accepted.length)} > ${String(maxSeats)})`,
    );
    return {
      rows: [],
      held: true,
      holdReason: 'oversized_board',
      droppedContact,
      unread,
    };
  }

  const rawRows: DirectoryRow[] = accepted.map(({ classified, holder, rawTitle }) =>
    directoryRow({
      directory: GA_GMA_CITIES.key,
      unit: {
        state: 'GA',
        name: entry.city,
        kind: 'city',
        county: entry.county,
      },
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      seat: classified.seat,
      holder,
      role: classified.role,
      selection: 'elected',
      sourceUrl,
      quote: `${entry.city} | Elected Officials | ${rawTitle} | ${holder.full}`,
      readOn: opts.readOn,
      // GMA pages print no date: keep `asOf: null` so official city pages and certified results always win.
      asOf: null,
    }),
  );

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    held: false,
    holdReason: null,
    droppedContact: droppedContact + cleaned.droppedContact,
    unread,
  };
}

export type GaGmaReadOptions = {
  /** Optional explicit city subset (overrides daily 1/7 shard selection). */
  readonly cities?: readonly GaGmaCityEntry[];
  /** Optional explicit shard `0..6` (overrides day-of-week shard selection). */
  readonly shard?: number;
  /** When true, reads all 537 cities instead of the daily 1/7 slice. */
  readonly all?: boolean;
  /** Optional verified seat limit overrides keyed by 5-digit `fipsPlace` or `censusPid`. */
  readonly seatLimits?: ReadonlyMap<string, number> | Readonly<Record<string, number>>;
  /** Optional dated PeachFile proofs for second-proof corroboration (never adds seats). */
  readonly peachFileProofs?: readonly PeachFileProof[];
};

function isReadonlyMap(
  value: ReadonlyMap<string, number> | Readonly<Record<string, number>>,
): value is ReadonlyMap<string, number> {
  return value instanceof Map;
}

function resolveSeatLimit(
  entry: GaGmaCityEntry,
  overrides: GaGmaReadOptions['seatLimits'],
): number | null {
  if (overrides === undefined) return entry.maxElectedSeats;
  if (isReadonlyMap(overrides)) {
    return (
      overrides.get(entry.fipsPlace) ?? overrides.get(entry.censusPid) ?? entry.maxElectedSeats
    );
  }
  return overrides[entry.fipsPlace] ?? overrides[entry.censusPid] ?? entry.maxElectedSeats;
}

async function fetchGmaPage(
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<string | DirectoryRead | null> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'GA',
      transientStream: true,
      maxBytes: MAX_PAGE_BYTES,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );

  if (res.kind === 'challenge') {
    return { kind: 'refused', directory, url, status: res.status };
  }
  if (res.kind === 'error' && (res.status === 401 || res.status === 403 || res.status === 429)) {
    return { kind: 'refused', directory, url, status: res.status };
  }
  if (res.kind === 'disallowed') {
    return readFailure(directory, failureOf(url, res));
  }
  if (res.kind !== 'streamed') {
    return null;
  }
  if (res.aborted || res.status !== 200) {
    return null;
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Reads Georgia Municipal Association member city pages for the current day's 1/7
 * shard (or caller-selected subset), streaming strictly in memory with all accuracy
 * and zero-PII guards applied.
 */
export async function readGaGmaCities(
  ctx: RunContext,
  options: GaGmaReadOptions = {},
): Promise<DirectoryRead> {
  const directory = GA_GMA_CITIES.key;

  let targets: readonly GaGmaCityEntry[];
  if (options.cities !== undefined) {
    targets = options.cities;
  } else if (options.all === true) {
    targets = GA_GMA_CITY_REGISTRY;
  } else if (options.shard !== undefined) {
    targets = GA_GMA_CITY_REGISTRY.filter((entry) => entry.shard === options.shard);
  } else {
    targets = gaGmaCitiesForDay(ctx.today);
  }

  if (targets.length === 0) {
    return { kind: 'format', directory, url: GA_GMA_BASE_URL };
  }

  const allRows: DirectoryRow[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;
  let parsedPages = 0;
  let consecutiveFailures = 0;

  for (const entry of targets) {
    const body = await fetchGmaPage(ctx, directory, entry.url);
    if (typeof body !== 'string') {
      if (body !== null) return body;
      failed.push(entry.url);
      consecutiveFailures++;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES && parsedPages === 0) {
        return { kind: 'fetch_error', directory, url: entry.url };
      }
      continue;
    }

    consecutiveFailures = 0;
    documents++;
    const parsed = parseGaGmaCityHtml(body, entry, {
      readOn: ctx.today,
      sourceUrl: entry.url,
      maxElectedSeats: resolveSeatLimit(entry, options.seatLimits),
    });

    if (parsed === null) {
      unreadLines.push(`GA GMA ${entry.city}: missing Elected Officials section`);
      continue;
    }

    parsedPages++;
    droppedContact += parsed.droppedContact;
    unreadLines.push(...parsed.unread);
    if (!parsed.held) {
      allRows.push(...parsed.rows);
    }
  }

  if (documents === 0) {
    return { kind: 'fetch_error', directory, url: targets[0]?.url ?? GA_GMA_BASE_URL };
  }
  if (parsedPages === 0) {
    return { kind: 'format', directory, url: targets[0]?.url ?? GA_GMA_BASE_URL };
  }

  const finalRows =
    options.peachFileProofs !== undefined && options.peachFileProofs.length > 0
      ? corroborateWithPeachFile(allRows, options.peachFileProofs).rows
      : allRows;

  const cleaned = cleanRows(finalRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedContact + cleaned.droppedContact,
      unreadLines.length,
    ),
    refused: [],
    failed,
    unreadLines,
  };
}
