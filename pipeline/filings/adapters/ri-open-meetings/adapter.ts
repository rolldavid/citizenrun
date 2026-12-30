// Rhode Island Open Meetings public RSS feed reader and special-election signal detector.
//
// Polls the statewide feedType=1 RSS feed on `opengov.sos.ri.gov` (covering all Rhode Island
// public bodies, boards of canvassers, city/town councils, and fire/water districts without login
// or robot checks). Never uses `feedType=14` keyword search, which only matches full body names.
//
// Tracks incremental MeetingIDs, extracts notice download links (`DownloadMeetingFiles(...)`),
// flags agendas naming special elections, vacancies, declarations of candidacy, or nomination
// papers, raises alarms on low feed volume (< 200 meetings) or stale watermarks (>= 2 working
// days without a new meeting ID), and strips all personal contact fields in memory.
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../../lib/runner.ts';

export const SOURCE_IDS = ['ri-open-meetings'] as const;

export const RI_OPEN_MEETINGS_SOURCE_ID = 'ri-open-meetings';
export const RI_OPEN_MEETINGS_HOST = 'opengov.sos.ri.gov';
export const RI_OPEN_MEETINGS_RSS_URL =
  'https://opengov.sos.ri.gov/RSSFeed/Rss?feedType=1&entityID=0&filter1=&filter2=&Keywords=&FromDate=&ToDate=&RefineSearch=&PublicBodies=';
export const RI_OPEN_MEETINGS_MEETING_BASE_URL =
  'https://opengov.sos.ri.gov/OpenMeetingsPublic/MeetingInformation';
export const RI_OPEN_MEETINGS_MIN_FEED_COUNT = 200;
export const RI_OPEN_MEETINGS_STALE_WORKDAYS = 2;

const MAX_FEED_BYTES = 10_000_000;

const WATCHED_BODY_PATTERNS: readonly RegExp[] = [
  /\bboard\s+of\s+canvassers\b/iu,
  /\bcanvassing\s+authority\b/iu,
  /\b(?:city|town)\s+council\b/iu,
  /\b(?:fire|water|lighting|sewer|utility)\s+district\b/iu,
  /\bschool\s+committee\b/iu,
];

const SPECIAL_VOTE_KEYWORDS: readonly (readonly [string, RegExp])[] = [
  ['special election', /\bspecial\s+election\b/iu],
  ['vacancy', /\bvacanc(?:y|ies)\b/iu],
  ['declaration of candidacy', /\bdeclaration\s+of\s+candidacy\b/iu],
  ['nomination papers', /\bnomination\s+papers?\b/iu],
  ['warden', /\bwarden\b/iu],
  ['annual meeting', /\bannual\s+(?:district\s+)?meeting\b/iu],
  ['moderator', /\bmoderator\b/iu],
];

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/gu;
const STREET_RE =
  /\b\d{1,5}\s+[A-Za-z0-9'.-]+(?:\s+[A-Za-z0-9'.-]+){0,3}\s+(?:St(?:reet)?|Rd|Road|Ave(?:nue)?|Dr(?:ive)?|Ln|Lane|Ct|Court|Way|Blvd|Hwy|Highway|Pl|Place|Cir(?:cle)?)\.?\b/giu;

export type RiOpenMeetingItem = {
  readonly meetingId: number;
  readonly publicBody: string;
  readonly title: string;
  readonly meetingUrl: string;
  readonly meetingDate: string | null;
  readonly meetingTime: string | null;
  readonly filedAt: string | null;
  readonly isNew: boolean;
  readonly isWatchedBody: boolean;
  readonly isBoardOfCanvassers: boolean;
  readonly matchedKeywords: readonly string[];
  readonly isSpecialVoteSignal: boolean;
  readonly summary: string;
};

export type RiOpenMeetingsParseResult = {
  readonly meetings: readonly RiOpenMeetingItem[];
  readonly newMeetings: readonly RiOpenMeetingItem[];
  readonly specialVoteSignals: readonly RiOpenMeetingItem[];
  readonly highestMeetingId: number | null;
  readonly totalMeetings: number;
  readonly distinctBodies: number;
  readonly strippedPiiCount: number;
};

export type RiMeetingNoticeLink = {
  readonly filePath: string;
  readonly url: string;
  readonly likelyScanNeedsOcr: boolean;
};

export type RiOpenMeetingsAlarmKind = 'below_minimum_meetings' | 'no_new_meeting_ids';

export type RiOpenMeetingsAlarm = {
  readonly kind: RiOpenMeetingsAlarmKind;
  readonly message: string;
};

export type RiOpenMeetingsReadResult =
  | {
      readonly kind: 'ok';
      readonly parsed: RiOpenMeetingsParseResult;
      readonly alarms: readonly RiOpenMeetingsAlarm[];
    }
  | {
      readonly kind: 'fetch_error' | 'format_error';
      readonly url: string;
      readonly message: string;
    };

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, '$1')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&apos;|&#39;/giu, "'")
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&');
}

function stripTagsAndNormalize(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/?(?:p|div|li|tr|td|th)[^>]*>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\r\n?/gu, '\n')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\n+/gu, ' ')
    .trim();
}

function sanitizeText(raw: string): { readonly text: string; readonly stripped: boolean } {
  let stripped = false;
  let cleaned = raw;
  for (const pattern of [EMAIL_RE, PHONE_RE, STREET_RE]) {
    pattern.lastIndex = 0;
    if (pattern.test(cleaned)) {
      stripped = true;
      pattern.lastIndex = 0;
      cleaned = cleaned.replace(pattern, '[redacted]');
    }
  }
  cleaned = cleaned.replace(/\s+/gu, ' ').trim();
  if (looksPersonal(cleaned)) {
    return { text: '', stripped: true };
  }
  return { text: cleaned, stripped };
}

function extractTag(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'iu');
  const match = re.exec(block);
  return match?.[1] ?? null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseUsDate(raw: string): string | null {
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(raw);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(raw);
  if (slash?.[1] !== undefined && slash[2] !== undefined && slash[3] !== undefined) {
    const month = Number(slash[1]);
    const day = Number(slash[2]);
    const year = Number(slash[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(year)}-${pad2(month)}-${pad2(day)}`;
    }
  }
  const months: Readonly<Record<string, number>> = {
    january: 1,
    jan: 1,
    february: 2,
    feb: 2,
    march: 3,
    mar: 3,
    april: 4,
    apr: 4,
    may: 5,
    june: 6,
    jun: 6,
    july: 7,
    jul: 7,
    august: 8,
    aug: 8,
    september: 9,
    sep: 9,
    sept: 9,
    october: 10,
    oct: 10,
    november: 11,
    nov: 11,
    december: 12,
    dec: 12,
  };
  const named =
    /\b(Jan(?:uary|\.)?|Feb(?:ruary|\.)?|Mar(?:ch|\.)?|Apr(?:il|\.)?|May|Jun(?:e|\.)?|Jul(?:y|\.)?|Aug(?:ust|\.)?|Sep(?:t(?:ember)?|\.)?|Oct(?:ober|\.)?|Nov(?:ember|\.)?|Dec(?:ember|\.)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      raw,
    );
  if (named?.[1] !== undefined && named[2] !== undefined && named[3] !== undefined) {
    const m = months[named[1].toLowerCase().replace(/\.$/u, '')];
    if (m !== undefined) {
      return `${named[3]}-${pad2(m)}-${pad2(Number(named[2]))}`;
    }
  }
  return null;
}

function parseTime12(raw: string): string | null {
  const m = /\b(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(raw);
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const meridiem = m[3].toLowerCase().replace(/\./gu, '');
  if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
  if (meridiem === 'pm' && hour !== 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return `${pad2(hour)}:${pad2(minute)}`;
}

function parseFiledAt(text: string): string | null {
  const m =
    /\bFiled\s+on[:\s]+(\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2})(?:\s+(?:at\s+)?(\d{1,2}:\d{2}\s*(?:a\.?m\.?|p\.?m\.?)))?/iu.exec(
      text,
    );
  if (m?.[1] === undefined) return null;
  const date = parseUsDate(m[1]);
  if (date === null) return null;
  const time = m[2] !== undefined ? parseTime12(m[2]) : null;
  return time !== null ? `${date} ${time}` : date;
}

function extractMeetingId(link: string, guid: string | null): number | null {
  for (const candidate of [link, guid ?? '']) {
    const m = /[?&]MeetingID=(\d{1,12})\b/iu.exec(candidate);
    if (m?.[1] !== undefined) {
      const id = Number(m[1]);
      if (Number.isSafeInteger(id) && id > 0) return id;
    }
  }
  return null;
}

function canonicalMeetingUrl(rawLink: string, meetingId: number): string {
  try {
    const parsed = new URL(rawLink);
    if (parsed.hostname.toLowerCase() === RI_OPEN_MEETINGS_HOST) {
      return `${RI_OPEN_MEETINGS_MEETING_BASE_URL}?MeetingID=${String(meetingId)}`;
    }
  } catch {
    // Fall back to canonical meeting URL below.
  }
  return `${RI_OPEN_MEETINGS_MEETING_BASE_URL}?MeetingID=${String(meetingId)}`;
}

function splitBodyAndSubject(title: string): {
  readonly publicBody: string;
  readonly subject: string;
} {
  const parts = title.split(/\s+[-–—|:]\s+/u);
  if (parts.length >= 2 && (parts[0] ?? '').trim().length >= 3) {
    return {
      publicBody: (parts[0] ?? '').trim(),
      subject: parts.slice(1).join(' - ').trim(),
    };
  }
  return { publicBody: title.trim(), subject: title.trim() };
}

/**
 * Pure parser for the Rhode Island Secretary of State Open Meetings statewide RSS feed
 * (`feedType=1`). Identifies boards of canvassers, councils, and districts, matches special-vote
 * and candidacy keywords, computes incremental new meetings above `lastSeenMeetingId`, and drops
 * any personal contact fields in memory.
 */
export function parseRiOpenMeetingsRss(
  xml: string,
  opts: { readonly lastSeenMeetingId?: number | null } = {},
): RiOpenMeetingsParseResult {
  const lastSeen = opts.lastSeenMeetingId ?? null;
  const itemMatches = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/giu)];
  const meetings: RiOpenMeetingItem[] = [];
  const seenIds = new Set<number>();
  const bodies = new Set<string>();
  let strippedPiiCount = 0;

  for (const match of itemMatches) {
    const block = match[1] ?? '';
    const rawLink = stripTagsAndNormalize(extractTag(block, 'link') ?? '');
    const rawGuid = extractTag(block, 'guid');
    const guid = rawGuid !== null ? stripTagsAndNormalize(rawGuid) : null;
    const meetingId = extractMeetingId(rawLink, guid);
    if (meetingId === null || seenIds.has(meetingId)) continue;
    seenIds.add(meetingId);

    const rawTitle = stripTagsAndNormalize(extractTag(block, 'title') ?? '');
    const rawDesc = stripTagsAndNormalize(extractTag(block, 'description') ?? '');
    if (rawTitle === '' && rawDesc === '') continue;

    const cleanTitle = sanitizeText(rawTitle);
    const cleanDesc = sanitizeText(rawDesc);
    if (cleanTitle.stripped) strippedPiiCount += 1;
    if (cleanDesc.stripped) strippedPiiCount += 1;

    const { publicBody, subject } = splitBodyAndSubject(cleanTitle.text || cleanDesc.text);
    const bodyForMatch = `${publicBody} ${subject}`;
    const fullText = `${cleanTitle.text} ${cleanDesc.text}`.trim();

    const isBoardOfCanvassers = /\b(?:board\s+of\s+canvassers|canvassing\s+authority)\b/iu.test(
      bodyForMatch,
    );
    const isWatchedBody = WATCHED_BODY_PATTERNS.some((re) => re.test(bodyForMatch));
    const matchedKeywords = SPECIAL_VOTE_KEYWORDS.filter(([, re]) => re.test(fullText)).map(
      ([label]) => label,
    );

    const meetingDate = parseUsDate(fullText);
    const meetingTime = parseTime12(fullText);
    const filedAt = parseFiledAt(fullText);
    const isNew = lastSeen === null || meetingId > lastSeen;
    const isSpecialVoteSignal =
      matchedKeywords.length > 0 &&
      (isWatchedBody ||
        matchedKeywords.includes('special election') ||
        matchedKeywords.includes('declaration of candidacy'));

    if (publicBody !== '') bodies.add(publicBody.toLowerCase());

    meetings.push({
      meetingId,
      publicBody,
      title: cleanTitle.text,
      meetingUrl: canonicalMeetingUrl(rawLink, meetingId),
      meetingDate,
      meetingTime,
      filedAt,
      isNew,
      isWatchedBody,
      isBoardOfCanvassers,
      matchedKeywords,
      isSpecialVoteSignal,
      summary: cleanDesc.text.slice(0, 400),
    });
  }

  meetings.sort((a, b) => a.meetingId - b.meetingId);
  const highestMeetingId =
    meetings.length > 0 ? (meetings[meetings.length - 1]?.meetingId ?? null) : null;

  return {
    meetings,
    newMeetings: meetings.filter((m) => m.isNew),
    specialVoteSignals: meetings.filter((m) => m.isSpecialVoteSignal),
    highestMeetingId,
    totalMeetings: meetings.length,
    distinctBodies: bodies.size,
    strippedPiiCount,
  };
}

/**
 * Extracts official notice file links from an `opengov.sos.ri.gov/OpenMeetingsPublic/MeetingInformation`
 * HTML page, supporting `DownloadMeetingFiles('\Notices\...')` JavaScript links and same-host PDF URLs.
 */
export function extractRiMeetingNoticeLinks(html: string): readonly RiMeetingNoticeLink[] {
  const out: RiMeetingNoticeLink[] = [];
  const seen = new Set<string>();

  const jsRe = /DownloadMeetingFiles\(\s*['"]([^'"]+)['"]\s*\)/giu;
  for (const m of html.matchAll(jsRe)) {
    const rawPath = (m[1] ?? '').trim();
    if (rawPath === '') continue;
    const normalizedPath = rawPath.replace(/\\/gu, '/').replace(/^\/+/u, '');
    const url = `https://${RI_OPEN_MEETINGS_HOST}/OpenMeetingsPublic/DownloadMeetingFiles?filePath=${encodeURIComponent(rawPath)}`;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      filePath: normalizedPath,
      url,
      likelyScanNeedsOcr: /\.pdf$/iu.test(normalizedPath),
    });
  }

  const hrefRe = /href\s*=\s*['"]([^'"]+\.pdf(?:\?[^'"]*)?)['"]/giu;
  for (const m of html.matchAll(hrefRe)) {
    const rawHref = (m[1] ?? '').trim();
    if (rawHref === '') continue;
    try {
      const resolved = new URL(rawHref, `https://${RI_OPEN_MEETINGS_HOST}/OpenMeetingsPublic/`);
      if (resolved.protocol !== 'https:') continue;
      if (resolved.hostname.toLowerCase() !== RI_OPEN_MEETINGS_HOST) continue;
      if (seen.has(resolved.href)) continue;
      seen.add(resolved.href);
      out.push({
        filePath: resolved.pathname.replace(/^\/+/u, ''),
        url: resolved.href,
        likelyScanNeedsOcr: true,
      });
    } catch {
      continue;
    }
  }

  return out;
}

/** Counts weekday working days strictly between `fromDay` and `toDay` (inclusive of `toDay`). */
export function workingDaysBetween(fromDay: string, toDay: string): number {
  if (toDay <= fromDay) return 0;
  const start = new Date(`${fromDay}T00:00:00.000Z`);
  const end = new Date(`${toDay}T00:00:00.000Z`);
  let days = 0;
  const cursor = new Date(start.getTime());
  while (cursor < end) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) days += 1;
  }
  return days;
}

/**
 * Evaluates feed health alarms:
 * - `below_minimum_meetings`: fewer than 200 meetings in the statewide feed.
 * - `no_new_meeting_ids`: no new meeting ID observed for at least 2 working days.
 */
export function evaluateRiOpenMeetingsAlarm(input: {
  readonly totalMeetings: number;
  readonly newMeetingsCount: number;
  readonly lastNewIdObservedOn: string | null;
  readonly today: string;
}): readonly RiOpenMeetingsAlarm[] {
  const alarms: RiOpenMeetingsAlarm[] = [];
  if (input.totalMeetings < RI_OPEN_MEETINGS_MIN_FEED_COUNT) {
    alarms.push({
      kind: 'below_minimum_meetings',
      message: `Rhode Island Open Meetings feed returned ${String(input.totalMeetings)} meetings (minimum expected ${String(RI_OPEN_MEETINGS_MIN_FEED_COUNT)})`,
    });
  }
  if (
    input.newMeetingsCount === 0 &&
    input.lastNewIdObservedOn !== null &&
    workingDaysBetween(input.lastNewIdObservedOn, input.today) >= RI_OPEN_MEETINGS_STALE_WORKDAYS
  ) {
    alarms.push({
      kind: 'no_new_meeting_ids',
      message: `No new Rhode Island Open Meetings ID observed since ${input.lastNewIdObservedOn} (${String(workingDaysBetween(input.lastNewIdObservedOn, input.today))} working days)`,
    });
  }
  return alarms;
}

function isAllowedRiHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === RI_OPEN_MEETINGS_HOST;
  } catch {
    return false;
  }
}

/** Live reader for the Rhode Island Open Meetings statewide RSS feed. */
export async function readRiOpenMeetingsFeed(
  ctx: RunContext,
  opts: {
    readonly feedUrl?: string;
    readonly lastSeenMeetingId?: number | null;
    readonly lastNewIdObservedOn?: string | null;
  } = {},
): Promise<RiOpenMeetingsReadResult> {
  const url = opts.feedUrl ?? RI_OPEN_MEETINGS_RSS_URL;
  const res = await ctx.fetcher.fetch({
    url,
    class: 'adapter',
    state: 'RI',
    maxBytes: MAX_FEED_BYTES,
    followRedirect: isAllowedRiHost,
  });
  if (res.kind !== 'ok') {
    return {
      kind: 'fetch_error',
      url,
      message: `Rhode Island Open Meetings feed fetch returned ${res.kind}`,
    };
  }
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) {
    return {
      kind: 'fetch_error',
      url,
      message: 'Rhode Island Open Meetings feed bytes missing from cache',
    };
  }
  const xml = Buffer.from(bytes).toString('utf8');
  if (!/<rss\b|<channel\b|<item\b/iu.test(xml)) {
    return {
      kind: 'format_error',
      url,
      message: 'Rhode Island Open Meetings response is not an RSS feed',
    };
  }
  const parsed = parseRiOpenMeetingsRss(xml, {
    lastSeenMeetingId: opts.lastSeenMeetingId ?? null,
  });
  const alarms = evaluateRiOpenMeetingsAlarm({
    totalMeetings: parsed.totalMeetings,
    newMeetingsCount: parsed.newMeetings.length,
    lastNewIdObservedOn: opts.lastNewIdObservedOn ?? null,
    today: ctx.today,
  });
  return { kind: 'ok', parsed, alarms };
}
