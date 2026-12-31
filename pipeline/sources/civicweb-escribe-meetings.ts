// CivicWeb, Diligent Community, and eScribe public meetings/minutes & 2027 calendar reader
// (`civicweb-escribe-meetings`, DN-151).
//
// Reads:
// 1. CivicWeb & Diligent Community JSON service endpoints:
//    - `<origin>/Services/MeetingsService.svc/meetings`
//    - `<origin>/Services/MeetingsService.svc/meetingDocuments?meetingId=<id>`
//    - Follows links whose text says `Minutes` (often attached to the next meeting's agenda)
//      to `/document/<id>/` (HTML or PDF, streamed transiently in memory).
//    - Marks `Published: false` meetings strictly as `status: 'planned'` (never final).
// 2. eScribe HTML public meetings calendar and HTML minutes (`Meeting.aspx?Id=<guid>&Agenda=PostMinutes`).
//
// Safety & accuracy gates:
// - Filters out Canadian tenants (explicitly guarding Warwick ON, Cornwall ON, Chester NS,
//   Canadian provinces, `.ca` hosts, and Canadian postal codes) and keeps a client ONLY when
//   room/location/hour/state text confirms a U.S. state.
// - Derives recurring 2027 regular meeting schedules (weekday, week-of-month, local hour).
// - Extracts named roll-call votes via `pipeline/records/roll-call-text.ts` with tally
//   reconciliation, known board-size/roster gate, blank underscore-form guard, and scanned-text check.
// - Strips all personal contact data immediately in memory.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { extractPdfLines, PdfUnreadable } from '../crawlers/text-pdf.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  ROLL_CALL_BUCKETS,
  closeRollCalls,
  parseRollCallsFromText,
  surnameKey,
  tallyCountAgrees,
} from '../records/roll-call-text.ts';
import { failureOf, words } from './state-local-rosters/types.ts';
import type { DirectorySource } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['civicweb-escribe-meetings'] as const;
export const CIVICWEB_ESCRIBE_MEETINGS_KEY = 'civicweb-escribe-meetings';

export const CIVICWEB_ESCRIBE_MEETINGS_SOURCE: DirectorySource = {
  key: CIVICWEB_ESCRIBE_MEETINGS_KEY,
  state: 'US',
  name: 'CivicWeb, Diligent Community, and eScribe Meetings & Minutes',
  publisher:
    'U.S. local governments and school districts publishing on CivicWeb, Diligent Community, and eScribe',
  url: 'https://www.civicweb.net/',
  hosts: ['civicweb.net', 'diligentoneplatform.com', 'escribemeetings.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.civicweb.net/',
    sentence:
      'Public U.S. local government and school district meeting calendars and approved minutes published on CivicWeb, Diligent Community, and eScribe; streamed transiently in memory with Canadian clients excluded and personal contact data stripped.',
    readOn: '2026-12-30',
  },
  fields: ['bodyName', 'asOf'],
  notes:
    'Reads CivicWeb/Diligent Community JSON MeetingsService endpoints (following Minutes links attached to subsequent meeting agendas to /document/<id>/) and eScribe HTML calendars/minutes, keeps only U.S.-confirmed clients, treats Published: false strictly as planned, derives 2027 recurring regular meeting schedules, and gates named roll-call votes by tally and board roster.',
};

const MAX_JSON_BYTES = 10_000_000;
const MAX_DOC_BYTES = 20_000_000;
const MIN_TEXT_LETTERS = 200;

export type MeetingPortalPlatform = 'civicweb' | 'diligent_community' | 'escribe';

const ALLOWED_HOST_SUFFIXES: Readonly<Record<MeetingPortalPlatform, readonly string[]>> =
  Object.freeze({
    civicweb: ['.civicweb.net'],
    diligent_community: [
      '.community.diligentoneplatform.com',
      '.diligent.community',
      '.civicweb.net',
    ],
    escribe: ['.escribemeetings.com'],
  });

/** Returns true when `rawUrl` is HTTPS on an allowed host for `platform`. */
export function isAllowedMeetingPortalUrl(
  rawUrl: string,
  platform: MeetingPortalPlatform,
): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES[platform].some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

/** Builds `<origin>/Services/MeetingsService.svc/meetings`. */
export function civicWebMeetingsUrl(
  origin: string,
  opts: { readonly from?: string; readonly to?: string } = {},
): string {
  const url = new URL('/Services/MeetingsService.svc/meetings', origin);
  if (opts.from) url.searchParams.set('from', opts.from);
  if (opts.to) url.searchParams.set('to', opts.to);
  return url.href;
}

/** Builds `<origin>/Services/MeetingsService.svc/meetingDocuments?meetingId=<id>`. */
export function civicWebMeetingDocumentsUrl(origin: string, meetingId: string | number): string {
  const id = String(meetingId).trim();
  if (!/^\d{1,12}$/u.test(id)) {
    throw new Error(`Invalid CivicWeb meetingId: ${String(meetingId)}`);
  }
  const url = new URL('/Services/MeetingsService.svc/meetingDocuments', origin);
  url.searchParams.set('meetingId', id);
  return url.href;
}

/** Builds `<origin>/document/<id>/`. */
export function civicWebDocumentUrl(origin: string, documentId: string | number): string {
  const id = String(documentId).trim();
  if (!/^\d{1,12}$/u.test(id)) {
    throw new Error(`Invalid CivicWeb document id: ${String(documentId)}`);
  }
  return new URL(`/document/${id}/`, origin).href;
}

// --- U.S. vs Canadian client confirmation ---

const CANADIAN_POSTAL_RE =
  /\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][\s-]?\d[ABCEGHJ-NPRSTV-Z]\d\b/u;

const CANADIAN_PROVINCE_NAMES_RE =
  /\b(?:Ontario|British\s+Columbia|Alberta|Qu[eé]bec|Nova\s+Scotia|New\s+Brunswick|Manitoba|Saskatchewan|Newfoundland(?:\s+and\s+Labrador)?|Prince\s+Edward\s+Island|Yukon|Nunavut|Northwest\s+Territories|Canada)\b/iu;

const CANADIAN_PROVINCE_ABBR_RE =
  /(?:,\s*|\b(?:City|Town|Township|Municipality|District|Village|County)\s+of\s+[A-Za-z .-]+,\s*)(?:ON|BC|AB|QC|NS|NB|MB|SK|NL|PE|YT|NU|NT)\b/u;

const KNOWN_CANADIAN_COLLISION_RE =
  /\b(?:(?:Township\s+of\s+)?Warwick\s*,?\s*(?:ON|Ontario)|(?:City\s+of\s+)?Cornwall\s*,?\s*(?:ON|Ontario)|(?:Municipality\s+of\s+(?:the\s+District\s+of\s+)?)?Chester\s*,?\s*(?:NS|Nova\s+Scotia))\b/iu;

const KNOWN_CANADIAN_COLLISION_SLUGS: ReadonlySet<string> = new Set([
  'warwicktownship',
  'warwick-on',
  'cornwall-on',
  'cityofcornwall',
  'chester-ns',
  'municipalityofchester',
]);

const US_STATE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  'district of columbia': 'DC',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
});

const US_STATE_CODES: ReadonlySet<string> = new Set(Object.values(US_STATE_NAMES));

const US_STATE_NAME_RE = new RegExp(
  `\\b(${Object.keys(US_STATE_NAMES)
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/\s+/gu, '\\s+'))
    .join('|')})\\b`,
  'iu',
);

const US_STATE_ZIP_RE = /,\s*([A-Z]{2})\s+(\d{5})(?:-\d{4})?\b/u;
const US_STATE_COMMA_RE = /,\s*([A-Z]{2})\b(?:\s*$|\s*[.,;|\-)])/u;
const US_TIMEZONE_RE = /\b(?:EST|EDT|CST|CDT|MST|MDT|PST|PDT|AKST|AKDT|HST)\b/u;

export type ClientCountryDecision =
  | { readonly country: 'US'; readonly state: string; readonly reason: string }
  | { readonly country: 'CA'; readonly reason: string }
  | { readonly country: 'unknown'; readonly reason: string };

/**
 * Classifies a CivicWeb, Diligent Community, or eScribe tenant as U.S., Canadian, or unknown.
 * Explicitly rejects Canadian clients (including U.S.-name collisions Warwick ON, Cornwall ON,
 * and Chester NS) and keeps a client ONLY when room/location/hour/state text confirms a U.S. state.
 */
export function confirmUsPortalClient(input: {
  readonly hostOrOrigin: string;
  readonly clientSlug?: string;
  readonly expectedState?: string | null;
  readonly locationTexts: readonly string[];
}): ClientCountryDecision {
  const hostLower = input.hostOrOrigin.toLowerCase();
  const slugLower = (input.clientSlug ?? '').trim().toLowerCase();
  const combined = input.locationTexts
    .map((t) => words(t))
    .filter(Boolean)
    .join(' | ');

  if (/\.ca(?:\/|$|:)/u.test(hostLower) || KNOWN_CANADIAN_COLLISION_SLUGS.has(slugLower)) {
    return { country: 'CA', reason: 'Canadian host or known Canadian tenant collision slug' };
  }
  if (KNOWN_CANADIAN_COLLISION_RE.test(combined)) {
    return {
      country: 'CA',
      reason: 'Matched known Canadian collision (Warwick ON / Cornwall ON / Chester NS)',
    };
  }
  if (CANADIAN_POSTAL_RE.test(combined)) {
    return { country: 'CA', reason: 'Detected Canadian postal code in location text' };
  }
  if (CANADIAN_PROVINCE_NAMES_RE.test(combined)) {
    return { country: 'CA', reason: 'Detected Canadian province or Canada in location text' };
  }
  if (CANADIAN_PROVINCE_ABBR_RE.test(combined)) {
    return { country: 'CA', reason: 'Detected Canadian province abbreviation in location text' };
  }
  // Guard bare collision city names ("Warwick", "Cornwall", "Chester") when no U.S. state text confirms them.
  const stateFromZip = US_STATE_ZIP_RE.exec(combined);
  if (stateFromZip?.[1] && stateFromZip[2] && US_STATE_CODES.has(stateFromZip[1])) {
    return {
      country: 'US',
      state: stateFromZip[1],
      reason: `Confirmed U.S. state and ZIP (${stateFromZip[1]} ${stateFromZip[2]})`,
    };
  }

  const stateNameMatch = US_STATE_NAME_RE.exec(combined);
  if (stateNameMatch?.[1]) {
    const code = US_STATE_NAMES[stateNameMatch[1].toLowerCase().replace(/\s+/gu, ' ')];
    if (code) {
      return { country: 'US', state: code, reason: `Confirmed U.S. state name (${code})` };
    }
  }

  const stateCommaMatch = US_STATE_COMMA_RE.exec(combined);
  if (stateCommaMatch?.[1] && US_STATE_CODES.has(stateCommaMatch[1])) {
    return {
      country: 'US',
      state: stateCommaMatch[1],
      reason: `Confirmed U.S. state abbreviation (${stateCommaMatch[1]})`,
    };
  }

  const expected = input.expectedState?.trim().toUpperCase() ?? null;
  if (expected !== null && US_STATE_CODES.has(expected)) {
    const explicitExpectedRe = new RegExp(`\\b${expected}\\b`, 'u');
    if (
      explicitExpectedRe.test(combined) ||
      (US_TIMEZONE_RE.test(combined) &&
        /\b(?:Council|Board|Hall|Room|Chambers|District)\b/iu.test(combined))
    ) {
      return {
        country: 'US',
        state: expected,
        reason: `Confirmed expected U.S. state (${expected}) from room/hour/state text`,
      };
    }
  }

  return {
    country: 'unknown',
    reason: 'No room, location, or state text confirmed a U.S. state',
  };
}

// --- CivicWeb / Diligent Community JSON parser ---

export type CivicWebRawMeeting = {
  readonly Id?: number | string;
  readonly id?: number | string;
  readonly MeetingId?: number | string;
  readonly Name?: string;
  readonly Title?: string;
  readonly MeetingTypeName?: string;
  readonly Date?: string;
  readonly StartDate?: string;
  readonly MeetingDate?: string;
  readonly Time?: string;
  readonly StartTime?: string;
  readonly Location?: string;
  readonly Room?: string;
  readonly Address?: string;
  readonly Published?: boolean;
  readonly published?: boolean;
  readonly IsPublished?: boolean;
};

export type CivicWebMeetingStatus = 'published' | 'planned';

export type ParsedPortalMeeting = {
  readonly platform: MeetingPortalPlatform;
  readonly meetingId: string;
  readonly title: string;
  readonly date: string | null;
  readonly hour: string | null;
  readonly location: string | null;
  readonly status: CivicWebMeetingStatus;
  readonly isRegular: boolean;
  readonly minutesDocumentUrl: string | null;
};

const IRREGULAR_TITLE_RE =
  /\b(?:special|emergency|workshop|work\s+session|study\s+session|retreat|committee|subcommittee|hearing|executive\s+session|closed\s+session|cancell?ed|planning\s+commission|zoning|appeals)\b/iu;

const MONTHS_MAP: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
});

function parseIsoDate(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const s = words(raw);
  // .NET WCF JSON date format: `/Date(1799280000000)/` or `/Date(1799280000000-0500)/`
  const wcf = /\/Date\((\d{10,13})(?:[+-]\d{4})?\)\//u.exec(s);
  if (wcf?.[1]) {
    const dt = new Date(Number(wcf[1]));
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
  }
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})(?=\D|$)/u.exec(s);
  if (iso?.[1] && iso[2] && iso[3]) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const named =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      s,
    );
  if (named?.[1] && named[2] && named[3]) {
    const m = MONTHS_MAP[named[1].slice(0, 3).toLowerCase()];
    if (m) return `${named[3]}-${m}-${named[2].padStart(2, '0')}`;
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(s);
  if (slash?.[1] && slash[2] && slash[3]) {
    return `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  }
  return null;
}

function parseClockHour(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const s = words(raw);
  const ampm = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(s);
  if (ampm?.[1] && ampm[3]) {
    let hour = Number(ampm[1]);
    const minute = ampm[2] ?? '00';
    const isPm = ampm[3].toLowerCase().startsWith('p');
    if (isPm && hour < 12) hour += 12;
    if (!isPm && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${minute}`;
  }
  const isoTime = /T([01]\d|2[0-3]):([0-5]\d)/u.exec(s);
  if (isoTime?.[1] && isoTime[2]) {
    return `${isoTime[1]}:${isoTime[2]}`;
  }
  const h24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/u.exec(s);
  if (h24?.[1] && h24[2]) {
    return `${h24[1].padStart(2, '0')}:${h24[2]}`;
  }
  return null;
}

/**
 * Parses JSON returned by `<origin>/Services/MeetingsService.svc/meetings` (CivicWeb & Diligent
 * Community). Meetings with `Published: false` are strictly tagged `status: 'planned'` and never
 * treated as final published meetings.
 */
export function parseCivicWebMeetingsJson(
  payload: unknown,
  platform: 'civicweb' | 'diligent_community' = 'civicweb',
): readonly ParsedPortalMeeting[] {
  const list: unknown[] = Array.isArray(payload)
    ? payload
    : typeof payload === 'object' &&
        payload !== null &&
        Array.isArray((payload as { d?: unknown }).d)
      ? (payload as { d: unknown[] }).d
      : typeof payload === 'object' &&
          payload !== null &&
          Array.isArray((payload as { meetings?: unknown }).meetings)
        ? (payload as { meetings: unknown[] }).meetings
        : [];

  const out: ParsedPortalMeeting[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const raw = item as CivicWebRawMeeting;
    const rawId = raw.Id ?? raw.id ?? raw.MeetingId;
    if (rawId === undefined) continue;
    const meetingId = String(rawId).trim();
    if (meetingId === '' || seen.has(meetingId)) continue;

    const title = words(raw.Name ?? raw.Title ?? raw.MeetingTypeName ?? '');
    if (title === '' || looksPersonal(title)) continue;

    const rawDateStr = raw.StartDate ?? raw.Date ?? raw.MeetingDate ?? '';
    const date = parseIsoDate(rawDateStr);
    const hour = parseClockHour(raw.StartTime ?? raw.Time ?? rawDateStr);
    const locParts = [raw.Location, raw.Room, raw.Address]
      .map((v) => words(v ?? ''))
      .filter(Boolean);
    const locationRaw = locParts.join(', ');
    const location = locationRaw !== '' && !looksPersonal(locationRaw) ? locationRaw : null;

    const publishedFlag =
      raw.Published !== undefined
        ? raw.Published
        : raw.published !== undefined
          ? raw.published
          : raw.IsPublished !== undefined
            ? raw.IsPublished
            : true;
    const status: CivicWebMeetingStatus = !publishedFlag ? 'planned' : 'published';

    seen.add(meetingId);
    out.push({
      platform,
      meetingId,
      title,
      date,
      hour,
      location,
      status,
      isRegular: !IRREGULAR_TITLE_RE.test(title),
      minutesDocumentUrl: null,
    });
  }

  return out.sort((a, b) => {
    const da = a.date ?? '0000-00-00';
    const db = b.date ?? '0000-00-00';
    if (da !== db) return db < da ? -1 : 1;
    return b.meetingId.localeCompare(a.meetingId);
  });
}

export type CivicWebMinutesLink = {
  readonly documentId: string;
  readonly label: string;
  readonly documentUrl: string;
  readonly attachedToMeetingId: string;
  readonly isAttachedToNextAgenda: boolean;
};

type CivicWebRawDocument = {
  readonly Id?: number | string;
  readonly id?: number | string;
  readonly DocumentId?: number | string;
  readonly Name?: string;
  readonly Title?: string;
  readonly Text?: string;
  readonly Url?: string;
  readonly Href?: string;
  readonly Children?: readonly CivicWebRawDocument[];
  readonly Items?: readonly CivicWebRawDocument[];
};

const MINUTES_LABEL_RE = /\bminutes\b/iu;
const EXCLUDE_MINUTES_LABEL_RE = /\b(?:video|audio|recording|rules|template|blank)\b/iu;

function extractDocIdFromUrl(urlOrPath: string): string | null {
  const m = /\/document\/(\d{1,12})(?:\/|\?|$)/iu.exec(urlOrPath);
  return m?.[1] ?? null;
}

/**
 * Extracts `Minutes` links pointing to `/document/<id>/` from either:
 * - JSON returned by `/Services/MeetingsService.svc/meetingDocuments?meetingId=<id>`, OR
 * - HTML agenda pages where the prior meeting's minutes are attached as a `Minutes` link
 *   (e.g. "Approval of Minutes of October 14, 2026" inside the next meeting's agenda).
 */
export function extractCivicWebMinutesLinks(
  payload: unknown,
  origin: string,
  attachedToMeetingId: string,
): readonly CivicWebMinutesLink[] {
  const out: CivicWebMinutesLink[] = [];
  const seen = new Set<string>();

  const pushLink = (labelRaw: string, rawHrefOrId: string, fromAgenda: boolean): void => {
    const label = words(labelRaw);
    if (
      !MINUTES_LABEL_RE.test(label) ||
      EXCLUDE_MINUTES_LABEL_RE.test(label) ||
      looksPersonal(label)
    ) {
      return;
    }
    const docId = /^\d{1,12}$/u.test(rawHrefOrId.trim())
      ? rawHrefOrId.trim()
      : extractDocIdFromUrl(rawHrefOrId);
    if (docId === null || seen.has(docId)) return;
    const documentUrl = civicWebDocumentUrl(origin, docId);
    seen.add(docId);
    out.push({
      documentId: docId,
      label,
      documentUrl,
      attachedToMeetingId,
      isAttachedToNextAgenda: fromAgenda,
    });
  };

  if (typeof payload === 'string') {
    const $ = load(payload);
    $('a[href]').each((_idx, el) => {
      const href = $(el).attr('href')?.trim() ?? '';
      const text = words($(el).text() || $(el).attr('title') || '');
      if (href !== '' && text !== '') {
        pushLink(text, href, true);
      }
    });
    return out;
  }

  const walk = (node: unknown, insideAgenda: boolean): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child, insideAgenda);
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    const doc = node as CivicWebRawDocument;
    const label = words(doc.Name ?? doc.Title ?? doc.Text ?? '');
    const isAgendaNode = insideAgenda || /\bagenda\b/iu.test(label);
    const hrefOrId = doc.Url ?? doc.Href ?? doc.DocumentId ?? doc.Id ?? doc.id;
    if (label !== '' && hrefOrId !== undefined) {
      pushLink(label, String(hrefOrId), isAgendaNode && !/^minutes$/iu.test(label));
    }
    if (Array.isArray(doc.Children)) walk(doc.Children, isAgendaNode);
    if (Array.isArray(doc.Items)) walk(doc.Items, isAgendaNode);
  };

  if (typeof payload === 'object' && payload !== null && 'd' in payload) {
    walk(payload.d, false);
  } else {
    walk(payload, false);
  }

  return out;
}

// --- eScribe HTML calendar & HTML minutes parser ---

/**
 * Parses an eScribe public calendar HTML page (`https://pub-<client>.escribemeetings.com/`) into
 * structured meetings with date, local hour, location/room, and HTML minutes links.
 */
export function parseEscribeCalendarHtml(
  html: string,
  origin: string,
): {
  readonly meetings: readonly ParsedPortalMeeting[];
  readonly locationTexts: readonly string[];
} {
  const $ = load(html);
  const meetings: ParsedPortalMeeting[] = [];
  const locationTexts: string[] = [];
  const seen = new Set<string>();

  const headerText = words($('title, header, .site-header, .footer, footer, .location').text());
  if (headerText !== '') locationTexts.push(headerText.slice(0, 500));

  const containers = $(
    '.MeetingRow, .calendar-item, tr, .meeting-item, li.meeting, [data-meeting-id]',
  ).toArray();

  for (const node of containers) {
    const $node = $(node);
    const rowText = words($node.text());
    if (rowText.length < 10) continue;

    const date = parseIsoDate(rowText);
    if (date === null) continue;

    const hour = parseClockHour(rowText);
    const title = words(
      $node.find('.MeetingTitle, .meeting-title, .title, h3, h4, a').first().text() ||
        rowText.slice(0, 100),
    );
    if (title === '' || looksPersonal(title)) continue;

    const locNodeText = words($node.find('.MeetingLocation, .location, .room, .address').text());
    const location = locNodeText !== '' && !looksPersonal(locNodeText) ? locNodeText : null;
    if (location !== null) locationTexts.push(location);

    let minutesDocumentUrl: string | null = null;
    let meetingGuid: string | null = null;

    for (const el of $node.find('a[href]').toArray()) {
      const href = $(el).attr('href')?.trim() ?? '';
      const linkText = words($(el).text() || $(el).attr('title') || '');
      if (href === '') continue;
      let resolved: URL;
      try {
        resolved = new URL(href, origin);
      } catch {
        continue;
      }
      if (!isAllowedMeetingPortalUrl(resolved.href, 'escribe')) continue;
      const idParam = resolved.searchParams.get('Id') ?? resolved.searchParams.get('id');
      if (idParam && meetingGuid === null) meetingGuid = idParam;

      const agendaParam = (resolved.searchParams.get('Agenda') ?? '').toLowerCase();
      if (
        agendaParam === 'postminutes' ||
        agendaParam === 'minutes' ||
        (MINUTES_LABEL_RE.test(linkText) && !EXCLUDE_MINUTES_LABEL_RE.test(linkText))
      ) {
        minutesDocumentUrl = resolved.href;
      }
    }

    const meetingId = meetingGuid ?? `${date}|${title.toLowerCase().slice(0, 48)}`;
    if (seen.has(meetingId)) continue;
    seen.add(meetingId);

    meetings.push({
      platform: 'escribe',
      meetingId,
      title,
      date,
      hour,
      location,
      status: /\b(?:tentative|draft|planned|unconfirmed)\b/iu.test(rowText)
        ? 'planned'
        : 'published',
      isRegular: !IRREGULAR_TITLE_RE.test(title),
      minutesDocumentUrl,
    });
  }

  meetings.sort((a, b) => {
    const da = a.date ?? '0000-00-00';
    const db = b.date ?? '0000-00-00';
    return db < da ? -1 : db > da ? 1 : a.meetingId.localeCompare(b.meetingId);
  });

  return { meetings, locationTexts };
}

/** Converts an HTML minutes document (CivicWeb `/document/<id>/` or eScribe `PostMinutes`) to PII-stripped plain text. */
export function extractMinutesHtmlText(html: string): string {
  const $ = load(html);
  $(
    'script, style, noscript, iframe, nav, a[href^="mailto:"], a[href^="tel:"], .email, .phone, .address',
  ).remove();
  $('br').replaceWith('\n');
  $('p, div, tr, li, h1, h2, h3, h4, h5, h6').each((_idx, el) => {
    $(el).append('\n');
  });
  $('td, th').each((_idx, el) => {
    $(el).append(' ');
  });
  return $('body')
    .text()
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/gu, ' ').trim())
    .filter((line) => line !== '' && !looksPersonal(line))
    .join('\n');
}

// --- 2027 recurring regular meeting schedule derivation ---

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export type RecurringMeetingSchedule = {
  readonly year: number;
  readonly weekday: (typeof WEEKDAY_NAMES)[number];
  readonly weeks: string;
  readonly hour: string | null;
  readonly datesUsed: number;
  readonly shareThatFits: number;
  readonly includesPlannedDates: boolean;
};

/**
 * Derives a recurring regular meeting schedule (weekday, week-of-month pattern, local hour) from
 * calendar dates for a target year (default `2027`). Planned 2027 dates (`status: 'planned'`) are
 * allowed for calendar schedule derivation while never being treated as final minutes.
 */
export function deriveRecurringMeetingSchedule(
  meetings: readonly ParsedPortalMeeting[],
  opts: { readonly targetYear?: number; readonly minDates?: number } = {},
): RecurringMeetingSchedule | null {
  const targetYear = opts.targetYear ?? 2027;
  const minDates = opts.minDates ?? 4;
  const yearPrefix = `${String(targetYear)}-`;

  const regular = meetings.filter(
    (m): m is ParsedPortalMeeting & { readonly date: string } =>
      m.isRegular && m.date !== null && m.date.startsWith(yearPrefix),
  );
  if (regular.length < minDates) return null;

  const uniqueByDate = new Map<
    string,
    { readonly hour: string | null; readonly planned: boolean }
  >();
  for (const m of regular) {
    const prev = uniqueByDate.get(m.date);
    if (prev === undefined) {
      uniqueByDate.set(m.date, { hour: m.hour, planned: m.status === 'planned' });
    } else if (prev.hour === null && m.hour !== null) {
      uniqueByDate.set(m.date, { hour: m.hour, planned: prev.planned || m.status === 'planned' });
    }
  }

  const entries = [...uniqueByDate.entries()];
  if (entries.length < minDates) return null;

  const weekdayCounts = new Map<number, number>();
  const womByDay = new Map<number, Map<number, number>>();
  const hourCounts = new Map<string, number>();
  let includesPlannedDates = false;

  for (const [iso, info] of entries) {
    if (info.planned) includesPlannedDates = true;
    const dt = new Date(`${iso}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) continue;
    const dow = dt.getUTCDay();
    const wom = Math.floor((dt.getUTCDate() - 1) / 7) + 1;
    weekdayCounts.set(dow, (weekdayCounts.get(dow) ?? 0) + 1);
    const byWom = womByDay.get(dow) ?? new Map<number, number>();
    byWom.set(wom, (byWom.get(wom) ?? 0) + 1);
    womByDay.set(dow, byWom);
    if (info.hour !== null) {
      hourCounts.set(info.hour, (hourCounts.get(info.hour) ?? 0) + 1);
    }
  }

  let bestDow = -1;
  let bestDowCount = 0;
  for (const [dow, count] of weekdayCounts.entries()) {
    if (count > bestDowCount) {
      bestDow = dow;
      bestDowCount = count;
    }
  }
  if (bestDow < 0) return null;

  const womMap = womByDay.get(bestDow) ?? new Map<number, number>();
  const activeWeeks = [...womMap.entries()]
    .filter(([, count]) => count >= Math.max(2, Math.floor(entries.length * 0.2)))
    .map(([wom]) => wom)
    .sort((a, b) => a - b);

  const selectedWeeks =
    activeWeeks.length > 0
      ? activeWeeks
      : [[...womMap.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1];

  let matching = 0;
  for (const wom of selectedWeeks) matching += womMap.get(wom) ?? 0;
  const shareThatFits = Number((matching / entries.length).toFixed(2));
  if (shareThatFits < 0.7) return null;

  const weeks =
    selectedWeeks.length >= 4 &&
    selectedWeeks.includes(1) &&
    selectedWeeks.includes(2) &&
    selectedWeeks.includes(3) &&
    selectedWeeks.includes(4)
      ? 'every'
      : selectedWeeks.join('+');

  let bestHour: string | null = null;
  let bestHourCount = 0;
  for (const [hour, count] of hourCounts.entries()) {
    if (count > bestHourCount) {
      bestHour = hour;
      bestHourCount = count;
    }
  }

  return {
    year: targetYear,
    weekday: WEEKDAY_NAMES[bestDow] ?? 'Monday',
    weeks,
    hour: bestHour,
    datesUsed: entries.length,
    shareThatFits,
    includesPlannedDates,
  };
}

// --- Named roll-call vote extraction & tally/board-size gate ---

const BLANK_UNDERSCORE_FORM_RE =
  /(?:_{3,}|(?:seconded|moved)\s+by\s+[A-Za-z ]{0,24}_{2,}|(?:yes|ayes?|yeas?|no|nays?|noes?|abstain)\s*[:\-–]\s*_{2,})/iu;

export type GatedRollCallVote = {
  readonly pos: number;
  readonly yes: readonly string[];
  readonly no: readonly string[];
  readonly abstain: readonly string[];
  readonly absent: readonly string[];
  readonly recused: readonly string[];
  readonly totalVoters: number;
  readonly tallyVerified: boolean | null;
  readonly boardSizeMatched: boolean | null;
};

export type RollCallGateResult = {
  readonly status: 'ok' | 'scanned_or_empty' | 'blank_form_dropped';
  readonly votes: readonly GatedRollCallVote[];
  readonly droppedBlankForms: number;
  readonly droppedTallyMismatch: number;
  readonly droppedBoardSizeMismatch: number;
  readonly droppedUnmatchedRoster: number;
};

function letterCount(text: string): number {
  return (text.match(/[A-Za-z]/gu) ?? []).length;
}

function resolveNameToRoster(name: string, roster: readonly string[]): string | null {
  const lower = name.trim().toLowerCase();
  const exact = roster.find((r) => r.trim().toLowerCase() === lower);
  if (exact !== undefined) return exact;
  const sur = surnameKey(name);
  if (sur === '') return null;
  const surnameMatches = roster.filter((r) => surnameKey(r) === sur);
  return surnameMatches.length === 1 ? (surnameMatches[0] ?? null) : null;
}

/**
 * Extracts named roll-call votes from CivicWeb, Diligent Community, or eScribe minutes text
 * through `pipeline/records/roll-call-text.ts` and enforces:
 * - Low-letter scanned-document rejection (`< 200` letters).
 * - Blank underscore form dropping (`Commissioner ____`, `Name ____`).
 * - Printed tally reconciliation (`tallyCountAgrees(roll) !== false`).
 * - Board-size and known-board-roster reconciliation (`yes + no + abstain + absent + recused`).
 */
export function extractGatedMinutesVotes(
  rawText: string,
  opts: {
    readonly knownBoardRoster?: readonly string[];
    readonly expectedBoardSize?: number | null;
    readonly minLetters?: number;
  } = {},
): RollCallGateResult {
  const minLetters = opts.minLetters ?? MIN_TEXT_LETTERS;
  if (letterCount(rawText) < minLetters) {
    return {
      status: 'scanned_or_empty',
      votes: [],
      droppedBlankForms: 0,
      droppedTallyMismatch: 0,
      droppedBoardSizeMismatch: 0,
      droppedUnmatchedRoster: 0,
    };
  }

  let droppedBlankForms = 0;
  const paragraphs = rawText.split(/\n\s*\n/u);
  const keptParagraphs: string[] = [];
  for (const para of paragraphs) {
    if (BLANK_UNDERSCORE_FORM_RE.test(para)) {
      droppedBlankForms += 1;
      continue;
    }
    keptParagraphs.push(para);
  }
  const safeText = keptParagraphs.join('\n\n');
  if (safeText.trim() === '') {
    return {
      status: 'blank_form_dropped',
      votes: [],
      droppedBlankForms,
      droppedTallyMismatch: 0,
      droppedBoardSizeMismatch: 0,
      droppedUnmatchedRoster: 0,
    };
  }

  const parsed = parseRollCallsFromText(safeText);
  const closed = parsed.length >= 2 ? closeRollCalls(parsed).rolls : parsed;
  const knownRoster = opts.knownBoardRoster ?? null;
  const expectedSize =
    opts.expectedBoardSize ??
    (knownRoster !== null && knownRoster.length > 0 ? knownRoster.length : null);

  const votes: GatedRollCallVote[] = [];
  let droppedTallyMismatch = 0;
  let droppedBoardSizeMismatch = 0;
  let droppedUnmatchedRoster = 0;

  for (const roll of closed) {
    const tallyOk = tallyCountAgrees(roll);
    if (tallyOk === false) {
      droppedTallyMismatch += 1;
      continue;
    }

    const mapped: Record<(typeof ROLL_CALL_BUCKETS)[number], string[]> = {
      yes: [],
      no: [],
      absent: [],
      abstain: [],
      recused: [],
    };
    const seenMember = new Set<string>();
    let unmatchedInRoll = 0;

    for (const bucket of ROLL_CALL_BUCKETS) {
      for (const rawName of roll[bucket]) {
        if (looksPersonal(rawName)) continue;
        let finalName = rawName;
        if (knownRoster !== null && knownRoster.length > 0) {
          const resolved = resolveNameToRoster(rawName, knownRoster);
          if (resolved === null) {
            unmatchedInRoll += 1;
            continue;
          }
          finalName = resolved;
        }
        const key = finalName.toLowerCase();
        if (seenMember.has(key)) continue;
        seenMember.add(key);
        mapped[bucket].push(finalName);
      }
    }

    if (unmatchedInRoll > 0) {
      droppedUnmatchedRoster += 1;
      continue;
    }

    const totalVoters =
      mapped.yes.length +
      mapped.no.length +
      mapped.abstain.length +
      mapped.absent.length +
      mapped.recused.length;

    let boardSizeMatched: boolean | null = null;
    if (expectedSize !== null && expectedSize > 0) {
      boardSizeMatched = totalVoters === expectedSize;
      if (!boardSizeMatched) {
        droppedBoardSizeMismatch += 1;
        continue;
      }
    }

    if (totalVoters < 2 || (mapped.yes.length === 0 && mapped.no.length === 0)) {
      continue;
    }

    votes.push({
      pos: roll.pos,
      yes: mapped.yes,
      no: mapped.no,
      abstain: mapped.abstain,
      absent: mapped.absent,
      recused: mapped.recused,
      totalVoters,
      tallyVerified: tallyOk,
      boardSizeMatched,
    });
  }

  return {
    status: 'ok',
    votes,
    droppedBlankForms,
    droppedTallyMismatch,
    droppedBoardSizeMismatch,
    droppedUnmatchedRoster,
  };
}

// --- Runner for live caller wiring ---

export type CivicWebEscribeTarget = {
  readonly platform: MeetingPortalPlatform;
  readonly origin: string;
  readonly clientSlug?: string;
  readonly state: string;
  readonly bodyName: string;
  readonly knownBoardRoster?: readonly string[];
  readonly expectedBoardSize?: number | null;
  readonly targetYear?: number;
  readonly maxMinutesToRead?: number;
};

export type CivicWebEscribeTargetReport = {
  readonly target: CivicWebEscribeTarget;
  readonly countryDecision: ClientCountryDecision;
  readonly meetingsTotal: number;
  readonly plannedMeetingsCount: number;
  readonly publishedMeetingsCount: number;
  readonly schedule: RecurringMeetingSchedule | null;
  readonly votes: readonly (GatedRollCallVote & {
    readonly meetingDate: string | null;
    readonly documentUrl: string;
  })[];
  readonly droppedBlankForms: number;
  readonly droppedTallyMismatch: number;
  readonly droppedBoardSizeMismatch: number;
  readonly refused: readonly string[];
  readonly failed: readonly string[];
};

export type ReadCivicWebEscribeOptions = {
  readonly extractPdfText?: (bytes: Uint8Array) => Promise<string>;
};

async function streamPortalBytes(
  ctx: Pick<RunContext, 'fetcher'>,
  platform: MeetingPortalPlatform,
  state: string,
  url: string,
  maxBytes: number,
): Promise<
  | {
      readonly kind: 'ok';
      readonly url: string;
      readonly bytes: Uint8Array;
      readonly contentType: string | null;
    }
  | { readonly kind: 'refused'; readonly url: string }
  | { readonly kind: 'failed'; readonly url: string }
> {
  if (!isAllowedMeetingPortalUrl(url, platform)) {
    return { kind: 'failed', url };
  }
  const chunks: Uint8Array[] = [];
  let contentType: string | null = null;
  const res = await ctx.fetcher.stream(
    {
      url,
      class: platform === 'escribe' ? 'crawl' : 'adapter',
      state,
      maxBytes,
      transientStream: true,
      followRedirect: (next) => isAllowedMeetingPortalUrl(next, platform),
    },
    async (body, meta) => {
      contentType = meta.contentType;
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    const fail = failureOf(url, res);
    return fail.kind === 'refused' ? { kind: 'refused', url: fail.url } : { kind: 'failed', url };
  }
  if (res.aborted || res.status !== 200) {
    return { kind: 'failed', url: res.finalUrl };
  }
  return { kind: 'ok', url: res.finalUrl, bytes: Buffer.concat(chunks), contentType };
}

async function decodeDocumentText(
  bytes: Uint8Array,
  contentType: string | null,
  extractPdf?: (bytes: Uint8Array) => Promise<string>,
): Promise<string> {
  const isPdf =
    (contentType !== null && contentType.toLowerCase().includes('pdf')) ||
    (bytes.length >= 4 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46);
  if (isPdf) {
    if (extractPdf !== undefined) return extractPdf(bytes);
    try {
      const extracted = await extractPdfLines(bytes);
      return extracted.text;
    } catch (error) {
      if (error instanceof PdfUnreadable) return '';
      return '';
    }
  }
  const raw = Buffer.from(bytes).toString('utf8');
  return /<(?:html|body|div|table|p)\b/iu.test(raw) ? extractMinutesHtmlText(raw) : raw;
}

/**
 * Reads CivicWeb, Diligent Community, and eScribe public meeting calendars and minutes for
 * `targets`, enforcing U.S.-only client confirmation, `Published: false` planned-only isolation,
 * 2027 recurring meeting schedule derivation, and gated named roll-call extraction.
 */
export async function readCivicWebEscribeMeetings(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
  targets: readonly CivicWebEscribeTarget[],
  opts: ReadCivicWebEscribeOptions = {},
): Promise<readonly CivicWebEscribeTargetReport[]> {
  const reports: CivicWebEscribeTargetReport[] = [];

  for (const target of targets) {
    const refused: string[] = [];
    const failed: string[] = [];
    const votes: (GatedRollCallVote & {
      readonly meetingDate: string | null;
      readonly documentUrl: string;
    })[] = [];
    let droppedBlankForms = 0;
    let droppedTallyMismatch = 0;
    let droppedBoardSizeMismatch = 0;

    let meetings: readonly ParsedPortalMeeting[] = [];
    const locationTexts: string[] = [];

    if (target.platform === 'escribe') {
      const calRes = await streamPortalBytes(
        ctx,
        'escribe',
        target.state,
        target.origin,
        MAX_DOC_BYTES,
      );
      if (calRes.kind === 'refused') {
        refused.push(calRes.url);
      } else if (calRes.kind === 'failed') {
        failed.push(calRes.url);
      } else {
        const parsed = parseEscribeCalendarHtml(
          Buffer.from(calRes.bytes).toString('utf8'),
          target.origin,
        );
        meetings = parsed.meetings;
        locationTexts.push(...parsed.locationTexts);
      }
    } else {
      const listUrl = civicWebMeetingsUrl(target.origin);
      const listRes = await streamPortalBytes(
        ctx,
        target.platform,
        target.state,
        listUrl,
        MAX_JSON_BYTES,
      );
      if (listRes.kind === 'refused') {
        refused.push(listRes.url);
      } else if (listRes.kind === 'failed') {
        failed.push(listRes.url);
      } else {
        try {
          const json: unknown = JSON.parse(Buffer.from(listRes.bytes).toString('utf8'));
          meetings = parseCivicWebMeetingsJson(json, target.platform);
        } catch {
          failed.push(listUrl);
        }
      }
    }

    for (const m of meetings) {
      if (m.location !== null) locationTexts.push(m.location);
      if (m.hour !== null) locationTexts.push(m.hour);
    }

    const countryDecision = confirmUsPortalClient({
      hostOrOrigin: target.origin,
      ...(target.clientSlug !== undefined ? { clientSlug: target.clientSlug } : {}),
      expectedState: target.state,
      locationTexts,
    });

    const plannedMeetingsCount = meetings.filter((m) => m.status === 'planned').length;
    const publishedMeetingsCount = meetings.filter((m) => m.status === 'published').length;

    if (countryDecision.country !== 'US') {
      reports.push({
        target,
        countryDecision,
        meetingsTotal: meetings.length,
        plannedMeetingsCount,
        publishedMeetingsCount,
        schedule: null,
        votes: [],
        droppedBlankForms: 0,
        droppedTallyMismatch: 0,
        droppedBoardSizeMismatch: 0,
        refused,
        failed,
      });
      continue;
    }

    const schedule = deriveRecurringMeetingSchedule(meetings, {
      targetYear: target.targetYear ?? 2027,
    });

    const maxMinutes = target.maxMinutesToRead ?? 3;
    const publishedRegular = meetings.filter((m) => m.status === 'published' && m.isRegular);
    let minutesRead = 0;

    for (const meeting of publishedRegular) {
      if (minutesRead >= maxMinutes) break;
      const docUrls: string[] = [];

      if (target.platform === 'escribe') {
        if (meeting.minutesDocumentUrl !== null) docUrls.push(meeting.minutesDocumentUrl);
      } else {
        const docsUrl = civicWebMeetingDocumentsUrl(target.origin, meeting.meetingId);
        const docsRes = await streamPortalBytes(
          ctx,
          target.platform,
          target.state,
          docsUrl,
          MAX_JSON_BYTES,
        );
        if (docsRes.kind === 'refused') {
          refused.push(docsRes.url);
          break;
        }
        if (docsRes.kind === 'failed') {
          failed.push(docsRes.url);
          continue;
        }
        const rawDocs = Buffer.from(docsRes.bytes).toString('utf8');
        let docsPayload: unknown = rawDocs;
        try {
          docsPayload = JSON.parse(rawDocs);
        } catch {
          // Allow HTML agenda fallback when meetingDocuments returns HTML.
        }
        const links = extractCivicWebMinutesLinks(docsPayload, target.origin, meeting.meetingId);
        for (const link of links) docUrls.push(link.documentUrl);
      }

      for (const docUrl of docUrls) {
        if (minutesRead >= maxMinutes) break;
        const docRes = await streamPortalBytes(
          ctx,
          target.platform,
          target.state,
          docUrl,
          MAX_DOC_BYTES,
        );
        if (docRes.kind === 'refused') {
          refused.push(docRes.url);
          break;
        }
        if (docRes.kind === 'failed') {
          failed.push(docRes.url);
          continue;
        }
        minutesRead += 1;
        const text = await decodeDocumentText(
          docRes.bytes,
          docRes.contentType,
          opts.extractPdfText,
        );
        const gated = extractGatedMinutesVotes(text, {
          ...(target.knownBoardRoster !== undefined
            ? { knownBoardRoster: target.knownBoardRoster }
            : {}),
          ...(target.expectedBoardSize !== undefined
            ? { expectedBoardSize: target.expectedBoardSize }
            : {}),
        });
        droppedBlankForms += gated.droppedBlankForms;
        droppedTallyMismatch += gated.droppedTallyMismatch;
        droppedBoardSizeMismatch += gated.droppedBoardSizeMismatch;
        for (const vote of gated.votes) {
          votes.push({
            ...vote,
            meetingDate: meeting.date,
            documentUrl: docRes.url,
          });
        }
      }
    }

    reports.push({
      target,
      countryDecision,
      meetingsTotal: meetings.length,
      plannedMeetingsCount,
      publishedMeetingsCount,
      schedule,
      votes,
      droppedBlankForms,
      droppedTallyMismatch,
      droppedBoardSizeMismatch,
      refused,
      failed,
    });
  }

  return reports;
}
