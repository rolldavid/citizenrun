// Pennsylvania & New Jersey yearly regular-meetings notice queries and schedule parser
// (`pa-nj-meeting-notices`, DN-86).
//
// Targets December and January statutory public notices announcing the upcoming calendar year's
// regular meeting schedule in Pennsylvania and New Jersey via the Column public-notice feed.
// Explicitly records that Michigan (`MI`) and Indiana (`IN`) have no Column newspaper coverage.
import { looksPersonal } from '@citizenrun/shared';
import { words } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['pa-nj-meeting-notices'] as const;
export const PA_NJ_MEETING_NOTICES_KEY = 'pa-nj-meeting-notices';

/** States noted in DN-86 with no Column newspaper coverage for yearly meeting notices. */
export const COLUMN_UNCOVERED_MEETING_STATES = ['MI', 'IN'] as const;

export type PaNjRegularMeetingsColumnQuery = {
  readonly id: string;
  readonly words: string;
  readonly stateName: string;
  readonly stateCode: 'PA' | 'NJ';
  readonly purpose: string;
  readonly season: string;
  readonly targetYear: number;
  readonly windowMonths: readonly ['12', '01'];
};

/**
 * Builds Column public-notice queries targeting `"regular meetings"` in Pennsylvania and
 * New Jersey during December and January for `year` (default `2027`).
 * Note: Michigan (`MI`) and Indiana (`IN`) have no Column paper coverage and are intentionally
 * omitted.
 */
export function buildPaNjRegularMeetingsColumnQueries(
  year = 2027,
): readonly PaNjRegularMeetingsColumnQuery[] {
  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    throw new Error(`Invalid regular meetings schedule year: ${String(year)}`);
  }
  return [
    {
      id: `pa-regular-meetings-${String(year)}`,
      words: 'regular meetings',
      stateName: 'Pennsylvania',
      stateCode: 'PA',
      purpose: `Pennsylvania yearly public notices announcing ${String(year)} regular meeting schedules (Sunshine Act)`,
      season: '1 Dec to 31 Jan',
      targetYear: year,
      windowMonths: ['12', '01'],
    },
    {
      id: `nj-regular-meetings-${String(year)}`,
      words: 'regular meetings',
      stateName: 'New Jersey',
      stateCode: 'NJ',
      purpose: `New Jersey annual Open Public Meetings Act notices announcing ${String(year)} regular meeting schedules`,
      season: '1 Dec to 31 Jan',
      targetYear: year,
      windowMonths: ['12', '01'],
    },
  ];
}

export type MeetingWeekday =
  'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';

export type RegularMeetingNoticeInput = {
  readonly state: string;
  readonly text: string;
  readonly title?: string;
  readonly publishedDate?: string | null;
  readonly sourceUrl?: string;
};

export type ExtractedRegularMeetingSchedule = {
  readonly kind: 'ok';
  readonly state: string;
  readonly bodyName: string | null;
  readonly year: number | null;
  readonly weekday: MeetingWeekday;
  readonly weeks: string;
  readonly hour: string | null;
  readonly sourceUrl: string | null;
  readonly excerpt: string;
};

export type RejectedRegularMeetingSchedule = {
  readonly kind: 'rejected';
  readonly reason: 'no_fixed_schedule' | 'unparseable_schedule';
  readonly state: string;
  readonly sourceUrl: string | null;
};

export type RegularMeetingScheduleExtraction =
  ExtractedRegularMeetingSchedule | RejectedRegularMeetingSchedule;

const NO_FIXED_SCHEDULE_RE =
  /\b(?:no\s+regular\s+meetings|will\s+not\s+hold\s+regular\s+meetings|to\s+be\s+determined|\bTBD\b|to\s+be\s+announced|\bTBA\b|as\s+needed|on\s+call|at\s+the\s+call\s+of\s+the\s+(?:chair|president|mayor))\b/iu;

const ORDINAL_MAP: Readonly<Record<string, string>> = Object.freeze({
  '1st': '1',
  first: '1',
  '2nd': '2',
  second: '2',
  '3rd': '3',
  third: '3',
  '4th': '4',
  fourth: '4',
  '5th': '5',
  fifth: '5',
  last: 'last',
});

const ORDINAL_TOKEN = '(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last)';
const WEEKDAY_TOKEN = '(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s?';

const MULTI_ORDINAL_DAY_RE = new RegExp(
  `\\b(${ORDINAL_TOKEN})(?:\\s*,\\s*(${ORDINAL_TOKEN}))?(?:\\s*(?:and|&)\\s*(${ORDINAL_TOKEN}))\\s+${WEEKDAY_TOKEN}\\b`,
  'iu',
);

const SINGLE_ORDINAL_DAY_RE = new RegExp(`\\b(${ORDINAL_TOKEN})\\s+${WEEKDAY_TOKEN}\\b`, 'iu');

const EVERY_WEEKDAY_RE = new RegExp(`\\b(?:every|each)\\s+${WEEKDAY_TOKEN}\\b`, 'iu');

const BODY_NAME_RE =
  /\b((?:the\s+)?(?:Board\s+of\s+(?:Supervisors|Commissioners|Education|School\s+Directors|Directors|Trustees)|Township\s+(?:Committee|Council|Board\s+of\s+Supervisors)|Borough\s+Council|City\s+Council|Town\s+Council|Village\s+Council|Common\s+Council|Board\s+of\s+Chosen\s+Commissioners)(?:\s+of\s+(?:the\s+)?[A-Z][A-Za-z.' -]{2,60}?)?)(?=[,.;:\n]|\s+(?:will|shall|has|hereby|meets?|regular|annual))/u;

const ALT_MUNICIPAL_BODY_RE =
  /\b([A-Z][A-Za-z.' -]{2,50}?\s+(?:Township|Borough|City|School\s+District)\s+(?:Board\s+of\s+(?:Supervisors|Commissioners|Education|School\s+Directors)|Council|Committee))\b/u;

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/gu;

function sanitizeText(raw: string): string {
  return words(raw.replace(EMAIL_RE, ' ').replace(PHONE_RE, ' '));
}

function normalizeWeekday(raw: string): MeetingWeekday {
  const lower = raw.toLowerCase().replace(/s$/u, '');
  const titled = lower.charAt(0).toUpperCase() + lower.slice(1);
  return titled as MeetingWeekday;
}

function parseClockHour(text: string): string | null {
  const ampm = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?(?:\s*o'?clock)?\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(
    text,
  );
  if (ampm?.[1] && ampm[3]) {
    let hour = Number(ampm[1]);
    const minute = ampm[2] ?? '00';
    const isPm = ampm[3].toLowerCase().startsWith('p');
    if (isPm && hour < 12) hour += 12;
    if (!isPm && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${minute}`;
  }
  const h24 = /\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\s*(?:hrs?|hours?)?\b/iu.exec(text);
  if (h24?.[1] && h24[2]) {
    return `${h24[1].padStart(2, '0')}:${h24[2]}`;
  }
  return null;
}

function parseScheduleYear(text: string, publishedDate?: string | null): number | null {
  const explicitPatterns: readonly RegExp[] = [
    /\b(?:calendar\s+year|year|during|for)\s+(20\d{2})\b/iu,
    /\b(20\d{2})\s+(?:annual\s+)?regular\s+meeting/iu,
    /\bregular\s+meetings?\s+(?:for|in|of)\s+(20\d{2})\b/iu,
  ];
  for (const re of explicitPatterns) {
    const m = re.exec(text);
    if (m?.[1]) return Number.parseInt(m[1], 10);
  }
  if (publishedDate && /^\d{4}-\d{2}-\d{2}$/u.test(publishedDate)) {
    const y = Number.parseInt(publishedDate.slice(0, 4), 10);
    const month = Number.parseInt(publishedDate.slice(5, 7), 10);
    return month === 12 ? y + 1 : y;
  }
  return null;
}

function parseBodyName(text: string, title?: string): string | null {
  const combined = title ? `${title}. ${text}` : text;
  const alt = ALT_MUNICIPAL_BODY_RE.exec(combined);
  if (alt?.[1]) {
    const candidate = sanitizeText(alt[1]);
    if (candidate !== '' && !looksPersonal(candidate)) return candidate;
  }
  const primary = BODY_NAME_RE.exec(combined);
  if (primary?.[1]) {
    const candidate = sanitizeText(primary[1].replace(/^the\s+/iu, ''));
    if (candidate !== '' && !looksPersonal(candidate)) return candidate;
  }
  return null;
}

/**
 * Extracts a recurring regular meeting schedule (week-of-month, weekday, local hour, body name,
 * and schedule year) from a PA/NJ yearly regular-meetings public notice.
 * Rejects notices stating `TBD`, `as needed`, `on call`, or `no regular meetings`.
 */
export function extractRegularMeetingScheduleNotice(
  notice: RegularMeetingNoticeInput,
): RegularMeetingScheduleExtraction {
  const state = notice.state.trim().toUpperCase();
  const sourceUrl = notice.sourceUrl ?? null;
  const cleanText = sanitizeText(notice.text);
  const cleanTitle = notice.title ? sanitizeText(notice.title) : '';
  const combined = cleanTitle ? `${cleanTitle} ${cleanText}` : cleanText;

  if (NO_FIXED_SCHEDULE_RE.test(combined)) {
    return {
      kind: 'rejected',
      reason: 'no_fixed_schedule',
      state,
      sourceUrl,
    };
  }

  let weekday: MeetingWeekday | null = null;
  let weeks: string | null = null;
  let matchIndex = 0;

  const multi = MULTI_ORDINAL_DAY_RE.exec(cleanText);
  if (multi?.[1] && multi[3] && multi[4]) {
    const parts = [multi[1], multi[2], multi[3]]
      .filter((v): v is string => v !== undefined)
      .map((ord) => ORDINAL_MAP[ord.toLowerCase()] ?? '')
      .filter(Boolean);
    const uniqueSorted = [...new Set(parts)].sort((a, b) => {
      if (a === 'last') return 1;
      if (b === 'last') return -1;
      return Number(a) - Number(b);
    });
    if (uniqueSorted.length > 0) {
      weeks = uniqueSorted.join('+');
      weekday = normalizeWeekday(multi[4]);
      matchIndex = multi.index;
    }
  }

  if (weekday === null) {
    const single = SINGLE_ORDINAL_DAY_RE.exec(cleanText);
    if (single?.[1] && single[2]) {
      const ord = ORDINAL_MAP[single[1].toLowerCase()];
      if (ord) {
        weeks = ord;
        weekday = normalizeWeekday(single[2]);
        matchIndex = single.index;
      }
    }
  }

  if (weekday === null) {
    const every = EVERY_WEEKDAY_RE.exec(cleanText);
    if (every?.[1]) {
      weeks = 'every';
      weekday = normalizeWeekday(every[1]);
      matchIndex = every.index;
    }
  }

  if (weekday === null || weeks === null) {
    return {
      kind: 'rejected',
      reason: 'unparseable_schedule',
      state,
      sourceUrl,
    };
  }

  const localWindow = cleanText.slice(
    Math.max(0, matchIndex - 60),
    Math.min(cleanText.length, matchIndex + 160),
  );
  const hour = parseClockHour(localWindow) ?? parseClockHour(cleanText);
  const year = parseScheduleYear(combined, notice.publishedDate);
  const bodyName = parseBodyName(cleanText, cleanTitle);

  return {
    kind: 'ok',
    state,
    bodyName,
    year,
    weekday,
    weeks,
    hour,
    sourceUrl,
    excerpt: localWindow.slice(0, 220),
  };
}
