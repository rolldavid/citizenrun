// Nationwide blank-roster minutes & WordPress past-event fallback parser.
// When an official municipal or governing-body roster page (e.g. `/board-of-alderman/`) is blank
// of person names, this module probes same-site `/agendas-minutes/`, WordPress `The Events
// Calendar` past events (`wp-json/tribe/events/v1/events?start_date=<18-months-ago>&per_page=10`),
// and WordPress PDF media (`wp-json/wp/v2/media?mime_type=application/pdf&per_page=10`), then
// extracts sitting Mayors, Aldermen, Councilmembers, and Trustees from call-to-order and roll-call
// lines with strict date-freshness, staff-exclusion, PII-stripping, and non-person guards.
import { load } from 'cheerio';
import { looksPersonal, parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { forbiddenPlatformOf } from '../../../crawl/registry-schema.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { holderName, words, type HolderName } from '../../../sources/state-local-rosters/types.ts';
import {
  containsAnyPii,
  normalizeAuditDate,
  stripInlinePii,
} from '../../../sources/audit-rosters/officer-page-extract.ts';
import { extractHtmlText } from '../../text-html.ts';
import { extractPdfText } from '../../text-pdf.ts';
import { decodeHtml } from '../../text-decode.ts';
import { textKeys } from '../../../extract/grounding.ts';
import { readMembers, type BodyMember, type MemberRole } from './members.ts';

/** Singular and plural municipal governance URL slugs probed when standard nav omits them. */
export const MUNICIPAL_GOVERNANCE_SLUG_VARIANTS: readonly string[] = [
  '/board-of-alderman',
  '/board-of-aldermen',
  '/mayor-and-aldermen',
  '/mayor-and-board',
  '/aldermen',
  '/elected-officials',
];

const DEFAULT_MONTHS_BACK = 18;
const DEFAULT_PER_PAGE = 10;
const DEFAULT_MAX_OFFICIALS = 20;
const DEFAULT_MAX_REQUESTS = 6;
const MAX_FALLBACK_BYTES = 10_000_000;

export type MinutesMeetingCandidate = {
  readonly url: string;
  readonly title: string;
  readonly meetingDate: string | null;
  readonly isPdf: boolean;
  readonly source: 'minutes_index' | 'tribe_events' | 'wp_media';
  readonly inlineText?: string;
};

export type MinutesOfficial = {
  readonly name: HolderName;
  readonly role: MemberRole;
  readonly title: string;
  readonly seat: string | null;
  readonly quote: string;
};

export type MinutesRollCallResult = {
  readonly meetingDate: string | null;
  readonly officials: readonly MinutesOfficial[];
  readonly members: readonly BodyMember[];
  readonly droppedStaffCount: number;
  readonly droppedNonPersonCount: number;
  readonly rejectedReason: 'undated' | 'stale' | 'future_date' | 'overflow' | 'no_officials' | null;
};

export type MinutesFallbackProbePlan = {
  readonly startDate: string;
  readonly minutesIndexUrls: readonly string[];
  readonly tribeEventsUrl: string | null;
  readonly wpMediaPdfUrl: string | null;
  readonly directMeetingLinks: readonly MinutesMeetingCandidate[];
};

export type BlankRosterMinutesResult = {
  readonly triggered: boolean;
  readonly probeUrls: readonly string[];
  readonly meetingsInspected: number;
  readonly meetingDate: string | null;
  readonly meetingSourceUrl: string | null;
  readonly officials: readonly MinutesOfficial[];
  readonly members: readonly BodyMember[];
  readonly droppedStaffCount: number;
  readonly droppedStaleCount: number;
};

const GOVERNANCE_PAGE_CUE_RE =
  /\b(?:board\s+of\s+(?:alder(?:m[ae]n|persons?)|trustees|commissioners|supervisors|select(?:m[ae]n|persons?)|directors)|(?:city|town|village|borough|common|municipal)\s+(?:council|board)|mayor\s+(?:and|&)\s+(?:alder(?:m[ae]n|persons?)|board|council)|alder(?:m[ae]n|persons?)|elected\s+officials|governing\s+(?:body|board))\b/iu;

const MEETING_TITLE_CUE_RE =
  /\b(?:board\s+of\s+alder(?:m[ae]n|persons?)|alder(?:m[ae]n|persons?)|city\s+council|town\s+(?:council|board)|village\s+(?:board|council|trustees)|board\s+of\s+trustees|regular\s+(?:session|meeting)|special\s+(?:session|meeting)|meeting\s+(?:minutes|agenda|notice)|council\s+(?:minutes|agenda|meeting)|board\s+(?:minutes|agenda|meeting)|minutes|agenda)\b/iu;

const NON_MEETING_PDF_RE =
  /\b(?:fee\s*schedule|fees|permit|application|zoning\s+map|utility\s+bill|water\s+quality|consumer\s+confidence|ccr|newsletter|brochure|employment|job\s+posting|rfp|bid\s+packet|pavilion|rental|shelter|burn\s+permit|building\s+code|trash|recycling)\b/iu;

const STAFF_OR_GUEST_LINE_RE =
  /^(?:also\s+present|staff\s+present|others?\s+present|guests?(?:\s+present)?|visitors?(?:\s+present)?|citizens?(?:\s+present)?|public(?:\s+present)?|city\s+staff|town\s+staff|village\s+staff|department\s+heads?|employees?\s+present|absent\s+staff|media|press)\s*[:\-–—]/iu;

const STAFF_TITLE_RE =
  /\b(?:city\s+clerk|village\s+clerk|town\s+clerk|deputy\s+clerk|assistant\s+clerk|board\s+clerk|clerk|city\s+administrator|town\s+administrator|village\s+administrator|administrator|city\s+manager|town\s+manager|village\s+manager|manager|city\s+attorney|town\s+attorney|village\s+attorney|attorney|legal\s+counsel|counsel|solicitor|finance\s+director|finance\s+officer|cfo|treasurer|collector|police\s+chief|chief\s+of\s+police|fire\s+chief|marshal|superintendent|public\s+works|utilities?\s+director|street\s+commissioner|engineer|planner|building\s+inspector|secretary|recording\s+secretary|bookkeeper|accountant|cpa|auditor|reporter|editor|guest|visitor|citizen|resident|staff|employee|chief|director\s+of)\b/iu;

const NON_PERSON_TOKENS: ReadonlySet<string> = new Set([
  'agenda',
  'minutes',
  'meeting',
  'regular',
  'special',
  'session',
  'quorum',
  'motion',
  'seconded',
  'carried',
  'approved',
  'adjourned',
  'adjournment',
  'pledge',
  'allegiance',
  'invocation',
  'prayer',
  'public',
  'comment',
  'forum',
  'hearing',
  'notice',
  'ordinance',
  'resolution',
  'budget',
  'report',
  'reports',
  'consent',
  'business',
  'unfinished',
  'committee',
  'commission',
  'board',
  'council',
  'aldermen',
  'alderman',
  'alderperson',
  'trustees',
  'trustee',
  'mayor',
  'city',
  'town',
  'village',
  'county',
  'hall',
  'office',
  'department',
  'police',
  'fire',
  'water',
  'sewer',
  'street',
  'streets',
  'park',
  'parks',
  'vacant',
  'vacancy',
  'none',
  'absent',
  'present',
  'excused',
  'remote',
  'zoom',
  'roll',
  'call',
  'order',
  'called',
  'presiding',
  'ward',
  'district',
  'seat',
  'position',
  'january',
  'february',
  'march',
  'april',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'missouri',
  'unknown',
  'tbd',
]);

/** Computes `YYYY-MM-DD` shifted backwards by `monthsBack` months from `today` (`YYYY-MM-DD`). */
export function subtractMonthsIso(today: string, monthsBack = DEFAULT_MONTHS_BACK): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(today.trim());
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return today;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const firstOfTarget = new Date(Date.UTC(year, month - monthsBack, 1));
  const targetYear = firstOfTarget.getUTCFullYear();
  const targetMonth = firstOfTarget.getUTCMonth();
  const lastDayOfTarget = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTarget);
  const y = String(targetYear).padStart(4, '0');
  const mo = String(targetMonth + 1).padStart(2, '0');
  const d = String(clampedDay).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

function sameSiteHttpsUrl(rawHref: string, baseUrl: string): string | null {
  const trimmed = rawHref.trim();
  if (
    trimmed === '' ||
    trimmed.startsWith('#') ||
    /^(?:mailto|tel|javascript|data):/iu.test(trimmed)
  ) {
    return null;
  }
  try {
    const base = new URL(baseUrl);
    const resolved = new URL(trimmed, base);
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    if (resolved.protocol !== 'https:') return null;
    resolved.hash = '';
    const baseHost = base.hostname.toLowerCase().replace(/^www\./u, '');
    const resolvedHost = resolved.hostname.toLowerCase().replace(/^www\./u, '');
    if (resolvedHost !== baseHost) return null;
    if (forbiddenPlatformOf(resolved.hostname.toLowerCase()) !== null) return null;
    const safe = parseSafeUrl(resolved.href, SOURCE_URL_MAX)?.url ?? null;
    if (safe === null || looksPersonal(safe)) return null;
    return safe;
  } catch {
    return null;
  }
}

/**
 * Extracts a `YYYY-MM-DD` date from a meeting title, URL slug, or minutes document header
 * (supporting `2025-11-03`, `11-3-2025`, `11/03/2025`, `1-6-25`, `November 3, 2025`).
 */
export function extractMeetingDate(text: string): string | null {
  const normalized = normalizeAuditDate(text);
  if (normalized !== null && /^\d{4}-\d{2}-\d{2}$/u.test(normalized)) {
    return normalized;
  }
  // Hyphenated US dates common in WordPress event slugs: `11-3-2025`, `4-15-2025`, `1-6-25`.
  const usDash = /\b(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])-(20\d{2}|\d{2})\b/u.exec(text);
  if (usDash?.[1] !== undefined && usDash[2] !== undefined && usDash[3] !== undefined) {
    const year = usDash[3].length === 2 ? `20${usDash[3]}` : usDash[3];
    const mo = usDash[1].padStart(2, '0');
    const day = usDash[2].padStart(2, '0');
    const check = normalizeAuditDate(`${year}-${mo}-${day}`);
    if (check !== null) return check;
  }
  return null;
}

function isDateFresh(
  meetingDate: string | null,
  options: {
    readonly today: string;
    readonly monthsBack?: number;
    readonly lastElectionDate?: string | null;
  },
): 'ok' | 'undated' | 'stale' | 'future_date' {
  if (meetingDate === null || !/^\d{4}-\d{2}-\d{2}$/u.test(meetingDate)) return 'undated';
  if (meetingDate > options.today) return 'future_date';
  const cutoff = subtractMonthsIso(options.today, options.monthsBack ?? DEFAULT_MONTHS_BACK);
  if (meetingDate < cutoff) return 'stale';
  if (
    options.lastElectionDate !== undefined &&
    options.lastElectionDate !== null &&
    meetingDate < options.lastElectionDate
  ) {
    return 'stale';
  }
  return 'ok';
}

/**
 * True when an official municipal/board roster page carries a governing-body heading or URL path
 * yet standard member extraction finds `0` valid members (e.g. a blank `/board-of-alderman/` page
 * printing only the heading "Board of Aldermen").
 */
export function isBlankRosterPage(html: string, pageUrl: string): boolean {
  const text = extractHtmlText(html);
  const pathCue = GOVERNANCE_PAGE_CUE_RE.test(pageUrl.replace(/[-_/]+/gu, ' '));
  const textCue = GOVERNANCE_PAGE_CUE_RE.test(text);
  if (!pathCue && !textCue) return false;
  const keys = textKeys(text);
  const list = readMembers(html, pageUrl, keys);
  return !list.tooMany && list.members.length === 0;
}

/**
 * Builds the ordered fallback probe plan for a blank municipal roster page:
 * 1. Same-site `/agendas-minutes/` (plus any discovered minutes/agendas links from `pageHtml`),
 * 2. WordPress `The Events Calendar` REST endpoint with explicit past `start_date` (`18 months` ago),
 * 3. WordPress `wp-json/wp/v2/media?mime_type=application/pdf&per_page=10`.
 */
export function buildMinutesFallbackProbeUrls(
  siteUrl: string,
  today: string,
  pageHtml?: string,
  options: { readonly monthsBack?: number; readonly perPage?: number } = {},
): MinutesFallbackProbePlan {
  const startDate = subtractMonthsIso(today, options.monthsBack ?? DEFAULT_MONTHS_BACK);
  const perPage = options.perPage ?? DEFAULT_PER_PAGE;

  let originUrl: string;
  try {
    originUrl = `${new URL(siteUrl).origin}/`;
  } catch {
    return {
      startDate,
      minutesIndexUrls: [],
      tribeEventsUrl: null,
      wpMediaPdfUrl: null,
      directMeetingLinks: [],
    };
  }

  const indexUrls: string[] = [];
  const seenIndex = new Set<string>();
  const addIndex = (candidate: string | null) => {
    if (candidate === null || seenIndex.has(candidate)) return;
    seenIndex.add(candidate);
    indexUrls.push(candidate);
  };

  let directMeetingLinks: readonly MinutesMeetingCandidate[] = [];
  if (pageHtml !== undefined && pageHtml !== '') {
    const $ = load(pageHtml);
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') ?? '';
      const anchor = words($(el).text());
      const resolved = sameSiteHttpsUrl(href, siteUrl);
      if (resolved === null) return;
      const combo = `${anchor} ${new URL(resolved).pathname}`;
      if (
        /\b(?:agendas?[-_\s]*(?:and|&)?[-_\s]*minutes|minutes|agendas?)\b/iu.test(combo) &&
        !/\.pdf(?:[?#]|$)/iu.test(resolved)
      ) {
        addIndex(resolved);
      }
    });
    directMeetingLinks = extractMeetingLinksFromMinutesIndex(pageHtml, siteUrl, {
      today,
      ...(options.monthsBack !== undefined ? { monthsBack: options.monthsBack } : {}),
    });
  }

  addIndex(sameSiteHttpsUrl('/agendas-minutes/', originUrl));

  const tribeEventsUrl = sameSiteHttpsUrl(
    `/wp-json/tribe/events/v1/events?start_date=${encodeURIComponent(startDate)}&per_page=${String(perPage)}`,
    originUrl,
  );
  const wpMediaPdfUrl = sameSiteHttpsUrl(
    `/wp-json/wp/v2/media?mime_type=application/pdf&per_page=${String(perPage)}`,
    originUrl,
  );

  return {
    startDate,
    minutesIndexUrls: indexUrls,
    tribeEventsUrl,
    wpMediaPdfUrl,
    directMeetingLinks,
  };
}

/**
 * Parses WordPress `The Events Calendar` (`wp-json/tribe/events/v1/events`) JSON into fresh
 * council/board meeting candidates sorted newest-first, extracting any inline description text and
 * attached same-site PDF links.
 */
export function parseTribeEventsResponse(
  jsonText: string,
  siteUrl: string,
  options: {
    readonly today: string;
    readonly monthsBack?: number;
    readonly lastElectionDate?: string | null;
  },
): readonly MinutesMeetingCandidate[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null) return [];
  const events = (parsed as { readonly events?: unknown }).events;
  if (!Array.isArray(events)) return [];

  const out: MinutesMeetingCandidate[] = [];
  const seen = new Set<string>();

  for (const item of events) {
    if (typeof item !== 'object' || item === null) continue;
    const ev = item as Record<string, unknown>;
    const rawUrl = typeof ev['url'] === 'string' ? ev['url'] : '';
    const rawTitle = typeof ev['title'] === 'string' ? words(load(ev['title']).text()) : '';
    const rawStart = typeof ev['start_date'] === 'string' ? ev['start_date'] : '';
    const rawDesc = typeof ev['description'] === 'string' ? ev['description'] : '';

    const meetingDate =
      extractMeetingDate(rawStart) ?? extractMeetingDate(rawTitle) ?? extractMeetingDate(rawUrl);
    if (isDateFresh(meetingDate, options) !== 'ok') continue;

    const descText = rawDesc !== '' ? extractHtmlText(`<body>${rawDesc}</body>`) : '';
    const combinedCue = `${rawTitle} ${rawUrl} ${descText.slice(0, 400)}`;
    if (!MEETING_TITLE_CUE_RE.test(combinedCue)) continue;

    // Extract any same-site PDF minutes linked inside the event description.
    if (rawDesc !== '') {
      const $d = load(rawDesc);
      $d('a[href]').each((_, a) => {
        const pdfUrl = sameSiteHttpsUrl($d(a).attr('href') ?? '', siteUrl);
        if (pdfUrl === null || !/\.pdf(?:[?#]|$)/iu.test(pdfUrl) || seen.has(pdfUrl)) return;
        if (NON_MEETING_PDF_RE.test(pdfUrl)) return;
        seen.add(pdfUrl);
        out.push({
          url: pdfUrl,
          title: rawTitle || words($d(a).text()) || 'Meeting Minutes PDF',
          meetingDate,
          isPdf: true,
          source: 'tribe_events',
        });
      });
    }

    const safeUrl = sameSiteHttpsUrl(rawUrl, siteUrl);
    if (safeUrl !== null && !seen.has(safeUrl)) {
      seen.add(safeUrl);
      out.push({
        url: safeUrl,
        title: rawTitle || 'Board Meeting',
        meetingDate,
        isPdf: /\.pdf(?:[?#]|$)/iu.test(safeUrl),
        source: 'tribe_events',
        ...(descText.trim() !== '' ? { inlineText: descText } : {}),
      });
    }
  }

  return out.sort((a, b) => (b.meetingDate ?? '').localeCompare(a.meetingDate ?? ''));
}

/**
 * Parses WordPress `wp-json/wp/v2/media?mime_type=application/pdf` JSON into fresh board/council
 * minutes PDF candidates, strictly skipping fee schedules, permits, maps, and unrelated uploads.
 */
export function parseWpMediaPdfResponse(
  jsonText: string,
  siteUrl: string,
  options: {
    readonly today: string;
    readonly monthsBack?: number;
    readonly lastElectionDate?: string | null;
  },
): readonly MinutesMeetingCandidate[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const out: MinutesMeetingCandidate[] = [];
  const seen = new Set<string>();

  for (const item of parsed) {
    if (typeof item !== 'object' || item === null) continue;
    const media = item as Record<string, unknown>;
    const rawUrl = typeof media['source_url'] === 'string' ? media['source_url'] : '';
    const safeUrl = sameSiteHttpsUrl(rawUrl, siteUrl);
    if (safeUrl === null || !/\.pdf(?:[?#]|$)/iu.test(safeUrl) || seen.has(safeUrl)) continue;

    const titleObj = media['title'];
    const rawTitle =
      typeof titleObj === 'object' &&
      titleObj !== null &&
      typeof (titleObj as Record<string, unknown>)['rendered'] === 'string'
        ? words(load((titleObj as Record<string, unknown>)['rendered'] as string).text())
        : '';
    const rawDate = typeof media['date'] === 'string' ? media['date'] : '';

    const combo = `${rawTitle} ${safeUrl}`;
    if (NON_MEETING_PDF_RE.test(combo)) continue;
    if (!MEETING_TITLE_CUE_RE.test(combo)) continue;

    const meetingDate =
      extractMeetingDate(rawTitle) ?? extractMeetingDate(safeUrl) ?? extractMeetingDate(rawDate);
    if (isDateFresh(meetingDate, options) !== 'ok') continue;

    seen.add(safeUrl);
    out.push({
      url: safeUrl,
      title: rawTitle || 'Minutes PDF',
      meetingDate,
      isPdf: true,
      source: 'wp_media',
    });
  }

  return out.sort((a, b) => (b.meetingDate ?? '').localeCompare(a.meetingDate ?? ''));
}

/**
 * Extracts recent same-site meeting/event/minutes links (`/event/...`, `/minutes/...`, `*.pdf`)
 * from an `/agendas-minutes/` HTML index page, sorted newest-first within the freshness window.
 */
export function extractMeetingLinksFromMinutesIndex(
  html: string,
  pageUrl: string,
  options: {
    readonly today: string;
    readonly monthsBack?: number;
    readonly lastElectionDate?: string | null;
  },
): readonly MinutesMeetingCandidate[] {
  const $ = load(html);
  const out: MinutesMeetingCandidate[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const safeUrl = sameSiteHttpsUrl(href, pageUrl);
    if (safeUrl === null || seen.has(safeUrl)) return;
    if (/\/(?:paged?-\d+|page\/\d+)/iu.test(safeUrl)) return;

    const anchor = words($(el).text());
    const pathname = new URL(safeUrl).pathname;
    const isPdf = /\.pdf(?:[?#]|$)/iu.test(safeUrl);
    const isEvent = /\/event\/[^/]+/iu.test(pathname);
    const isMinutesLink =
      isEvent ||
      isPdf ||
      /\b(?:minutes|agenda|meeting[-_]notice|board[-_]meeting|council[-_]meeting)\b/iu.test(
        `${anchor} ${pathname}`,
      );
    if (!isMinutesLink) return;
    if (isPdf && NON_MEETING_PDF_RE.test(`${anchor} ${pathname}`)) return;

    const meetingDate = extractMeetingDate(anchor) ?? extractMeetingDate(pathname);
    if (isDateFresh(meetingDate, options) !== 'ok') return;

    if (!isEvent && !MEETING_TITLE_CUE_RE.test(`${anchor} ${pathname}`)) return;

    seen.add(safeUrl);
    out.push({
      url: safeUrl,
      title: anchor || 'Meeting Notice',
      meetingDate,
      isPdf,
      source: 'minutes_index',
    });
  });

  return out.sort((a, b) => (b.meetingDate ?? '').localeCompare(a.meetingDate ?? ''));
}

// ============================================================================
// Roll-call & Call-to-Order Sitting Officials Extractor
// ============================================================================

function parseCleanOfficialName(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replace(/^(?:hon\.?|honorable|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu, '')
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(
        /\s*[-–—]\s*(?:present|here|aye|yes|remote|via\s+zoom|ward\s+\d+|district\s+\d+).*$/iu,
        '',
      )
      .replace(/^[:.,;\-–—•*]+\s*|\s*[:.,;\-–—•*]+$/gu, ''),
  );
  if (cleaned === '' || cleaned.length > 55) return null;
  if (/\d|@|https?:\/\/|www\./iu.test(cleaned)) return null;
  if (containsAnyPii(cleaned) || looksPersonal(cleaned)) return null;
  if (STAFF_TITLE_RE.test(cleaned)) return null;

  const parsed = holderName(cleaned);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;

  const tokens = parsed.full
    .toLowerCase()
    .replace(/[^a-z\s'-]/gu, ' ')
    .split(/\s+/u)
    .filter(Boolean);
  if (tokens.length < 2 || tokens.length > 4) return null;
  if (tokens.some((tok) => NON_PERSON_TOKENS.has(tok))) return null;
  return parsed;
}

function normalizeMinutesTitle(raw: string): {
  readonly title: string;
  readonly role: MemberRole;
  readonly seat: string | null;
} | null {
  const clean = words(raw);
  if (clean === '' || STAFF_TITLE_RE.test(clean)) return null;

  const seatMatch =
    /\b((?:ward|district|seat|position|place|zone)\s*(?:#?\s*[0-9A-Za-z]+))\b/iu.exec(clean);
  const seat = seatMatch?.[1] !== undefined ? words(seatMatch[1]) : null;

  if (/\bmayor\s+pro\s*tem(?:pore)?\b/iu.test(clean)) {
    return { title: 'Mayor Pro Tem', role: 'member', seat };
  }
  if (/\bvice\s+mayor\b/iu.test(clean)) {
    return { title: 'Vice Mayor', role: 'member', seat };
  }
  if (/\bmayor\b/iu.test(clean)) {
    return { title: 'Mayor', role: 'mayor', seat: null };
  }
  if (/\balder(?:m[ae]n|wom[ae]n|persons?)\b/iu.test(clean)) {
    return { title: 'Alderperson', role: 'member', seat };
  }
  if (
    /\b(?:council\s*(?:members?|m[ae]n|wom[ae]n|persons?)|councilmembers?|council(?:l)?ors?)\b/iu.test(
      clean,
    )
  ) {
    return { title: 'Council Member', role: 'member', seat };
  }
  if (/\btrustees?\b/iu.test(clean)) {
    return { title: 'Trustee', role: 'member', seat };
  }
  if (/\bcommissioners?\b/iu.test(clean)) {
    return { title: 'Commissioner', role: 'member', seat };
  }
  if (/\bsupervisors?\b/iu.test(clean)) {
    return { title: 'Supervisor', role: 'member', seat };
  }
  if (/\bselect(?:m[ae]n|wom[ae]n|persons?)\b/iu.test(clean)) {
    return { title: 'Selectboard Member', role: 'member', seat };
  }
  if (/\b(?:board\s+)?(?:president|chair(?:man|woman|person)?|member)\b/iu.test(clean)) {
    const title = /\bpresident\b/iu.test(clean)
      ? 'Board President'
      : /\bchair/iu.test(clean)
        ? 'Chair'
        : 'Board Member';
    return { title, role: 'member', seat };
  }
  return null;
}

const CALL_TO_ORDER_PATTERNS: readonly RegExp[] = [
  /\b(Mayor(?:\s+Pro\s*Tem(?:pore)?)?|Vice\s+Mayor|Board\s+President|President|Chair(?:man|woman|person)?)\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][\p{L}'’-]+(?:\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\s+(?:called\s+the\b[^.\n]{0,80}\bto\s+order|presided|presiding)\b/gu,
  /\bcalled\s+(?:the\b[^.\n]{0,80}\b)?to\s+order\s+by\s+(Mayor(?:\s+Pro\s*Tem(?:pore)?)?|Vice\s+Mayor|Board\s+President|President|Chair(?:man|woman|person)?)\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][\p{L}'’-]+(?:\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\b/gu,
  /\bPresiding\s*:\s*(Mayor(?:\s+Pro\s*Tem(?:pore)?)?|Vice\s+Mayor|Board\s+President|Chair(?:man|woman|person)?)\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][\p{L}'’-]+(?:\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\b/gu,
];

const ROLL_CALL_HEADER_RE =
  /^(?:(Alder(?:m[ae]n|wom[ae]n|persons?)|Council\s*(?:Members?|m[ae]n|wom[ae]n|persons?)|Councilmembers?|Council(?:l)?ors?|Trustees?|Commissioners?|Supervisors?|Board\s+Members?|Members?)\s+)?(?:Present|Roll\s+Call(?:\s+Attendance)?|In\s+Attendance)\s*:\s*(.*)$/iu;

const INLINE_ROLE_PREFIX_RE =
  /^(Mayor(?:\s+Pro\s*Tem(?:pore)?)?|Vice\s+Mayor|Board\s+President|President|Chair(?:man|woman|person)?|Alder(?:m[ae]n|wom[ae]n|persons?)|Council\s*(?:Members?|m[ae]n|wom[ae]n|persons?)|Councilmembers?|Council(?:l)?ors?|Trustees?|Commissioners?|Supervisors?|Board\s+Members?|Members?)\s+(.+)$/iu;

/**
 * Extracts sitting Mayor and governing-body members from council/board meeting minutes text
 * (`"Mayor <Name> called the meeting to order"`, `"Present: Mayor ..., Aldermen ..."`, roll-call
 * blocks) with strict date freshness, PII scrubbing, staff exclusion, and non-person guards.
 */
export function extractMinutesRollCallOfficials(
  rawText: string,
  options: {
    readonly today: string;
    readonly meetingDate?: string | null;
    readonly monthsBack?: number;
    readonly lastElectionDate?: string | null;
    readonly maxOfficials?: number;
  },
): MinutesRollCallResult {
  const maxOfficials = options.maxOfficials ?? DEFAULT_MAX_OFFICIALS;
  const headerSlice = rawText.slice(0, 1200);
  const meetingDate = options.meetingDate ?? extractMeetingDate(headerSlice);
  const freshness = isDateFresh(meetingDate, options);
  if (freshness !== 'ok') {
    return {
      meetingDate,
      officials: [],
      members: [],
      droppedStaffCount: 0,
      droppedNonPersonCount: 0,
      rejectedReason: freshness,
    };
  }

  // Strip inline PII from every line before parsing.
  const lines = rawText
    .split(/\r?\n/u)
    .map((l) => stripInlinePii(l).cleaned)
    .filter((l) => l !== '');

  const officials: MinutesOfficial[] = [];
  const seenNames = new Set<string>();
  let droppedStaffCount = 0;
  let droppedNonPersonCount = 0;

  const pushOfficial = (rawTitle: string, rawName: string, rawQuote: string) => {
    if (STAFF_TITLE_RE.test(rawTitle) || STAFF_TITLE_RE.test(rawName)) {
      droppedStaffCount += 1;
      return;
    }
    const spec = normalizeMinutesTitle(rawTitle);
    if (spec === null) return;
    const parsed = parseCleanOfficialName(rawName);
    if (parsed === null) {
      droppedNonPersonCount += 1;
      return;
    }
    const key = parsed.full.toLowerCase();
    if (seenNames.has(key)) return;
    const quote = words(rawQuote).slice(0, 220);
    if (quote === '' || containsAnyPii(quote) || looksPersonal(quote)) return;
    seenNames.add(key);
    officials.push({
      name: parsed,
      role: spec.role,
      title: spec.title,
      seat: spec.seat,
      quote,
    });
  };

  // Pass 1: Call-to-order / presiding lines.
  const scrubbedDoc = lines.join('\n');
  for (const pattern of CALL_TO_ORDER_PATTERNS) {
    pattern.lastIndex = 0;
    for (const m of scrubbedDoc.matchAll(pattern)) {
      const rawTitle = m[1];
      const rawName = m[2];
      if (rawTitle !== undefined && rawName !== undefined) {
        pushOfficial(rawTitle, rawName, m[0]);
      }
    }
  }

  // Pass 2: Roll-call / attendance lines and multi-line roll-call blocks.
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (STAFF_OR_GUEST_LINE_RE.test(line)) continue;

    const headerMatch = ROLL_CALL_HEADER_RE.exec(line);
    if (headerMatch === null) continue;

    let carryTitle: string | null = headerMatch[1] ? words(headerMatch[1]) : null;
    const chunks: string[] = [];
    const firstPayload = words(headerMatch[2] ?? '');
    if (firstPayload !== '') chunks.push(firstPayload);

    // Collect continuation lines belonging to the same roll-call block (stopping at staff/absent/next heading).
    let j = i + 1;
    while (j < lines.length && chunks.length < 15) {
      const next = lines[j] ?? '';
      if (
        STAFF_OR_GUEST_LINE_RE.test(next) ||
        /^(?:absent|not\s+present|excused|approval\s+of|minutes|agenda|motion|old\s+business|new\s+business|public\s+comment|pledge|call\s+to\s+order)\b/iu.test(
          next,
        ) ||
        /\b(?:motion\s+to|seconded\s+by|called\s+the\s+meeting|adjourned)\b/iu.test(next)
      ) {
        break;
      }
      // Only continue if the line looks like a roll-call entry (comma-list, titled member, or "- Present").
      if (
        INLINE_ROLE_PREFIX_RE.test(next) ||
        /\b(?:present|here|aye)\b/iu.test(next) ||
        (firstPayload === '' && /^[A-Z][\p{L}'’-]+\s+[A-Z][\p{L}'’-]+/u.test(next))
      ) {
        chunks.push(next);
        j += 1;
      } else {
        break;
      }
    }
    i = j - 1;

    for (const chunk of chunks) {
      // Stop mid-line before "Also Present:" / "Staff:" / "Absent:" / "City Clerk ...".
      const truncated = chunk
        .replace(
          /\b(?:also\s+present|staff\s+present|others?\s+present|guests?\s+present|absent)\s*[:\-–—].*$/iu,
          '',
        )
        .trim();
      if (truncated === '') continue;

      const items = truncated
        .split(/[;,]|\s+and\s+/iu)
        .map((p) => words(p))
        .filter(Boolean);

      for (const item of items) {
        if (STAFF_TITLE_RE.test(item)) {
          droppedStaffCount += 1;
          // Do not carry a staff title onto later items.
          continue;
        }
        const prefixed = INLINE_ROLE_PREFIX_RE.exec(item);
        if (prefixed?.[1] !== undefined && prefixed[2] !== undefined) {
          const roleWord = words(prefixed[1]);
          const namePart = words(prefixed[2]);
          // Update carryTitle when a plural/board role appears ("Aldermen Alice Smith, Bob Jones").
          if (!/^mayor$/iu.test(roleWord)) {
            carryTitle = roleWord;
          }
          pushOfficial(roleWord, namePart, `${roleWord} ${namePart}`);
          continue;
        }
        if (carryTitle !== null) {
          pushOfficial(carryTitle, item, `${carryTitle} ${item}`);
        }
      }
    }
  }

  if (officials.length > maxOfficials) {
    return {
      meetingDate,
      officials: [],
      members: [],
      droppedStaffCount,
      droppedNonPersonCount,
      rejectedReason: 'overflow',
    };
  }

  if (officials.length === 0) {
    return {
      meetingDate,
      officials: [],
      members: [],
      droppedStaffCount,
      droppedNonPersonCount,
      rejectedReason: 'no_officials',
    };
  }

  const members: BodyMember[] = officials.map((o) => ({
    family: 'minutes_rollcall',
    name: o.name,
    role: o.role,
    title: o.title,
    seat: o.seat,
    termStart: null,
    termEnd: null,
    memberPage: null,
    quote: o.quote,
    termQuote: null,
  }));

  return {
    meetingDate,
    officials,
    members,
    droppedStaffCount,
    droppedNonPersonCount,
    rejectedReason: null,
  };
}

/**
 * End-to-end blank-roster minutes fallback: when a municipal/board roster page returns `0` valid
 * person names, probes same-site `/agendas-minutes/`, WordPress past events (`start_date` in the
 * past!), and WordPress PDF media within a tight request budget, stopping on the first fresh
 * meeting document yielding valid sitting officials.
 */
export async function probeBlankRosterMinutesFallback(
  ctx: RunContext,
  state: string,
  input: {
    readonly rosterUrl: string;
    readonly rosterHtml: string;
    readonly homeHtml?: string;
    readonly today: string;
    readonly lastElectionDate?: string | null;
    readonly monthsBack?: number;
    readonly maxRequests?: number;
    readonly extractPdf?: (bytes: Uint8Array, sourceUrl: string) => Promise<string>;
  },
): Promise<BlankRosterMinutesResult> {
  if (!isBlankRosterPage(input.rosterHtml, input.rosterUrl)) {
    return {
      triggered: false,
      probeUrls: [],
      meetingsInspected: 0,
      meetingDate: null,
      meetingSourceUrl: null,
      officials: [],
      members: [],
      droppedStaffCount: 0,
      droppedStaleCount: 0,
    };
  }

  const plan = buildMinutesFallbackProbeUrls(
    input.rosterUrl,
    input.today,
    `${input.homeHtml ?? ''}\n${input.rosterHtml}`,
    { ...(input.monthsBack !== undefined ? { monthsBack: input.monthsBack } : {}) },
  );

  let remaining = input.maxRequests ?? DEFAULT_MAX_REQUESTS;
  const probeUrls: string[] = [];
  const fetched = new Set<string>();
  const candidates: MinutesMeetingCandidate[] = [...plan.directMeetingLinks];
  const seenCandidates = new Set<string>(candidates.map((c) => c.url));
  let meetingsInspected = 0;
  let droppedStaffCount = 0;
  let droppedStaleCount = 0;

  const addCandidates = (list: readonly MinutesMeetingCandidate[]) => {
    for (const c of list) {
      if (seenCandidates.has(c.url)) continue;
      seenCandidates.add(c.url);
      candidates.push(c);
    }
  };

  const fetchSameSite = async (
    url: string,
    expectedKind?: 'pdf',
  ): Promise<{
    readonly finalUrl: string;
    readonly bytes: Uint8Array;
    readonly contentType: string | null;
  } | null> => {
    if (remaining < 1 || fetched.has(url)) return null;
    const safe = sameSiteHttpsUrl(url, input.rosterUrl);
    if (safe === null) return null;
    remaining -= 1;
    fetched.add(safe);
    probeUrls.push(safe);
    const res = await ctx.fetcher.fetch({
      url: safe,
      class: 'crawl',
      state,
      maxBytes: MAX_FALLBACK_BYTES,
      ...(expectedKind !== undefined ? { expectedKind } : {}),
      followRedirect: (next) => sameSiteHttpsUrl(next, input.rosterUrl) !== null,
    });
    if (res.kind !== 'ok') return null;
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) return null;
    return { finalUrl: res.finalUrl, bytes, contentType: res.contentType };
  };

  const dateOpts = {
    today: input.today,
    ...(input.monthsBack !== undefined ? { monthsBack: input.monthsBack } : {}),
    ...(input.lastElectionDate !== undefined ? { lastElectionDate: input.lastElectionDate } : {}),
  };

  // 1. Probe WordPress The Events Calendar past events first (returns structured JSON with past start_date).
  if (plan.tribeEventsUrl !== null && remaining >= 1) {
    const tribe = await fetchSameSite(plan.tribeEventsUrl);
    if (tribe !== null) {
      const jsonText = Buffer.from(tribe.bytes).toString('utf8');
      addCandidates(parseTribeEventsResponse(jsonText, input.rosterUrl, dateOpts));
    }
  }

  // 2. Probe /agendas-minutes/ index page if we still have budget and need meeting links.
  for (const indexUrl of plan.minutesIndexUrls.slice(0, 1)) {
    if (remaining < 1 || candidates.length >= 3) break;
    const idx = await fetchSameSite(indexUrl);
    if (idx !== null) {
      const html = decodeHtml(idx.bytes, idx.contentType);
      addCandidates(extractMeetingLinksFromMinutesIndex(html, idx.finalUrl, dateOpts));
    }
  }

  // 3. Probe WordPress PDF media endpoint if still no candidates.
  if (candidates.length === 0 && plan.wpMediaPdfUrl !== null && remaining >= 1) {
    const media = await fetchSameSite(plan.wpMediaPdfUrl);
    if (media !== null) {
      const jsonText = Buffer.from(media.bytes).toString('utf8');
      addCandidates(parseWpMediaPdfResponse(jsonText, input.rosterUrl, dateOpts));
    }
  }

  // 4. Inspect newest candidates first (preferring inline descriptions, then fetching up to 3 meeting pages/PDFs).
  const sorted = [...candidates].sort((a, b) =>
    (b.meetingDate ?? '').localeCompare(a.meetingDate ?? ''),
  );
  const extractPdf =
    input.extractPdf ??
    (async (bytes: Uint8Array, sourceUrl: string) => (await extractPdfText(bytes, sourceUrl)).text);

  for (const candidate of sorted.slice(0, 3)) {
    if (candidate.inlineText !== undefined && candidate.inlineText !== '') {
      meetingsInspected += 1;
      const parsed = extractMinutesRollCallOfficials(candidate.inlineText, {
        ...dateOpts,
        meetingDate: candidate.meetingDate,
      });
      droppedStaffCount += parsed.droppedStaffCount;
      if (parsed.rejectedReason === 'stale') droppedStaleCount += 1;
      if (parsed.officials.length > 0) {
        return {
          triggered: true,
          probeUrls,
          meetingsInspected,
          meetingDate: parsed.meetingDate,
          meetingSourceUrl: candidate.url,
          officials: parsed.officials,
          members: parsed.members,
          droppedStaffCount,
          droppedStaleCount,
        };
      }
    }

    if (remaining < 1) break;
    const fetchedDoc = await fetchSameSite(candidate.url, candidate.isPdf ? 'pdf' : undefined);
    if (fetchedDoc === null) continue;
    meetingsInspected += 1;

    const isPdfDoc =
      candidate.isPdf ||
      /application\/pdf/iu.test(fetchedDoc.contentType ?? '') ||
      (fetchedDoc.bytes.length >= 4 &&
        fetchedDoc.bytes[0] === 0x25 &&
        fetchedDoc.bytes[1] === 0x50 &&
        fetchedDoc.bytes[2] === 0x44 &&
        fetchedDoc.bytes[3] === 0x46);

    const docText = isPdfDoc
      ? await extractPdf(fetchedDoc.bytes, fetchedDoc.finalUrl)
      : extractHtmlText(decodeHtml(fetchedDoc.bytes, fetchedDoc.contentType));

    const parsed = extractMinutesRollCallOfficials(docText, {
      ...dateOpts,
      meetingDate: candidate.meetingDate,
    });
    droppedStaffCount += parsed.droppedStaffCount;
    if (parsed.rejectedReason === 'stale') droppedStaleCount += 1;
    if (parsed.officials.length > 0) {
      return {
        triggered: true,
        probeUrls,
        meetingsInspected,
        meetingDate: parsed.meetingDate,
        meetingSourceUrl: fetchedDoc.finalUrl,
        officials: parsed.officials,
        members: parsed.members,
        droppedStaffCount,
        droppedStaleCount,
      };
    }
  }

  return {
    triggered: true,
    probeUrls,
    meetingsInspected,
    meetingDate: null,
    meetingSourceUrl: null,
    officials: [],
    members: [],
    droppedStaffCount,
    droppedStaleCount,
  };
}
