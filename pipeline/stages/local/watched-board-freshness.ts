// Strict post-turnover date, county, and bot-challenge verification for watched single-board
// addresses (`data/discovered/single-board-watches.json`).
//
// Core safety rules:
// 1. Address-only intake: URLs from search tables NEVER carry person names. Names are read ONLY
//    from the publisher's own page fetched by our reader.
// 2. Strict post-turnover freshness: accept names ONLY when the fetched page proves a date on or
//    after `lastChangeOfOffice` (explicit printed date — rejecting dynamic "today" timestamps —
//    or a verified content-hash change after `lastChangeOfOffice`). Otherwise save the address
//    and wait (`save_address_and_wait`) without emitting any names.
// 3. County verification: when `requireCountyMatch` is set (e.g., same-name townships across
//    Pennsylvania counties), the expected county name must appear on the page.
// 4. Refusal & login detection: HTTP 200 anti-bot challenges ("Client Challenge", "Just a moment")
//    and login walls are treated as refusals so we never parse junk or retry paid searches.
import { load } from 'cheerio';
import { IsoDateSchema } from '@citizenrun/shared';
import { forbiddenPlatformOfUrl } from '../../crawl/registry-schema.ts';
import type { SingleBoardWatchEntry } from '../../lib/held-discoveries.ts';
import { loadHeldDiscoveriesSync, type HeldDiscoveriesIndex } from '../../lib/held-discoveries.ts';
import { pageChangedAfterTermStart } from './bodies.ts';
import type { StoredBodyPage } from './bodies.ts';

export type WatchedBoardVerdict =
  | 'accept_names'
  | 'save_address_and_wait'
  | 'refused'
  | 'login_walled'
  | 'wrong_county'
  | 'unreadable';

export type WatchedBoardDateSource =
  'printed_date' | 'content_hash_change' | 'http_last_modified' | 'none';

export type WatchedBoardEvaluation = {
  readonly verdict: WatchedBoardVerdict;
  readonly saveAsWatched: boolean;
  readonly allowNames: boolean;
  readonly provenDate: string | null;
  readonly dateSource: WatchedBoardDateSource;
  readonly reason: string;
};

const BOT_CHALLENGE_RE =
  /\b(?:client\s+challenge|just\s+a\s+moment|checking\s+your\s+browser|attention\s+required!\s*\|\s*cloudflare|enable\s+javascript\s+and\s+cookies\s+to\s+continue|access\s+denied|request\s+blocked|bot\s+protection|pardon\s+our\s+interruption)\b/iu;

const LOGIN_WALL_RE =
  /\b(?:subscriber[- ]only|sign\s+in\s+to\s+(?:read|view|continue)|log\s+in\s+to\s+(?:read|view|continue)|please\s+subscribe\s+to\s+(?:read|continue)|members[- ]only\s+content|create\s+a\s+free\s+account\s+to\s+read)\b/iu;

const MONTH_INDEX: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const EXPLICIT_DATE_CONTEXT_RE =
  /(?:last\s+(?:updated|modified|revised)|updated|revised|as\s+of|effective|adopted|approved|reorganization\s+meeting|meeting\s+minutes|minutes\s+of|posted|published|current\s+as\s+of|roster\s+dated)\s*[:\-–—]?\s*/giu;

const ISO_DATE_RE = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/gu;
const SLASH_DATE_RE = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/gu;
const WRITTEN_DATE_RE =
  /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(0?[1-9]|[12]\d|3[01]),?\s+(20\d{2})\b/giu;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2040 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${String(year)}-${pad2(month)}-${pad2(day)}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

function extractDatesFromSnippet(snippet: string): string[] {
  const found: string[] = [];
  ISO_DATE_RE.lastIndex = 0;
  for (const m of snippet.matchAll(ISO_DATE_RE)) {
    const iso = validIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso !== null) found.push(iso);
  }
  SLASH_DATE_RE.lastIndex = 0;
  for (const m of snippet.matchAll(SLASH_DATE_RE)) {
    const iso = validIsoDate(Number(m[3]), Number(m[1]), Number(m[2]));
    if (iso !== null) found.push(iso);
  }
  WRITTEN_DATE_RE.lastIndex = 0;
  for (const m of snippet.matchAll(WRITTEN_DATE_RE)) {
    const monthNum = MONTH_INDEX[(m[1] ?? '').toLowerCase()];
    if (monthNum === undefined) continue;
    const iso = validIsoDate(Number(m[3]), monthNum, Number(m[2]));
    if (iso !== null) found.push(iso);
  }
  return found;
}

/** True when `html` or `status` represents a bot-protection challenge or refusal, even on HTTP 200. */
export function detectBotChallenge(html: string, status = 200): boolean {
  if (status === 401 || status === 403 || status === 429 || status === 451) return true;
  const head = html.slice(0, 8000);
  if (BOT_CHALLENGE_RE.test(head)) return true;
  const $ = load(head);
  const title = $('title').first().text().trim();
  return BOT_CHALLENGE_RE.test(title);
}

/** True when `html` appears gated behind a subscriber or member login wall. */
export function detectLoginWall(html: string): boolean {
  const spaced = html.replace(
    /<\/(?:p|div|h[1-6]|li|td|th|tr|br|section|article|header|footer)\b[^>]*>/giu,
    '$& ',
  );
  const $ = load(spaced);
  $('script, style, noscript').remove();
  const text = $.root().text().replace(/\s+/gu, ' ').slice(0, 12_000);
  return LOGIN_WALL_RE.test(text);
}

/**
 * Extracts the most recent explicit publication/update/meeting date printed in `html`.
 * Rejects dynamic "today" timestamps (dates strictly equal to `readOn` when `allowReadOnDate` is
 * false) and future dates beyond `readOn` so auto-generated footer clocks never forge freshness.
 */
export function extractPageFreshnessDate(
  html: string,
  opts: {
    readonly readOn: string;
    readonly allowReadOnDate?: boolean;
  },
): string | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const candidates: string[] = [];

  // 1. Standard HTML metadata tags (`article:modified_time`, `dcterms.modified`, `last-modified`).
  $('meta').each((_, el) => {
    const key = ($(el).attr('property') ?? $(el).attr('name') ?? $(el).attr('http-equiv') ?? '')
      .trim()
      .toLowerCase();
    if (
      key === 'article:modified_time' ||
      key === 'article:published_time' ||
      key === 'dcterms.modified' ||
      key === 'dc.date.modified' ||
      key === 'last-modified' ||
      key === 'revised'
    ) {
      const content = $(el).attr('content') ?? '';
      candidates.push(...extractDatesFromSnippet(content));
    }
  });

  // 2. Explicit contextual phrases ("Last Updated: ...", "Reorganization Meeting January 5, 2026").
  // Strip <script>/<style> noise before reading visible text.
  $('script, style, noscript').remove();
  const visible = $.root().text().replace(/\s+/gu, ' ');
  EXPLICIT_DATE_CONTEXT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = EXPLICIT_DATE_CONTEXT_RE.exec(visible)) !== null) {
    const after = visible.slice(match.index + match[0].length, match.index + match[0].length + 48);
    candidates.push(...extractDatesFromSnippet(after));
  }

  // Filter out future dates and (unless explicitly allowed) dynamic timestamps equal to `readOn`.
  const usable = candidates.filter((iso) => {
    if (iso > opts.readOn) return false;
    if (opts.allowReadOnDate !== true && iso === opts.readOn) return false;
    return true;
  });
  if (usable.length === 0) return null;
  usable.sort();
  return usable[usable.length - 1] ?? null;
}

/** True when `county` (minus trailing "County"/"Parish"/"Borough") appears as a word on the page. */
export function pageMentionsCounty(html: string, county: string): boolean {
  const base = county
    .trim()
    .replace(/\s+(?:County|Parish|Borough|Census Area|Municipality)$/iu, '')
    .trim();
  if (base === '') return true;
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const re = new RegExp(`\\b${escaped}\\b`, 'iu');
  const $ = load(html);
  $('script, style, noscript').remove();
  return re.test($.root().text());
}

export type VerifyWatchedBoardInput = {
  readonly html: string;
  readonly status?: number;
  readonly state: string;
  readonly county: string;
  readonly requireCountyMatch: boolean;
  /** ISO date (`YYYY-MM-DD`) of the last election/handover/term start for this board. */
  readonly lastChangeOfOffice: string;
  /** ISO date (`YYYY-MM-DD`) of the current read. */
  readonly readOn: string;
  /** Optional stored body page metadata for content-hash diff proof (`pageChangedAfterTermStart`). */
  readonly storedPage?: StoredBodyPage;
  /** Optional HTTP `Last-Modified` header (`YYYY-MM-DD` or RFC date string). */
  readonly httpLastModified?: string | null;
};

function parseHttpLastModifiedIso(raw: string | null | undefined, readOn: string): string | null {
  if (raw === undefined || raw === null || raw.trim() === '') return null;
  const trimmed = raw.trim();
  if (IsoDateSchema.safeParse(trimmed).success) {
    return trimmed <= readOn ? trimmed : null;
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  const iso = new Date(ms).toISOString().slice(0, 10);
  if (!IsoDateSchema.safeParse(iso).success || iso > readOn) return null;
  return iso;
}

/**
 * Evaluates a fetched single-board page against strict post-turnover freshness and identity gates.
 *
 * Guarantees:
 * - Bot challenges (even HTTP 200) -> `refused` (`allowNames: false`, `saveAsWatched: false`).
 * - Login walls -> `login_walled` (`allowNames: false`, `saveAsWatched: false`).
 * - Missing county on county-sensitive boards (e.g., PA townships) -> `wrong_county`.
 * - No proven date >= `lastChangeOfOffice` -> `save_address_and_wait` (`saveAsWatched: true`,
 *   `allowNames: false`) so the free reader keeps watching without emitting stale names.
 * - Proven post-turnover date >= `lastChangeOfOffice` -> `accept_names`.
 */
export function verifyWatchedBoardPage(input: VerifyWatchedBoardInput): WatchedBoardEvaluation {
  const status = input.status ?? 200;
  if (detectBotChallenge(input.html, status)) {
    return {
      verdict: 'refused',
      saveAsWatched: false,
      allowNames: false,
      provenDate: null,
      dateSource: 'none',
      reason: `http_${String(status)}_or_bot_challenge`,
    };
  }
  if (status >= 400) {
    return {
      verdict: 'unreadable',
      saveAsWatched: false,
      allowNames: false,
      provenDate: null,
      dateSource: 'none',
      reason: `http_${String(status)}`,
    };
  }
  if (detectLoginWall(input.html)) {
    return {
      verdict: 'login_walled',
      saveAsWatched: false,
      allowNames: false,
      provenDate: null,
      dateSource: 'none',
      reason: 'login_wall_detected',
    };
  }
  if (input.requireCountyMatch && !pageMentionsCounty(input.html, input.county)) {
    return {
      verdict: 'wrong_county',
      saveAsWatched: false,
      allowNames: false,
      provenDate: null,
      dateSource: 'none',
      reason: 'county_not_printed_on_page',
    };
  }

  // 1. Content-hash change proof across the turnover boundary (strongest proof against stale pages).
  if (
    input.storedPage !== undefined &&
    pageChangedAfterTermStart(input.storedPage, input.lastChangeOfOffice)
  ) {
    const changedDate =
      input.storedPage.lastChangedAt !== undefined && input.storedPage.lastChangedAt !== null
        ? input.storedPage.lastChangedAt.slice(0, 10)
        : input.storedPage.checkedAt.slice(0, 10);
    return {
      verdict: 'accept_names',
      saveAsWatched: true,
      allowNames: true,
      provenDate: changedDate,
      dateSource: 'content_hash_change',
      reason: 'page_changed_after_last_turnover',
    };
  }

  // 2. Explicit printed date (rejecting dynamic footer clocks equal to readOn).
  const printedDate = extractPageFreshnessDate(input.html, { readOn: input.readOn });
  if (printedDate !== null && printedDate >= input.lastChangeOfOffice) {
    return {
      verdict: 'accept_names',
      saveAsWatched: true,
      allowNames: true,
      provenDate: printedDate,
      dateSource: 'printed_date',
      reason: 'printed_date_after_last_turnover',
    };
  }

  // 3. HTTP Last-Modified header strictly before readOn and >= lastChangeOfOffice.
  const httpDate = parseHttpLastModifiedIso(input.httpLastModified, input.readOn);
  if (httpDate !== null && httpDate < input.readOn && httpDate >= input.lastChangeOfOffice) {
    return {
      verdict: 'accept_names',
      saveAsWatched: true,
      allowNames: true,
      provenDate: httpDate,
      dateSource: 'http_last_modified',
      reason: 'http_last_modified_after_last_turnover',
    };
  }

  return {
    verdict: 'save_address_and_wait',
    saveAsWatched: true,
    allowNames: false,
    provenDate: printedDate ?? httpDate,
    dateSource:
      printedDate !== null ? 'printed_date' : httpDate !== null ? 'http_last_modified' : 'none',
    reason:
      printedDate !== null || httpDate !== null
        ? 'page_date_older_than_last_turnover'
        : 'no_post_turnover_date_on_page',
  };
}

export type SingleBoardWatchTarget = {
  readonly entry: SingleBoardWatchEntry;
  readonly priority: 1 | 2 | 3;
  readonly requireCountyMatch: boolean;
};

/**
 * Builds the prioritized free single-board watch queue from `data/discovered/single-board-watches.json`:
 * - Priority 1: `new_site` (never-seen official sites)
 * - Priority 2: `new_page_on_held_site` (new board pages on sites we already hold)
 * - Priority 3: `held_address`
 * Drops login-walled, non-recurring, refused, 404, and forbidden-platform URLs.
 */
export function buildSingleBoardWatchQueue(
  opts: {
    readonly state?: string;
    readonly index?: HeldDiscoveriesIndex;
  } = {},
): readonly SingleBoardWatchTarget[] {
  const index = opts.index ?? loadHeldDiscoveriesSync();
  const stateFilter = opts.state?.trim().toUpperCase();
  const out: SingleBoardWatchTarget[] = [];
  const seen = new Set<string>();

  for (const entry of index.singleBoardWatches.entries) {
    if (stateFilter !== undefined && entry.state !== stateFilter) continue;
    if (!entry.free_recurring) continue;
    if (entry.check_verdict === 'refused' || entry.check_verdict === 'gone_404') continue;
    if (entry.page_kind === 'login_walled_news') continue;
    if (forbiddenPlatformOfUrl(entry.url) !== null) continue;
    const dedupeKey = `${entry.unit_key}|${entry.url}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const priority: 1 | 2 | 3 =
      entry.address_status === 'new_site'
        ? 1
        : entry.address_status === 'new_page_on_held_site'
          ? 2
          : 3;
    // Townships and Pennsylvania municipalities routinely share names across counties.
    const requireCountyMatch =
      entry.kind === 'township' || entry.state === 'PA' || entry.county.trim() !== '';

    out.push({ entry, priority, requireCountyMatch });
  }

  out.sort(
    (a, b) =>
      a.priority - b.priority ||
      (b.entry.seats_in_table ?? 0) - (a.entry.seats_in_table ?? 0) ||
      (a.entry.state < b.entry.state ? -1 : a.entry.state > b.entry.state ? 1 : 0) ||
      (a.entry.unit_key < b.entry.unit_key ? -1 : a.entry.unit_key > b.entry.unit_key ? 1 : 0),
  );
  return out;
}
