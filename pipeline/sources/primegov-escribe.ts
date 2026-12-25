// PrimeGov and eScribe meeting portals (D-331, D-982): a client's meetings, the members its
// agendas and minutes name, its agenda items and the recorded roll calls of its minutes, in the
// source-neutral local model the other local vote readers return, plus the scanners that find a
// unit's portal client from the unit's validated website or its governing-body registry row.
//
// PrimeGov (`https://<client>.primegov.com/`): the portal's keyless meeting lists
// (`/api/v2/PublicPortal/ListArchivedMeetings?year=<yyyy>` and `ListUpcomingMeetings`) read as
// `api` class, like the CivicClerk tenants, and each HTML document a visitor opens at
// `/Portal/Meeting?meetingTemplateId=<n>`. Minutes compiled from a document give each motion
// before its vote table (`Yes: | 6 | <names>`).
// eScribe (`https://pub-<client>.escribemeetings.com/`): the server-drawn home page lists the
// meetings with their HTML agenda and minutes; a meeting page (`Meeting.aspx?Id=<guid>&Agenda=
// Agenda|PostMinutes`) holds the items, and in minutes each motion's voters (`Yeas: (14)`).
// Pages are `crawl` class, read outside the client state's business hours. The portal's script
// endpoints (past-meeting lists, searches) are never called.
//
// Only what a visitor sees is read; no sign-in, request-to-speak, comment, delegation or
// subscription form is requested or submitted. A speaker list, a public comment, a person who
// spoke, an address, a phone number or an email is never read into a row (D-084): the readers take
// only the members' names from a roster line or a vote table, and a title or text that holds
// contact data is dropped.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import type { Cheerio, CheerioAPI } from 'cheerio';
import { assertNever, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { extractPdfText } from '../crawlers/text-pdf.ts';
import type { FetchClass } from '../lib/fetch/types.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseRollCallsFromText, tallyCountAgrees } from '../records/roll-call-text.ts';
import type { PrintedRollCall } from '../records/roll-call-text.ts';
import { LocalSourceItemRowSchema, LocalSourceVoteRowSchema } from '../records/rows.ts';
import type { LocalSourceItemRow, LocalSourceVoteRow } from '../records/rows.ts';
import type { StoredEvent } from '../stages/local/state.ts';
import type { LocalItem, LocalMatterText, LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError, apiUrl, fetchLocalJson } from './legistar.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
} from './state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectoryUnit,
  HolderName,
} from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['primegov', 'escribe'] as const;

/** The meeting platforms these readers read. */
export type MeetingPlatform = (typeof SOURCE_IDS)[number];

/** The fetch class each platform is read in, as its source entry records it. */
export const PLATFORM_FETCH_CLASS: Readonly<Record<MeetingPlatform, FetchClass>> = Object.freeze({
  primegov: 'api',
  escribe: 'crawl',
});

/** The largest HTML document a reader asks for. */
export const PLATFORM_PAGE_MAX_BYTES = 20_000_000;
/** A unit website's pages are read at most this large while scanning for a portal link. */
export const SCAN_PAGE_MAX_BYTES = 5_000_000;
/** At most this many of a site's own meeting links are followed from its home page. */
export const SCAN_FOLLOW_MAX = 3;
/** A title, motion or text longer than this is not kept (it is a document, not a name). */
export const PLATFORM_TEXT_MAX = 2000;

const CLIENT = /^[a-z0-9][a-z0-9-]{0,62}$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS = /^[0-9]{1,15}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A client name, id or date the reader refuses before any request. */
export class PlatformRequestError extends Error {
  override readonly name = 'PlatformRequestError';
}

// --- hosts, URLs and ids ---

function checkClient(client: string): string {
  if (!CLIENT.test(client)) {
    throw new PlatformRequestError('a portal client is lower-case letters, digits and -');
  }
  return client;
}

/** The client's PrimeGov host, `<client>.primegov.com`. */
export function primegovHost(client: string): string {
  return `${checkClient(client)}.primegov.com`;
}

/** The client's eScribe public host, `pub-<client>.escribemeetings.com`. */
export function escribeHost(client: string): string {
  return `pub-${checkClient(client)}.escribemeetings.com`;
}

/** The client's portal host on `platform`. */
export function platformHost(platform: MeetingPlatform, client: string): string {
  switch (platform) {
    case 'primegov':
      return primegovHost(client);
    case 'escribe':
      return escribeHost(client);
    default:
      return assertNever(platform);
  }
}

/** `https://<client>.primegov.com/<path>?<query>`. */
export function primegovUrl(
  client: string,
  path: string,
  query: Readonly<Record<string, string>> = {},
): string {
  return apiUrl(`https://${primegovHost(client)}/${path}`, query);
}

/** The PrimeGov page of one compiled HTML document. */
export function primegovDocumentUrl(client: string, templateId: string): string {
  if (!DIGITS.test(templateId)) {
    throw new PlatformRequestError('a PrimeGov template id is digits');
  }
  return primegovUrl(client, 'Portal/Meeting', { meetingTemplateId: templateId });
}

/** The PrimeGov compiled PDF endpoint for a meeting template id (`compileOutputType=1`). */
export function primegovCompiledPdfUrl(client: string, templateId: string): string {
  if (!DIGITS.test(templateId)) {
    throw new PlatformRequestError('a PrimeGov template id is digits');
  }
  return primegovUrl(client, 'Public/CompiledDocument', {
    meetingTemplateId: templateId,
    compileOutputType: '1',
  });
}

/** The eScribe document kinds a reader opens. */
export type EscribeDocumentKind = 'agenda' | 'minutes';

const ESCRIBE_AGENDA_PARAM: Readonly<Record<EscribeDocumentKind, string>> = Object.freeze({
  agenda: 'Agenda',
  minutes: 'PostMinutes',
});

/** The eScribe HTML page of a meeting's agenda or minutes. */
export function escribeMeetingUrl(
  client: string,
  meetingId: string,
  kind: EscribeDocumentKind,
): string {
  if (!GUID.test(meetingId)) {
    throw new PlatformRequestError('an eScribe meeting id is a GUID');
  }
  return apiUrl(`https://${escribeHost(client)}/Meeting.aspx`, {
    Id: meetingId.toLowerCase(),
    Agenda: ESCRIBE_AGENDA_PARAM[kind],
    lang: 'English',
  });
}

/**
 * A platform id as the digits a key ends in: the raw id when it is 1 to 15 decimal digits,
 * otherwise the decimal value of the first 12 hex characters of the SHA-256 of
 * `<platform>:<raw>` (UTF-8), the rule of the other local readers' `digitsId`.
 */
export function platformDigits(platform: MeetingPlatform, raw: string): string {
  if (DIGITS.test(raw)) {
    return raw;
  }
  const hex = createHash('sha256').update(`${platform}:${raw}`, 'utf8').digest('hex').slice(0, 12);
  return String(Number.parseInt(hex, 16));
}

/** A portal client named by its platform and client name. */
export type PlatformClient = {
  readonly platform: MeetingPlatform;
  readonly client: string;
  readonly host: string;
};

const PRIMEGOV_HOST = /^([a-z0-9][a-z0-9-]{0,62})\.primegov\.com$/;
const ESCRIBE_HOST = /^pub-([a-z0-9][a-z0-9-]{0,62})\.escribemeetings\.com$/;
const NOT_A_CLIENT = new Set(['www', 'api', 'app', 'portal', 'support', 'help', 'status']);

/** The portal client a URL is on, or null (a URL that does not parse is on none). */
export function platformClientOf(url: string): PlatformClient | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
  const primegov = PRIMEGOV_HOST.exec(host)?.[1];
  if (primegov !== undefined && !NOT_A_CLIENT.has(primegov)) {
    return { platform: 'primegov', client: primegov, host };
  }
  const escribe = ESCRIBE_HOST.exec(host)?.[1];
  if (escribe !== undefined) {
    return { platform: 'escribe', client: escribe, host };
  }
  return null;
}

// --- text helpers ---

/** Whitespace (no-break spaces included) collapsed to single spaces, trimmed, NFC. */
function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim().normalize('NFC');
}

/** The text as written, or null when it is blank, too long or holds contact data. */
function keptText(value: string | null | undefined): string | null {
  const text = clean(value);
  if (text === '' || text.length > PLATFORM_TEXT_MAX || looksPersonal(text)) {
    return null;
  }
  return text;
}

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

/** `<Month> <d>, <yyyy>` anywhere in the text as `YYYY-MM-DD`, or null. */
function writtenDate(text: string): string | null {
  const match = /\b([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})\b/.exec(text);
  const month = match === null ? undefined : MONTHS[(match[1] ?? '').toLowerCase()];
  if (match === null || month === undefined) {
    return null;
  }
  const day = (match[2] ?? '').padStart(2, '0');
  const date = `${match[3] ?? ''}-${month}-${day}`;
  return validDate(date) ? date : null;
}

function validDate(date: string): boolean {
  if (!DATE.test(date)) {
    return false;
  }
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/** `h:mm AM|PM` in the text, as written with single spaces, or null. */
function writtenTime(text: string): string | null {
  const match = /\b(\d{1,2}:\d{2}\s*[AaPp]\.?\s*[Mm]\.?)/.exec(text);
  return match?.[1] === undefined ? null : clean(match[1]);
}

/** The body a meeting title names: the part before ` - ` (`City Council - Regular Meeting`). */
function bodyOfTitle(title: string | null): string | null {
  if (title === null) {
    return null;
  }
  const head = clean(title.split(/\s+[-–—]\s+/u)[0]);
  return head === '' ? null : head;
}

function httpsOnHost(href: string | undefined, base: string, host: string): string | null {
  if (href === undefined || href.trim() === '') {
    return null;
  }
  try {
    const url = new URL(href.trim(), base);
    return url.protocol === 'https:' && url.hostname.toLowerCase() === host ? url.href : null;
  } catch {
    return null;
  }
}

// --- meetings ---

/** One document of a meeting: its kind by name, its format and its page on the client's host. */
export type PlatformDocument = {
  readonly kind: 'agenda' | 'minutes' | 'other';
  /** The document's name as the portal writes it (`HTML Minutes`, `Agenda`). */
  readonly name: string;
  readonly format: 'html' | 'pdf';
  readonly url: string;
};

/** One meeting of a client as its portal lists it. */
export type PlatformMeeting = {
  readonly platform: MeetingPlatform;
  readonly client: string;
  /** PrimeGov: the meeting id (digits); eScribe: the meeting GUID, lower case. */
  readonly id: string;
  /** The meeting's id as key digits. */
  readonly eventId: string;
  /** YYYY-MM-DD, the meeting date as the portal writes it (no zone shift). */
  readonly date: string;
  /** The start time as written (`09:00 AM`), or null. */
  readonly time: string | null;
  /** The meeting's title as written, or null. */
  readonly title: string | null;
  /** The body the title names, or null. */
  readonly bodyName: string | null;
  /** The portal's body id (PrimeGov `committeeId`), or the digits of the body name; null when neither. */
  readonly bodyId: string | null;
  /** True when a document of the meeting is a cancellation notice. */
  readonly cancelled: boolean;
  readonly documents: readonly PlatformDocument[];
  /** The meeting's public page, or null. */
  readonly url: string | null;
};

function documentKind(name: string): PlatformDocument['kind'] {
  if (/minute|journal/i.test(name)) return 'minutes';
  if (/agenda/i.test(name)) return 'agenda';
  return 'other';
}

const PrimegovDocumentSchema = z.object({
  templateId: z.union([z.number().int().nonnegative(), z.string().regex(DIGITS)]),
  templateName: z.string().nullish(),
  compileOutputType: z.number().int().nullish(),
  link: z.string().nullish(),
});

const PrimegovMeetingSchema = z.object({
  id: z.union([z.number().int().nonnegative(), z.string().regex(DIGITS)]),
  committeeId: z.union([z.number().int().nonnegative(), z.string().regex(DIGITS)]).nullish(),
  dateTime: z.string().nullish(),
  time: z.string().nullish(),
  title: z.string().nullish(),
  documentList: z.array(z.unknown()).nullish(),
});

/** The PrimeGov `compileOutputType` of a document a visitor opens as an HTML page. */
const PRIMEGOV_HTML = 3;
/** ... and of a PDF. */
const PRIMEGOV_PDF = 1;

/**
 * A PrimeGov meeting list (`ListArchivedMeetings`, `ListUpcomingMeetings`): one meeting per row
 * with a date. HTML documents open at `/Portal/Meeting?meetingTemplateId=<n>`; a PDF is listed
 * only when the row gives its https link on the client's host. A row that does not parse is
 * skipped; a reply that is not a list throws `LocalSourceError`.
 */
export function parsePrimegovMeetings(json: unknown, client: string): PlatformMeeting[] {
  const host = primegovHost(client);
  if (!Array.isArray(json)) {
    throw new LocalSourceError(host, 200, 'invalid_shape');
  }
  const meetings: PlatformMeeting[] = [];
  for (const raw of json) {
    const row = PrimegovMeetingSchema.safeParse(raw);
    if (!row.success) continue;
    const date = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(row.data.dateTime?.trim() ?? '')?.[1];
    if (date === undefined || !validDate(date)) continue;
    const id = String(row.data.id);
    const documents: PlatformDocument[] = [];
    let cancelled = false;
    const parsedDocuments = (row.data.documentList ?? [])
      .map((rawDocument) => PrimegovDocumentSchema.safeParse(rawDocument))
      .filter((parsed) => parsed.success)
      .map((parsed) => parsed.data);
    const htmlTemplateIds = new Set(
      parsedDocuments
        .filter((doc) => doc.compileOutputType === PRIMEGOV_HTML)
        .map((doc) => String(doc.templateId)),
    );
    for (const docData of parsedDocuments) {
      const name = clean(docData.templateName);
      if (/cancel/i.test(name)) cancelled = true;
      const templateId = String(docData.templateId);
      if (docData.compileOutputType === PRIMEGOV_HTML) {
        documents.push({
          kind: documentKind(name),
          name,
          format: 'html',
          url: primegovDocumentUrl(client, templateId),
        });
      } else if (docData.compileOutputType === PRIMEGOV_PDF) {
        const rawLink = docData.link?.trim() ?? '';
        const url =
          rawLink !== ''
            ? httpsOnHost(rawLink, `https://${host}/`, host)
            : htmlTemplateIds.has(templateId)
              ? null
              : primegovCompiledPdfUrl(client, templateId);
        if (url !== null) documents.push({ kind: documentKind(name), name, format: 'pdf', url });
      }
    }
    const title = keptText(row.data.title);
    const committee = row.data.committeeId;
    const bodyName = bodyOfTitle(title);
    meetings.push({
      platform: 'primegov',
      client,
      id,
      eventId: id,
      date,
      time: keptText(row.data.time),
      title,
      bodyName,
      bodyId:
        committee === null || committee === undefined
          ? bodyName === null
            ? null
            : platformDigits('primegov', `body:${bodyName}`)
          : String(committee),
      cancelled,
      documents,
      url: null,
    });
  }
  return meetings;
}

/** The client's PrimeGov meetings of `year` (the archive) or the upcoming ones. */
export async function primegovMeetings(
  ctx: RunContext,
  client: string,
  which: { readonly year: number } | 'upcoming',
): Promise<PlatformMeeting[]> {
  let url: string;
  if (which === 'upcoming') {
    url = primegovUrl(client, 'api/v2/PublicPortal/ListUpcomingMeetings');
  } else {
    if (!Number.isInteger(which.year) || which.year < 2000 || which.year > 2100) {
      throw new PlatformRequestError('a PrimeGov archive year is a four-digit year');
    }
    url = primegovUrl(client, 'api/v2/PublicPortal/ListArchivedMeetings', {
      year: String(which.year),
    });
  }
  return parsePrimegovMeetings(await fetchLocalJson(ctx, url), client);
}

/**
 * The meetings an eScribe page lists (the home page, a calendar view): each calendar entry's
 * meeting (its `Meeting.aspx?Id=` link) once, with its title and date and the HTML and PDF
 * documents the entry links. A meeting whose date cannot be read is skipped.
 */
export function parseEscribeMeetingList(html: string, client: string): PlatformMeeting[] {
  const host = escribeHost(client);
  const base = `https://${host}/`;
  const $ = load(html);
  const byId = new Map<string, PlatformMeeting>();
  const entries = $('.calendar-item').toArray();
  const scopes =
    entries.length > 0
      ? entries.map((entry) => $(entry))
      : $('a[href]')
          .toArray()
          .filter((anchor) => /meeting\.aspx/i.test($(anchor).attr('href') ?? ''))
          .map((anchor) => $(anchor).parent());
  for (const scope of scopes) {
    let id: string | null = null;
    for (const anchor of scope.find('a[href]').toArray()) {
      const href = httpsOnHost($(anchor).attr('href'), base, host);
      id = href === null ? null : escribeMeetingId(href);
      if (id !== null) break;
    }
    if (id === null || byId.has(id)) continue;
    const heading = scope.find('.meeting-title-heading, .meeting-title').first();
    const named = heading.find('[aria-label]').first().attr('aria-label') ?? '';
    const dateText = clean(scope.find('.meeting-date').first().text());
    const date = writtenDate(dateText) ?? writtenDate(clean(named));
    if (date === null) continue;
    const documents: PlatformDocument[] = [];
    for (const resource of scope.find('.resource-link a[href], a.link[href]').toArray()) {
      const target = $(resource);
      const url = httpsOnHost(target.attr('href'), base, host);
      if (url === null) continue;
      const parsed = new URL(url);
      const label = clean(target.attr('aria-label') ?? target.text());
      if (/\/meeting\.aspx$/i.test(parsed.pathname) && escribeMeetingId(url) === id) {
        const agenda = parsed.searchParams.get('Agenda');
        if (agenda === null) continue;
        documents.push({
          kind: /minutes/i.test(agenda) ? 'minutes' : /agenda/i.test(agenda) ? 'agenda' : 'other',
          name: agenda,
          format: 'html',
          url,
        });
      } else if (/\/filestream\.ashx$/i.test(parsed.pathname)) {
        const name = clean(label.split(/\s+for\s+/i)[0]);
        documents.push({ kind: documentKind(name), name, format: 'pdf', url });
      }
    }
    const title = keptText(heading.length > 0 ? heading.text() : scope.find('a').first().text());
    const bodyName = bodyOfTitle(title);
    byId.set(id, {
      platform: 'escribe',
      client,
      id,
      eventId: platformDigits('escribe', id),
      date,
      time: writtenTime(dateText),
      title,
      bodyName,
      bodyId: bodyName === null ? null : platformDigits('escribe', `body:${bodyName}`),
      cancelled: /cancel/i.test(title ?? ''),
      documents: dedupeDocuments(documents),
      url: escribeMeetingPage(client, id),
    });
  }
  return [...byId.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function dedupeDocuments(documents: readonly PlatformDocument[]): PlatformDocument[] {
  const seen = new Set<string>();
  return documents.filter((document) => {
    if (seen.has(document.url)) return false;
    seen.add(document.url);
    return true;
  });
}

function escribeMeetingPage(client: string, id: string): string {
  return apiUrl(`https://${escribeHost(client)}/Meeting.aspx`, { Id: id, lang: 'English' });
}

/** The meeting GUID of an eScribe `Meeting.aspx?Id=` URL, lower case, or null. */
export function escribeMeetingId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!/\/meeting\.aspx$/i.test(parsed.pathname)) return null;
    const id = parsed.searchParams.get('Id') ?? parsed.searchParams.get('id');
    return id !== null && GUID.test(id) ? id.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** The meetings the client's eScribe home page lists. */
export async function escribeMeetingList(
  ctx: RunContext,
  client: string,
  state: string,
): Promise<PlatformMeeting[]> {
  const html = await fetchPlatformHtml(ctx, `https://${escribeHost(client)}/`, 'escribe', state);
  return parseEscribeMeetingList(html, client);
}

/** The stage-9 event of a meeting, for its body's meeting times; null for a cancelled meeting. */
export function meetingEvent(meeting: PlatformMeeting): StoredEvent | null {
  if (meeting.cancelled) return null;
  return {
    id: meeting.eventId,
    date: meeting.date,
    time: meeting.time,
    comment: null,
    bodyName: meeting.bodyName,
  };
}

/**
 * Among the meetings' bodies whose name matches `pattern` (the local main-body rule), the one with
 * the most meetings, ties to the first name in byte order; null when none matches.
 */
export function chooseMainMeetingBody(
  meetings: readonly PlatformMeeting[],
  pattern: RegExp,
): { readonly bodyId: string; readonly bodyName: string } | null {
  const counts = new Map<string, { bodyId: string; bodyName: string; count: number }>();
  for (const meeting of meetings) {
    if (meeting.bodyId === null || meeting.bodyName === null || !pattern.test(meeting.bodyName)) {
      continue;
    }
    const known = counts.get(meeting.bodyId);
    if (known === undefined) {
      counts.set(meeting.bodyId, { bodyId: meeting.bodyId, bodyName: meeting.bodyName, count: 1 });
    } else {
      known.count += 1;
    }
  }
  const ranked = [...counts.values()].sort(
    (a, b) => b.count - a.count || (a.bodyName < b.bodyName ? -1 : a.bodyName > b.bodyName ? 1 : 0),
  );
  const best = ranked[0];
  return best === undefined ? null : { bodyId: best.bodyId, bodyName: best.bodyName };
}

// --- documents: members, agenda items and roll calls ---

/** A member a document names, with the line it came from. */
export type RosterMember = {
  readonly name: HolderName;
  /** The member's title as written before or after the name (`Mayor`, `Councillor`), or null. */
  readonly title: string | null;
  /** A leadership role on the body as written (`Vice Mayor`, `Deputy Mayor`), or null. */
  readonly role: string | null;
  /** The seat as written (`Ward 1`, `1st District`), or null. */
  readonly seat: string | null;
  readonly quote: string;
  readonly sourceUrl: string;
};

/** One agenda item of a document, as written. */
export type PlatformAgendaItem = {
  /** The item's key digits within the client. */
  readonly itemId: string;
  readonly number: string | null;
  /** The matter's file number as written (`24-55990`), or null. */
  readonly matterFile: string | null;
  readonly title: string | null;
};

/** What one agenda or minutes document gave. */
export type PlatformDocumentRead = {
  readonly platform: MeetingPlatform;
  readonly sourceUrl: string;
  /** The meeting date the document states, or null. */
  readonly date: string | null;
  /** The meeting title the document states, or null. */
  readonly title: string | null;
  /** False when the page holds no document (a minutes page not yet posted). */
  readonly published: boolean;
  readonly roster: readonly RosterMember[];
  readonly agendaItems: readonly PlatformAgendaItem[];
  /** One item per recorded roll call (a motion with members' votes). */
  readonly items: readonly LocalItem[];
  readonly votes: readonly LocalVoteRow[];
  readonly texts: readonly LocalMatterText[];
  /** Roll calls not read: a count that does not match the names, or no item to place it on. */
  readonly unread: number;
  /** Motions decided with no member named (a voice vote): no roll call. */
  readonly voiceVotes: number;
};

/** The meeting a document belongs to, as the reader keys it. */
export type DocumentMeeting = {
  readonly platform: MeetingPlatform;
  readonly client: string;
  /** PrimeGov meeting id or eScribe GUID. */
  readonly id: string;
  /** YYYY-MM-DD, the date the portal lists the meeting on: every item of the document carries it. */
  readonly date: string;
  readonly bodyId: string | null;
  readonly url: string | null;
};

const MEMBER_TITLES =
  'Mayor Pro Tem(?:pore)?|Deputy Mayor|Vice Mayor|Mayor|Council President|Council Vice President|President|Vice President|Vice Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Deputy Reeve|Reeve|Council ?(?:member|woman|man|person)|Councillor|Councilor|Alder(?:man|woman|person)?|Commissioner|Supervisor|Representatives?|Board Member|Director|Trustee|Selectman|Selectwoman|Selectperson|Freeholder|Legislator';
/** Titles that name a leadership role on the body, not the seat. */
const LEADERSHIP =
  /^(?:Mayor Pro Tem(?:pore)?|Deputy Mayor|Vice Mayor|Council President|Council Vice President|President|Vice President|Vice Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Deputy Reeve)$/i;
const SEAT =
  '\\d{1,2}(?:st|nd|rd|th)\\s+(?:District|Ward|Precinct)|(?:District|Ward|Seat|Position|Place|Precinct|Post)\\s+(?:No\\.\\s*)?[A-Za-z0-9]{1,4}|At[- ]Large(?:\\s+(?:Seat|Position|Place)\\s+[A-Za-z0-9]{1,4})?';
/** `Bradley Carter....................Ward 1` */
const DOTTED_SEAT = new RegExp(`^(.+?)\\s*\\.{2,}\\s*(${SEAT})$`, 'i');
/** `Roberto Uranga, Vice Mayor, 7th District`, `Mary Zendejas, 1st District` */
const NAME_SEAT = new RegExp(`^(.+?),\\s*(?:(${MEMBER_TITLES}),\\s*)?(${SEAT})$`, 'i');
/** `Rex Richardson, Mayor` */
const NAME_TITLE = new RegExp(`^(.+?),\\s*(${MEMBER_TITLES})$`, 'i');
/** `Mayor J. Morgan`, `Councillor S. Lewis` */
const TITLE_NAME = new RegExp(`^(${MEMBER_TITLES})\\s+(.+)$`, 'i');

function member(
  rawName: string,
  title: string | null,
  seat: string | null,
  quote: string,
  sourceUrl: string,
): RosterMember | null {
  const name = holderName(rawName);
  if (name === null) return null;
  const leadership = title !== null && LEADERSHIP.test(title);
  return {
    name,
    title: title === null ? null : clean(title),
    role: leadership ? clean(title) : null,
    seat: seat === null ? null : clean(seat),
    quote,
    sourceUrl,
  };
}

/**
 * A member a roster line of a document header names: `<name>....<seat>`, `<name>, [<title>, ]<seat>`
 * or `<name>, <title>`. A staff line (`City Manager`, `City Clerk`), a line with contact data and a
 * line that does not read as a name give nothing.
 */
export function rosterLine(line: string, sourceUrl: string): RosterMember | null {
  const text = clean(line);
  if (text === '' || text.length > 200 || looksPersonal(text)) return null;
  const dotted = DOTTED_SEAT.exec(text);
  if (dotted !== null) {
    return member(dotted[1] ?? '', null, dotted[2] ?? null, text, sourceUrl);
  }
  const seated = NAME_SEAT.exec(text);
  if (seated !== null) {
    return member(seated[1] ?? '', seated[2] ?? null, seated[3] ?? null, text, sourceUrl);
  }
  const titled = NAME_TITLE.exec(text);
  if (titled !== null) {
    return member(titled[1] ?? '', titled[2] ?? null, null, text, sourceUrl);
  }
  return null;
}

function dedupeRoster(members: readonly (RosterMember | null)[]): RosterMember[] {
  const seen = new Set<string>();
  const out: RosterMember[] = [];
  for (const entry of members) {
    if (entry === null) continue;
    const key = entry.name.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

/** One row of a vote table: its label as written, the count it states and the names under it. */
type TallyRow = { readonly label: string; readonly count: number | null; readonly names: string[] };

const TALLY_LABEL =
  /^(yes|ayes?|yeas?|in favou?r|for|no|nays?|noes|against|opposed|abstain(?:ed)?|abstentions?|recused|recusals?|absent|excused|present|not voting|conflict)\s*:?\s*(?:\((\d{1,3})\))?\s*:?$/i;
const SUFFIX = /^(?:jr|sr|ii|iii|iv)\.?$/i;

/** The names of a vote table cell: comma or semicolon separated, `and` before the last. */
function tallyNames(text: string): string[] | null {
  const value = clean(text).replace(/\.$/, '');
  if (value === '' || /^(?:none|n\/a|-+|0)$/i.test(value)) return [];
  const parts = value
    .split(/\s*[,;]\s*/)
    .map((part) => clean(part.replace(/^and\s+/i, '')))
    .filter((part) => part !== '');
  const names: string[] = [];
  for (const part of parts) {
    const previous = names.length - 1;
    if (SUFFIX.test(part) && previous >= 0) {
      names[previous] = `${names[previous] ?? ''}, ${part}`;
      continue;
    }
    // `Kerr and Saro` with no comma before the last name.
    for (const piece of part.split(/\s+and\s+/i)) {
      const name = clean(piece);
      if (name === '' || /\d/.test(name) || name.length > 80 || looksPersonal(name)) return null;
      names.push(name);
    }
  }
  return names;
}

/** The value a tally label is written as: the label without its colon and count. */
function tallyValue(label: string): string {
  return clean(label.replace(/\(\d{1,3}\)/, '').replace(/:/g, ''));
}

type Motion = {
  readonly actionName: string | null;
  readonly passed: boolean | null;
  readonly resultText: string | null;
};

const PASSED = /\b(carried|passed|adopted|approved)\b/i;
const FAILED = /\b(failed|defeated|lost|denied)\b/i;

function outcome(text: string): { passed: boolean | null; resultText: string | null } {
  const failed = FAILED.exec(text);
  if (failed !== null) return { passed: false, resultText: failed[1] ?? null };
  const passed = PASSED.exec(text);
  if (passed !== null) return { passed: true, resultText: passed[1] ?? null };
  return { passed: null, resultText: null };
}

/**
 * Turns one meeting's roll calls into the local model: one item per roll call, keyed by the agenda
 * item and the roll call's place among the item's roll calls; the members' votes with each tally
 * label as written. A roll call whose stated count does not match its names is not read.
 */
function rollCalls(
  meeting: DocumentMeeting,
  calls: readonly {
    readonly item: PlatformAgendaItem;
    readonly motion: Motion;
    readonly rows: readonly TallyRow[];
  }[],
): { items: LocalItem[]; votes: LocalVoteRow[]; unread: number; voiceVotes: number } {
  const items: LocalItem[] = [];
  const votes: LocalVoteRow[] = [];
  const places = new Map<string, number>();
  let unread = 0;
  let voiceVotes = 0;
  for (const call of calls) {
    if (call.rows.some((row) => row.count !== null && row.count !== row.names.length)) {
      unread += 1;
      continue;
    }
    if (call.rows.every((row) => row.names.length === 0)) {
      voiceVotes += 1;
      continue;
    }
    const distinctVoters = new Set<string>();
    for (const row of call.rows) {
      for (const personName of row.names) {
        distinctVoters.add(personName.toLowerCase());
      }
    }
    if (distinctVoters.size < 2) {
      unread += 1;
      continue;
    }
    const place = places.get(call.item.itemId) ?? 0;
    places.set(call.item.itemId, place + 1);
    const itemId = platformDigits(
      meeting.platform,
      `${meeting.client}:${meeting.id}:${call.item.itemId}:${String(place)}`,
    );
    const matterId =
      call.item.matterFile === null
        ? call.item.itemId
        : platformDigits(meeting.platform, `${meeting.client}:matter:${call.item.matterFile}`);
    items.push({
      itemId,
      eventId: platformDigits(meeting.platform, meeting.id),
      eventDate: meeting.date,
      bodyId: meeting.bodyId,
      actionName: call.motion.actionName,
      passed: call.motion.passed,
      resultText: call.motion.resultText,
      matterId,
      matterFile: call.item.matterFile,
      matterTitle: call.item.title,
      matterVersion: null,
      agendaNumber: call.item.number,
      eventUrl: meeting.url,
      lastModified: null,
    });
    for (const row of call.rows) {
      const value = tallyValue(row.label);
      for (const personName of row.names) {
        votes.push({ itemId, personId: null, personName, value });
      }
    }
  }
  return { items, votes, unread, voiceVotes };
}

type El =
  ReturnType<ReturnType<CheerioAPI['root']>['children']> extends Cheerio<infer T> ? T : never;

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'table',
  'tr',
  'td',
  'th',
  'li',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

/** A PrimeGov document in reading order: item headers, sections, vote tables and text lines. */
type Block =
  | { readonly kind: 'item'; readonly item: PlatformAgendaItem }
  | { readonly kind: 'section' }
  | { readonly kind: 'tally'; readonly rows: readonly TallyRow[] }
  | { readonly kind: 'text'; readonly text: string };

function ownRows($: CheerioAPI, table: El): El[] {
  return $(table).children('tbody, thead').children('tr').add($(table).children('tr')).toArray();
}

/** The rows of a vote table, or null when the table is not one (every non-empty row a tally row). */
function tallyTable($: CheerioAPI, table: El): TallyRow[] | null {
  const rows: TallyRow[] = [];
  for (const tr of ownRows($, table)) {
    const cells = $(tr)
      .children('td, th')
      .toArray()
      .map((cell) => clean($(cell).text()));
    if (cells.every((cell) => cell === '')) continue;
    const label = TALLY_LABEL.exec(cells[0] ?? '');
    if (label === null) return null;
    let count: number | null = label[2] === undefined ? null : Number(label[2]);
    let namesCell = cells.slice(1).join(', ');
    if (cells.length >= 3 && /^\d{1,3}$/.test(cells[1] ?? '')) {
      count = Number(cells[1]);
      namesCell = cells.slice(2).join(', ');
    }
    const names = tallyNames(namesCell);
    if (names === null) return null;
    rows.push({ label: cells[0] ?? '', count, names });
  }
  if (rows.length >= 2) return rows;
  if (
    rows.length === 1 &&
    (rows[0]?.names.length ?? 0) >= 2 &&
    /^(?:yes|ayes?|yeas?|in favou?r|for)\b/i.test(rows[0]?.label ?? '')
  ) {
    return rows;
  }
  return null;
}

function printedRollToTallyRows(roll: PrintedRollCall): TallyRow[] {
  const rows: TallyRow[] = [];
  const specs: readonly (readonly [
    string,
    keyof PrintedRollCall & ('yes' | 'no' | 'absent' | 'abstain' | 'recused'),
  ])[] = [
    ['Yes', 'yes'],
    ['No', 'no'],
    ['Absent', 'absent'],
    ['Abstain', 'abstain'],
    ['Recused', 'recused'],
  ];
  for (const [label, bucket] of specs) {
    const names = [...roll[bucket]];
    const count = roll.stated[bucket] ?? null;
    if (names.length > 0 || count !== null) {
      rows.push({ label, count, names });
    }
  }
  return rows;
}

function primegovItem($: CheerioAPI, client: string, node: El): PlatformAgendaItem | null {
  const raw = $(node).attr('data-itemid') ?? '';
  if (!DIGITS.test(raw)) return null;
  const number =
    keptText($(node).find('.number-cell').first().text()) ??
    keptText(
      $(node)
        .find('tr')
        .first()
        .children('td')
        .not('.attachmentCell, .attachment-cell, .agenda-item, .optionalButtonsCell')
        .first()
        .text(),
    );
  const cell = $(node).find('.agenda-item').first();
  let matterFile: string | null = null;
  let title: string | null;
  const inner = cell.find('table tr').first().children('td');
  const first = clean(inner.first().text());
  if (inner.length >= 2 && /^[A-Z0-9]{1,6}(?:-[A-Z0-9]{1,8}){1,3}$/i.test(first)) {
    matterFile = first;
    title = keptText(inner.slice(1).text());
  } else {
    title = keptText(cell.text());
  }
  return { itemId: platformDigits('primegov', `${client}:item:${raw}`), number, matterFile, title };
}

function primegovBlocks($: CheerioAPI, client: string, root: El): Block[] {
  const blocks: Block[] = [];
  const walk = (node: El): void => {
    const tag = node.tagName.toLowerCase();
    const classes = $(node).attr('class') ?? '';
    if (/\b(?:item-table-fromdocx|meeting-item)\b/.test(classes)) {
      const item = primegovItem($, client, node);
      blocks.push(item === null ? { kind: 'section' } : { kind: 'item', item });
      return;
    }
    if (tag === 'tr' && $(node).children('td.section-heading').length > 0) {
      blocks.push({ kind: 'section' });
      return;
    }
    if (tag === 'table') {
      const rows = tallyTable($, node);
      if (rows !== null) {
        blocks.push({ kind: 'tally', rows });
        return;
      }
    }
    const children = $(node).children().toArray();
    const hasBlock = children.some(
      (child) =>
        BLOCK_TAGS.has(child.tagName.toLowerCase()) ||
        $(child).find('p, div, table, li, td').length > 0,
    );
    if (tag === 'p' || (!hasBlock && ['td', 'th', 'div', 'li'].includes(tag))) {
      for (const line of $(node).text().split('\n')) {
        const text = clean(line);
        if (text !== '') blocks.push({ kind: 'text', text });
      }
      return;
    }
    for (const child of children) walk(child);
  };
  walk(root);
  return blocks;
}

/** The action a minutes sentence moved: `..., to <action>. The motion carried ...`. */
function movedAction(sentence: string): string | null {
  const match = /,\s*(?:to|that)\s+(.+?)\.\s+The motion\b/i.exec(sentence);
  return keptText(match?.[1] ?? null);
}

/** Line breaks as new lines, so the text of a cell keeps its lines apart. */
function breakLines($: CheerioAPI): void {
  $('br').replaceWith('\n');
}

function documentRoot($: CheerioAPI): El | null {
  return $('#MeetingContents').get(0) ?? $('body').get(0) ?? null;
}

/**
 * A PrimeGov HTML document (`/Portal/Meeting?meetingTemplateId=<n>`): the members its header names,
 * its agenda items and, in minutes, each vote table placed on the agenda item it follows, with the
 * motion sentence before it. A vote table before any item (a block vote on a calendar) is not read.
 */
export function parsePrimegovDocument(
  html: string,
  meeting: DocumentMeeting,
  sourceUrl: string,
): PlatformDocumentRead {
  const $ = load(html);
  $('script, style, noscript, .item_contents, .attachment-holder, .modal, form').remove();
  breakLines($);
  const root = documentRoot($);
  const blocks = root === null ? [] : primegovBlocks($, meeting.client, root);
  const header: string[] = [];
  const agendaItems: PlatformAgendaItem[] = [];
  const calls: { item: PlatformAgendaItem; motion: Motion; rows: readonly TallyRow[] }[] = [];
  let unplaced = 0;
  let current: PlatformAgendaItem | null = null;
  let seenStructure = false;
  let sentence: string | null = null;
  let currentHasTally = false;
  let currentLines: string[] = [];

  const flushTextRollCalls = (): void => {
    if (current === null || currentHasTally || currentLines.length === 0) return;
    const textBody = currentLines.join('\n');
    const extracted = parseRollCallsFromText(textBody);
    for (const rc of extracted) {
      if (tallyCountAgrees(rc) === false) {
        unplaced += 1;
        continue;
      }
      const contextBefore = textBody.slice(Math.max(0, rc.pos - 300), rc.pos);
      const motionLine =
        contextBefore
          .split('\n')
          .reverse()
          .find((line) =>
            /\bmotion|moved|carried|passed|failed|adopted|approved|defeated\b/i.test(line),
          ) ??
        sentence ??
        '';
      calls.push({
        item: current,
        motion: {
          actionName: movedAction(motionLine) ?? keptText(motionLine),
          ...outcome(motionLine),
        },
        rows: printedRollToTallyRows(rc),
      });
    }
  };

  for (const block of blocks) {
    switch (block.kind) {
      case 'item':
        flushTextRollCalls();
        seenStructure = true;
        current = block.item;
        currentHasTally = false;
        currentLines = [];
        agendaItems.push(block.item);
        sentence = null;
        break;
      case 'section':
        flushTextRollCalls();
        seenStructure = true;
        current = null;
        currentHasTally = false;
        currentLines = [];
        sentence = null;
        break;
      case 'text':
        if (!seenStructure) header.push(block.text);
        if (current !== null) currentLines.push(block.text);
        if (/\bmotion\b/i.test(block.text)) sentence = block.text;
        break;
      case 'tally': {
        if (current === null) {
          unplaced += 1;
          break;
        }
        currentHasTally = true;
        const said = sentence ?? '';
        calls.push({
          item: current,
          motion: { actionName: movedAction(said), ...outcome(said) },
          rows: block.rows,
        });
        sentence = null;
        break;
      }
      default:
        assertNever(block);
    }
  }
  flushTextRollCalls();
  const title = keptText($('#MeetingContents title').first().text());
  const read = rollCalls(meeting, calls);
  return {
    platform: 'primegov',
    sourceUrl,
    date: writtenDate(header.join(' ')),
    title,
    published: blocks.length > 0,
    roster: dedupeRoster(header.map((line) => rosterLine(line, sourceUrl))),
    agendaItems,
    items: read.items,
    votes: read.votes,
    texts: [],
    unread: read.unread + unplaced,
    voiceVotes: read.voiceVotes,
  };
}

const MINUTES_ITEM_HEADING_RE =
  /^\s*(?:(?:Item|Agenda Item|Consent Item|Docket|File|Council File)\s+(?:No\.?\s*)?([A-Z0-9][A-Z0-9.-]{0,16})|([IVX]{1,5}\.[A-Z0-9]+|[A-Z]\.\d+(?:\.[a-z0-9]+)?|\d{1,3}\.[A-Z0-9]+|\d{1,3}\.))\s+(.{4,300})$/i;
const MATTER_FILE_TOKEN_RE = /\b([A-Z]{1,4}-?\d{2,4}-\d{2,6}|\d{2,4}-\d{3,6})\b/;

/**
 * Parses compiled plain-text or PDF minutes (for PrimeGov portals such as Oklahoma City or
 * Los Angeles whose minutes/journal are published as compiled PDFs rather than structured HTML
 * tables), extracting roster lines, agenda items, and every individual member vote.
 */
export function parsePrimegovMinutesText(
  text: string,
  meeting: DocumentMeeting,
  sourceUrl: string,
): PlatformDocumentRead {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\f/g, '\n');
  const lines = normalized.split('\n');
  const headerLines: string[] = [];
  const headings: { pos: number; item: PlatformAgendaItem }[] = [];
  let offset = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const trimmed = clean(rawLine);
    if (i < 60 && trimmed !== '') {
      headerLines.push(trimmed);
    }
    const headingMatch = MINUTES_ITEM_HEADING_RE.exec(rawLine);
    if (headingMatch !== null) {
      const number = keptText(headingMatch[1] ?? headingMatch[2] ?? null);
      const rawTitle = headingMatch[3] ?? '';
      const matterFile = MATTER_FILE_TOKEN_RE.exec(rawTitle)?.[1] ?? null;
      const title = keptText(rawTitle);
      if (number !== null || title !== null) {
        const itemId = platformDigits(
          'primegov',
          `${meeting.client}:${meeting.id}:pdf-item:${String(headings.length + 1)}`,
        );
        headings.push({
          pos: offset,
          item: { itemId, number, matterFile, title },
        });
      }
    }
    offset += rawLine.length + 1;
  }

  const extracted = parseRollCallsFromText(normalized);
  const calls: { item: PlatformAgendaItem; motion: Motion; rows: readonly TallyRow[] }[] = [];
  let unread = 0;
  const fallbackItems: PlatformAgendaItem[] = [];

  for (let idx = 0; idx < extracted.length; idx += 1) {
    const rc = extracted[idx];
    if (rc === undefined) continue;
    if (tallyCountAgrees(rc) === false) {
      unread += 1;
      continue;
    }
    let item: PlatformAgendaItem | null = null;
    for (let h = headings.length - 1; h >= 0; h -= 1) {
      const candidate = headings[h];
      if (candidate !== undefined && candidate.pos <= rc.pos) {
        item = candidate.item;
        break;
      }
    }
    const before = normalized.slice(Math.max(0, rc.pos - 350), rc.pos);
    const contextLines = before
      .split('\n')
      .map((l) => clean(l))
      .filter((l) => l !== '');
    const motionLine =
      [...contextLines]
        .reverse()
        .find((l) =>
          /\b(?:motion|moved|carried|passed|failed|adopted|approved|defeated)\b/i.test(l),
        ) ??
      contextLines.at(-1) ??
      '';
    if (item === null) {
      const fallbackItem: PlatformAgendaItem = {
        itemId: platformDigits('primegov', `${meeting.client}:${meeting.id}:rc:${String(idx + 1)}`),
        number: String(idx + 1),
        matterFile: MATTER_FILE_TOKEN_RE.exec(before)?.[1] ?? null,
        title: keptText(contextLines.at(-2) ?? contextLines.at(-1) ?? null),
      };
      fallbackItems.push(fallbackItem);
      item = fallbackItem;
    }
    calls.push({
      item,
      motion: {
        actionName: movedAction(motionLine) ?? keptText(motionLine),
        ...outcome(motionLine),
      },
      rows: printedRollToTallyRows(rc),
    });
  }

  const read = rollCalls(meeting, calls);
  const agendaItems = headings.length > 0 ? headings.map((h) => h.item) : fallbackItems;
  return {
    platform: 'primegov',
    sourceUrl,
    date: writtenDate(headerLines.join(' ')),
    title: keptText(headerLines[0] ?? null),
    published: clean(normalized) !== '',
    roster: dedupeRoster(headerLines.map((line) => rosterLine(line, sourceUrl))),
    agendaItems,
    items: read.items,
    votes: read.votes,
    texts: [],
    unread: read.unread + unread,
    voiceVotes: read.voiceVotes,
  };
}

const ATTENDANCE_MEMBERS = /^(?:(?:council\s*)?members?\s+)?(?:present|absent|regrets|excused)\b/i;
const ATTENDANCE_STAFF = /\b(?:also|staff|others?)\b/i;

/** The members of an eScribe minutes header's attendance list (present, absent, regrets). */
function escribeAttendance($: CheerioAPI, sourceUrl: string): RosterMember[] {
  const members: (RosterMember | null)[] = [];
  for (const label of $('.AgendaHeaderAttendance .Label').toArray()) {
    const name = clean($(label).text());
    if (!ATTENDANCE_MEMBERS.test(name) || ATTENDANCE_STAFF.test(name)) continue;
    const value = $(label).nextAll('.Value').first();
    const entries = value
      .find('li')
      .toArray()
      .map((li) => clean($(li).text()));
    const lines = entries.length > 0 ? entries : [clean(value.text())];
    for (const line of lines) {
      for (const piece of tallyNames(line) ?? []) {
        const titled = TITLE_NAME.exec(piece);
        members.push(
          titled === null
            ? member(piece, null, null, piece, sourceUrl)
            : member(titled[2] ?? '', titled[1] ?? null, null, piece, sourceUrl),
        );
      }
    }
  }
  return dedupeRoster(members);
}

/**
 * An eScribe meeting page (`Meeting.aspx?Id=<guid>&Agenda=Agenda|PostMinutes`): the meeting's date
 * and title, the members its attendance list names, its agenda items (sub-items included) and each
 * recorded motion's voters (`Yeas: (14)` with the names beside it) with the motion's text and
 * result. A page whose document is not posted gives `published: false` and nothing else.
 */
export function parseEscribeMeeting(
  html: string,
  meeting: DocumentMeeting,
  sourceUrl: string,
): PlatformDocumentRead {
  const $ = load(html);
  $('script, style, noscript, .modal, #VoteContainerTemplate').remove();
  breakLines($);
  const stamp = clean($('.AgendaMeetingTimeStart time').first().attr('datetime'));
  const stated = /^(\d{4}-\d{2}-\d{2})/.exec(stamp)?.[1] ?? null;
  const date = stated !== null && validDate(stated) ? stated : null;
  const title = keptText($('.AgendaHeaderTitle').first().text());
  const agendaItems: PlatformAgendaItem[] = [];
  const texts: LocalMatterText[] = [];
  const calls: { item: PlatformAgendaItem; motion: Motion; rows: readonly TallyRow[] }[] = [];
  let unread = 0;
  for (const node of $('.AgendaItem').toArray()) {
    const classes = ($(node).attr('class') ?? '').split(/\s+/);
    const raw = classes
      .find((name) => /^AgendaItem\d{1,9}$/.test(name))
      ?.slice('AgendaItem'.length);
    if (raw === undefined) continue;
    const own = (selector: string) =>
      $(node)
        .find(selector)
        .filter((_, found) => $(found).closest('.AgendaItem').get(0) === node);
    const item: PlatformAgendaItem = {
      itemId: platformDigits('escribe', `${meeting.client}:${meeting.id}:${raw}`),
      number: keptText(own('.AgendaItemCounter').first().text()),
      matterFile: null,
      title: keptText(own('.AgendaItemTitle').first().text()),
    };
    agendaItems.push(item);
    const description = keptText(own('.AgendaItemDescription').first().text());
    let hasVote = false;
    for (const motionNode of own('.AgendaItemMotion').toArray()) {
      const motion = $(motionNode);
      const rows: TallyRow[] = [];
      let readable = true;
      for (const tr of motion.find('table.MotionVoters tr').toArray()) {
        const labelText = clean($(tr).children('.VoterVote').text());
        const namesText = $(tr).children('.VotesUsers').text();
        if (labelText === '' && clean(namesText) === '') continue;
        const label = TALLY_LABEL.exec(labelText);
        const names = tallyNames(namesText);
        if (label === null || names === null) {
          readable = false;
          break;
        }
        rows.push({
          label: labelText,
          count: label[2] === undefined ? null : Number(label[2]),
          names,
        });
      }
      const result = clean(motion.find('.MotionResult').first().text());
      if (!readable) {
        unread += 1;
        continue;
      }
      if (rows.length === 0) {
        const proseText = [
          clean(motion.find('.MotionText').first().text()),
          clean(motion.find('.PostMotionText').first().text()),
          result,
        ]
          .filter((part) => part !== '')
          .join('\n');
        const proseRolls = parseRollCallsFromText(proseText);
        if (proseRolls.length > 0) {
          for (const rc of proseRolls) {
            if (tallyCountAgrees(rc) === false) {
              unread += 1;
              continue;
            }
            hasVote = true;
            calls.push({
              item,
              motion: {
                actionName: keptText(motion.find('.MotionText').first().text()),
                ...outcome(result !== '' ? result : proseText),
              },
              rows: printedRollToTallyRows(rc),
            });
          }
          continue;
        }
        if (result !== '')
          calls.push({ item, motion: { actionName: null, ...outcome(result) }, rows: [] });
        continue;
      }
      hasVote = true;
      calls.push({
        item,
        motion: {
          actionName: keptText(motion.find('.MotionText').first().text()),
          ...outcome(result),
        },
        rows,
      });
    }
    if (!hasVote) {
      const minutesProse = own('.AgendaItemMinutes')
        .toArray()
        .map((el) => $(el).text())
        .join('\n');
      if (clean(minutesProse) !== '') {
        for (const rc of parseRollCallsFromText(minutesProse)) {
          if (tallyCountAgrees(rc) === false) {
            unread += 1;
            continue;
          }
          hasVote = true;
          const before = minutesProse.slice(Math.max(0, rc.pos - 250), rc.pos);
          const motionLine = clean(before.split('\n').at(-1) ?? '');
          calls.push({
            item,
            motion: {
              actionName: movedAction(motionLine) ?? keptText(motionLine),
              ...outcome(before),
            },
            rows: printedRollToTallyRows(rc),
          });
        }
      }
    }
    if (hasVote) {
      texts.push({ matterId: item.itemId, version: null, text: description, sourceUrl });
    }
  }
  const read = rollCalls(meeting, calls);
  const sourceTexts = texts.filter((text) =>
    read.items.some((entry) => entry.matterId === text.matterId),
  );
  return {
    platform: 'escribe',
    sourceUrl,
    date,
    title,
    published: $('.AgendaItems').length > 0 || agendaItems.length > 0,
    roster: escribeAttendance($, sourceUrl),
    agendaItems,
    items: read.items,
    votes: read.votes,
    texts: sourceTexts,
    unread: unread + read.unread,
    voiceVotes: read.voiceVotes,
  };
}

// --- requests ---

/**
 * One GET of an HTML page of `platform` through the fetcher in the platform's class (`state` gives
 * a `crawl` request its business hours). Anything but a body throws `LocalSourceError`.
 */
export async function fetchPlatformHtml(
  ctx: RunContext,
  url: string,
  platform: MeetingPlatform,
  state: string,
): Promise<string> {
  const host = new URL(url).hostname;
  const result = await ctx.fetcher.fetch({
    url,
    class: PLATFORM_FETCH_CLASS[platform],
    maxBytes: PLATFORM_PAGE_MAX_BYTES,
    state,
    headers: { Accept: 'text/html' },
  });
  switch (result.kind) {
    case 'ok':
      break;
    case 'error':
      throw new LocalSourceError(host, result.status, result.reason);
    case 'not_modified':
      throw new LocalSourceError(host, 304, 'not_modified');
    case 'challenge':
      throw new LocalSourceError(host, result.status, 'challenge');
    case 'disallowed':
      throw new LocalSourceError(host, null, result.reason);
    default:
      return assertNever(result);
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new LocalSourceError(host, result.status, 'not_cached');
  }
  return Buffer.from(bytes).toString('utf8');
}

function documentMeeting(meeting: PlatformMeeting): DocumentMeeting {
  return {
    platform: meeting.platform,
    client: meeting.client,
    id: meeting.id,
    date: meeting.date,
    bodyId: meeting.bodyId,
    url: meeting.url,
  };
}

/**
 * A PrimeGov meeting's document: its HTML minutes when listed, else its compiled PDF minutes
 * when `includePdf` is true, else its HTML agenda (members and items, no votes); null when none
 * is available.
 */
export async function readPrimegovMeeting(
  ctx: RunContext,
  meeting: PlatformMeeting,
  state: string,
  opts: { readonly includePdf?: boolean } = {},
): Promise<PlatformDocumentRead | null> {
  if (meeting.platform !== 'primegov') {
    throw new PlatformRequestError('not a PrimeGov meeting');
  }
  const html = meeting.documents.filter((document) => document.format === 'html');
  const htmlMinutes = html.find((document) => document.kind === 'minutes');
  if (htmlMinutes !== undefined) {
    const page = await fetchPlatformHtml(ctx, htmlMinutes.url, 'primegov', state);
    return parsePrimegovDocument(page, documentMeeting(meeting), htmlMinutes.url);
  }
  if (opts.includePdf === true) {
    const pdfMinutes = meeting.documents.find(
      (document) => document.format === 'pdf' && document.kind === 'minutes',
    );
    if (pdfMinutes !== undefined) {
      const host = new URL(pdfMinutes.url).hostname;
      const fetched = await ctx.fetcher.fetch({
        url: pdfMinutes.url,
        class: PLATFORM_FETCH_CLASS.primegov,
        maxBytes: PLATFORM_PAGE_MAX_BYTES,
        state,
        headers: { Accept: 'application/pdf' },
      });
      if (fetched.kind !== 'ok') {
        throw new LocalSourceError(
          host,
          fetched.kind === 'error' || fetched.kind === 'challenge' ? fetched.status : null,
          fetched.kind === 'not_modified'
            ? 'not_modified'
            : fetched.kind === 'challenge'
              ? 'challenge'
              : fetched.reason,
        );
      }
      const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
      if (bytes === null) {
        throw new LocalSourceError(host, fetched.status, 'not_cached');
      }
      const pdf = await extractPdfText(bytes, pdfMinutes.url);
      return parsePrimegovMinutesText(pdf.text, documentMeeting(meeting), pdfMinutes.url);
    }
  }
  const htmlAgenda = html.find((document) => document.kind === 'agenda');
  if (htmlAgenda === undefined) return null;
  const page = await fetchPlatformHtml(ctx, htmlAgenda.url, 'primegov', state);
  return parsePrimegovDocument(page, documentMeeting(meeting), htmlAgenda.url);
}

const EscribeCalendarEntrySchema = z.object({
  ID: z.string().regex(GUID),
  MeetingName: z.string().nullish(),
  MeetingType: z.string().nullish(),
  StartDate: z.string().nullish(),
  HasAgenda: z.boolean().nullish(),
  HasMinutes: z.boolean().nullish(),
  MeetingCancelled: z.boolean().nullish(),
});

/**
 * Parses the JSON response from eScribe's `MeetingsCalendarView.aspx/GetCalendarMeetings` endpoint.
 * Always links HTML `PostMinutes` / `Agenda` pages (never PDF downloads, which trigger bot checks).
 */
export function parseEscribeCalendarMeetings(json: unknown, client: string): PlatformMeeting[] {
  const host = escribeHost(client);
  const rawList = Array.isArray(json)
    ? json
    : typeof json === 'object' &&
        json !== null &&
        Array.isArray((json as Record<string, unknown>)['d'])
      ? ((json as Record<string, unknown>)['d'] as unknown[])
      : null;
  if (rawList === null) {
    throw new LocalSourceError(host, 200, 'invalid_shape');
  }
  const out: PlatformMeeting[] = [];
  const seen = new Set<string>();
  for (const raw of rawList) {
    const parsed = EscribeCalendarEntrySchema.safeParse(raw);
    if (!parsed.success) continue;
    const id = parsed.data.ID.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    const startRaw = clean(parsed.data.StartDate);
    const isoDate =
      /^(\d{4}-\d{2}-\d{2})/.exec(startRaw)?.[1] ??
      (() => {
        const slash = /^(\d{4})\/(\d{2})\/(\d{2})/.exec(startRaw);
        return slash === null ? null : `${slash[1] ?? ''}-${slash[2] ?? ''}-${slash[3] ?? ''}`;
      })() ??
      writtenDate(startRaw);
    if (isoDate === null || !validDate(isoDate)) continue;
    const title = keptText(parsed.data.MeetingName ?? parsed.data.MeetingType);
    const bodyName = keptText(parsed.data.MeetingType) ?? bodyOfTitle(title);
    const documents: PlatformDocument[] = [];
    if (parsed.data.HasAgenda !== false) {
      documents.push({
        kind: 'agenda',
        name: 'Agenda',
        format: 'html',
        url: escribeMeetingUrl(client, id, 'agenda'),
      });
    }
    if (parsed.data.HasMinutes !== false) {
      documents.push({
        kind: 'minutes',
        name: 'PostMinutes',
        format: 'html',
        url: escribeMeetingUrl(client, id, 'minutes'),
      });
    }
    out.push({
      platform: 'escribe',
      client,
      id,
      eventId: platformDigits('escribe', id),
      date: isoDate,
      time: writtenTime(startRaw),
      title,
      bodyName,
      bodyId: bodyName === null ? null : platformDigits('escribe', `body:${bodyName}`),
      cancelled: parsed.data.MeetingCancelled === true || /cancel/i.test(title ?? ''),
      documents,
      url: escribeMeetingPage(client, id),
    });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * Fetches eScribe meetings for a date range via POST `/MeetingsCalendarView.aspx/GetCalendarMeetings`.
 */
export async function escribeCalendarMeetings(
  ctx: RunContext,
  client: string,
  range: { readonly startDate: string; readonly endDate: string },
  state: string,
): Promise<PlatformMeeting[]> {
  if (!validDate(range.startDate) || !validDate(range.endDate)) {
    throw new PlatformRequestError('eScribe calendar dates must be YYYY-MM-DD');
  }
  const host = escribeHost(client);
  const url = `https://${host}/MeetingsCalendarView.aspx/GetCalendarMeetings`;
  const payload = Buffer.from(
    JSON.stringify({ calendarStartDate: range.startDate, calendarEndDate: range.endDate }),
    'utf8',
  );
  const fetched = await ctx.fetcher.fetch({
    url,
    class: PLATFORM_FETCH_CLASS.escribe,
    method: 'POST',
    body: payload,
    state,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'application/json',
    },
  });
  if (fetched.kind !== 'ok') {
    throw new LocalSourceError(
      host,
      fetched.kind === 'error' || fetched.kind === 'challenge' ? fetched.status : null,
      fetched.kind === 'not_modified'
        ? 'not_modified'
        : fetched.kind === 'challenge'
          ? 'challenge'
          : fetched.reason,
    );
  }
  const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
  if (bytes === null) {
    throw new LocalSourceError(host, fetched.status, 'not_cached');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new LocalSourceError(host, fetched.status, 'invalid_json');
  }
  return parseEscribeCalendarMeetings(parsed, client);
}

/** Snapshot of member votes and roll-call items produced by PrimeGov or eScribe. */
export type PlatformVotesSnapshot = {
  readonly items: readonly LocalItem[];
  readonly votes: readonly LocalVoteRow[];
  readonly texts: readonly LocalMatterText[];
  readonly sourceItems: readonly LocalSourceItemRow[];
  readonly sourceVotes: readonly LocalSourceVoteRow[];
  readonly contentSha256: string;
  readonly cursor: {
    readonly newestMeetingDate: string | null;
    readonly seenMeetingIds: readonly string[];
  };
};

export type PlatformVotesReadResult =
  | { readonly kind: 'ok'; readonly snapshot: PlatformVotesSnapshot; readonly meetingsRead: number }
  | { readonly kind: 'unchanged'; readonly snapshot: PlatformVotesSnapshot }
  | {
      readonly kind: 'failed' | 'refused';
      readonly reason: string;
      readonly snapshot: PlatformVotesSnapshot;
    };

export type PlatformVotesTarget = {
  readonly platform: MeetingPlatform;
  readonly client: string;
  readonly state: string;
  readonly clientSlug: string;
  readonly year?: number;
  readonly dateRange?: { readonly startDate: string; readonly endDate: string };
  readonly bodyPattern?: RegExp;
  readonly includePdf?: boolean;
};

const EMPTY_PLATFORM_VOTES: PlatformVotesSnapshot = Object.freeze({
  items: [],
  votes: [],
  texts: [],
  sourceItems: [],
  sourceVotes: [],
  contentSha256: createHash('sha256').update('').digest('hex'),
  cursor: { newestMeetingDate: null, seenMeetingIds: [] },
});

function toCanonicalSourceRows(
  clientSlug: string,
  items: readonly LocalItem[],
  votes: readonly LocalVoteRow[],
  fetchedAt: string,
): { sourceItems: LocalSourceItemRow[]; sourceVotes: LocalSourceVoteRow[] } {
  const sourceItems = items.map((item) =>
    LocalSourceItemRowSchema.parse({
      client: clientSlug,
      source: 'socrata',
      item_id: item.itemId,
      event_id: item.eventId,
      event_date: item.eventDate,
      body_id: item.bodyId,
      action_name: item.actionName,
      passed: item.passed,
      result_text: item.resultText,
      matter_id: item.matterId,
      matter_file: item.matterFile,
      matter_title: item.matterTitle,
      matter_version: item.matterVersion,
      agenda_number: item.agendaNumber,
      event_url: item.eventUrl,
      last_modified: item.lastModified,
      fetched_at: fetchedAt,
    }),
  );
  const sourceVotes = votes.map((vote) =>
    LocalSourceVoteRowSchema.parse({
      client: clientSlug,
      item_id: vote.itemId,
      person_id: vote.personId,
      person_name: vote.personName,
      value: vote.value,
    }),
  );
  return { sourceItems, sourceVotes };
}

/**
 * Reads governing-body roll calls and individual member votes from a PrimeGov or eScribe portal
 * with change detection (`contentSha256` and meeting-id cursor) and last-good preservation on error.
 */
export async function readPlatformVotes(
  ctx: RunContext,
  target: PlatformVotesTarget,
  previous: PlatformVotesSnapshot = EMPTY_PLATFORM_VOTES,
): Promise<PlatformVotesReadResult> {
  let meetings: PlatformMeeting[];
  try {
    if (target.platform === 'primegov') {
      const year = target.year ?? Number(ctx.today.slice(0, 4));
      meetings = await primegovMeetings(ctx, target.client, { year });
    } else if (target.dateRange !== undefined) {
      meetings = await escribeCalendarMeetings(ctx, target.client, target.dateRange, target.state);
    } else {
      meetings = await escribeMeetingList(ctx, target.client, target.state);
    }
  } catch (error) {
    if (error instanceof LocalSourceError) {
      const refused =
        error.status === 403 ||
        error.reason === 'challenge' ||
        error.reason === 'blocked_host' ||
        error.reason === 'local_only';
      return { kind: refused ? 'refused' : 'failed', reason: error.reason, snapshot: previous };
    }
    throw error;
  }

  const governing = meetings.filter((m) => {
    if (m.cancelled) return false;
    if (!isGoverningMeetingBody(m.bodyName)) return false;
    if (
      target.bodyPattern !== undefined &&
      (m.bodyName === null || !target.bodyPattern.test(m.bodyName))
    ) {
      return false;
    }
    return true;
  });

  const knownIds = new Set(previous.cursor.seenMeetingIds);
  const freshMeetings = governing.filter((m) => !knownIds.has(m.id));
  if (freshMeetings.length === 0 && previous.items.length > 0) {
    return { kind: 'unchanged', snapshot: previous };
  }

  const newItems: LocalItem[] = [];
  const newVotes: LocalVoteRow[] = [];
  const newTexts: LocalMatterText[] = [];
  const seenIds = new Set(knownIds);
  let meetingsRead = 0;

  for (const meeting of freshMeetings) {
    try {
      const doc =
        target.platform === 'primegov'
          ? await readPrimegovMeeting(ctx, meeting, target.state, {
              includePdf: target.includePdf ?? true,
            })
          : await readEscribeMeeting(ctx, meeting, 'minutes', target.state);
      if (doc !== null && doc.published) {
        newItems.push(...doc.items);
        newVotes.push(...doc.votes);
        newTexts.push(...doc.texts);
        seenIds.add(meeting.id);
        meetingsRead += 1;
      }
    } catch (error) {
      if (error instanceof LocalSourceError) {
        const refused =
          error.status === 403 || error.reason === 'challenge' || error.reason === 'blocked_host';
        return { kind: refused ? 'refused' : 'failed', reason: error.reason, snapshot: previous };
      }
      throw error;
    }
  }

  const mergedItemsMap = new Map<string, LocalItem>();
  for (const item of [...previous.items, ...newItems]) {
    mergedItemsMap.set(item.itemId, item);
  }
  const items = [...mergedItemsMap.values()];
  const freshItemIds = new Set(newItems.map((i) => i.itemId));
  const votes = [...previous.votes.filter((v) => !freshItemIds.has(v.itemId)), ...newVotes];
  const mergedTextsMap = new Map<string, LocalMatterText>();
  for (const text of [...previous.texts, ...newTexts]) {
    mergedTextsMap.set(`${text.matterId}|${text.version ?? ''}`, text);
  }
  const texts = [...mergedTextsMap.values()];

  const contentSha256 = createHash('sha256').update(JSON.stringify({ items, votes })).digest('hex');

  if (contentSha256 === previous.contentSha256 && previous.items.length > 0) {
    return { kind: 'unchanged', snapshot: previous };
  }

  const newestMeetingDate =
    governing
      .map((m) => m.date)
      .sort()
      .at(-1) ?? previous.cursor.newestMeetingDate;
  const fetchedAt = ctx.now.toISOString();
  const { sourceItems, sourceVotes } = toCanonicalSourceRows(
    target.clientSlug,
    items,
    votes,
    fetchedAt,
  );

  return {
    kind: 'ok',
    meetingsRead,
    snapshot: {
      items,
      votes,
      texts,
      sourceItems,
      sourceVotes,
      contentSha256,
      cursor: {
        newestMeetingDate,
        seenMeetingIds: [...seenIds].sort(),
      },
    },
  };
}

/** An eScribe meeting's agenda or minutes page, read and parsed. */
export async function readEscribeMeeting(
  ctx: RunContext,
  meeting: PlatformMeeting,
  kind: EscribeDocumentKind,
  state: string,
): Promise<PlatformDocumentRead> {
  if (meeting.platform !== 'escribe') {
    throw new PlatformRequestError('not an eScribe meeting');
  }
  const url = escribeMeetingUrl(meeting.client, meeting.id, kind);
  const page = await fetchPlatformHtml(ctx, url, 'escribe', state);
  return parseEscribeMeeting(page, documentMeeting(meeting), url);
}

/** A document's roll calls as the records-local readers take a meeting's content. */
export function eventContent(read: PlatformDocumentRead): {
  items: LocalItem[];
  votes: LocalVoteRow[];
  texts: LocalMatterText[];
} {
  return { items: [...read.items], votes: [...read.votes], texts: [...read.texts] };
}

const ROSTER_HONORIFIC_RE =
  /^(?:Hon\.?|Honorable|Dr\.?|Rev\.?|Prof\.?|Mr\.?|Mrs\.?|Ms\.?|Miss)\s+/iu;
const ROSTER_CREDENTIAL_RE =
  /(?:,?\s+(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|CPA|MBA|MPA|PE|P\.E\.))+$/iu;

const STAFF_OR_NON_VOTING_ROSTER_RE =
  /\b(?:clerk|manager|administrator|attorney|counsel|solicitor|assistant|aide|liaison|alternate|staff|recording\s+secretary|executive\s+director|director\s+of|coordinator|specialist|analyst|engineer|planner|inspector|chief|superintendent|interim|acting|former|past|retired|emerit(?:us|a)|vacan(?:t|cy)|unfilled|open\s+seat|student|youth|junior|ex[- ]?officio|non[- ]?voting|appointed|advisory|intern|volunteer)\b|\bdeputy\s+(?!mayor\b|reeve\b)\w+/iu;

const NON_GOVERNING_BODY_RE =
  /\b(?:code\s+enforcement|review\s+board|design\s+review|architectural\s+review|planning\s+(?:commission|board)|zoning\s+(?:board|commission)|board\s+of\s+(?:appeals|adjustment|zoning)|advisory\s+(?:board|commission|committee|council)|parks?\s+(?:and\s+recreation\s+)?(?:board|commission|committee)|library\s+(?:board|commission)|historic(?:al)?\s+(?:preservation\s+)?(?:board|commission)|arts?\s+(?:board|commission)|ethics\s+(?:board|commission)|housing\s+(?:authority|commission)|human\s+(?:rights|relations)|civil\s+service|pension\s+board|retirement\s+board|airport\s+(?:board|commission)|youth\s+(?:council|commission|board)|audit\s+committee|finance\s+committee|budget\s+committee|standing\s+committee)\b/iu;

const GOVERNING_BODY_MEETING_RE =
  /\b(?:(?:city|town|village|borough|county|common|municipal|metro(?:politan)?|parish)\s+(?:council|commission|board|legislature|assembly)|mayor\s*(?:&|and|\/)\s*(?:city\s+|town\s+|village\s+)?council|board\s+of\s+(?:commissioners|supervisors|trustees|directors|education|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|legislators|freeholders)|county\s+(?:commissioners|supervisors)|school\s+(?:board|committee)|select\s?board|township\s+(?:board|committee)|village\s+board|town\s+board|commissioners'?\s+court|fiscal\s+court|police\s+jury)\b/iu;

const PlatformHostsSchema = z.object({
  primegov: z.array(z.string().regex(CLIENT)),
  escribe: z.array(z.string().regex(CLIENT)),
});

/** Loads the verified PrimeGov and eScribe portal client lists from `data/primegov-escribe-hosts.json`. */
export async function loadPlatformClients(): Promise<{
  readonly primegov: readonly string[];
  readonly escribe: readonly string[];
}> {
  const raw = await readFile(join(dataDir(), 'primegov-escribe-hosts.json'), 'utf8');
  return PlatformHostsSchema.parse(JSON.parse(raw));
}

/** True when a label names staff, a non-voting/ex-officio member, an appointee, or a vacancy. */
export function isStaffOrNonVotingLabel(text: string): boolean {
  return STAFF_OR_NON_VOTING_ROSTER_RE.test(clean(text));
}

/** True when a meeting body name identifies an elected governing body rather than an advisory/review board. */
export function isGoverningMeetingBody(bodyName: string | null): boolean {
  if (bodyName === null) return false;
  const text = clean(bodyName);
  if (text === '' || NON_GOVERNING_BODY_RE.test(text)) return false;
  return GOVERNING_BODY_MEETING_RE.test(text);
}

/** Normalizes a roster member's name by stripping honorifics and credentials and re-parsing. */
export function normalizeRosterHolderName(name: HolderName): HolderName | null {
  const cleaned = clean(name.full)
    .replace(ROSTER_HONORIFIC_RE, '')
    .replace(ROSTER_CREDENTIAL_RE, '')
    .trim();
  if (cleaned === '' || looksPersonal(cleaned) || isStaffOrNonVotingLabel(cleaned)) {
    return null;
  }
  const reparsed = holderName(cleaned);
  if (reparsed === null || reparsed.first === null || reparsed.last === null) return null;
  if (hasUnsafeComma(cleaned, reparsed)) return null;
  return reparsed;
}

/**
 * The members a document names as directory rows of `unit`: the mayor as the office `Mayor`,
 * every other member on `bodyName` with the seat and role as written. Names are normalized,
 * staff/non-voting/appointed/vacant entries and non-governing bodies are rejected, and rows that
 * carry contact data are dropped.
 */
export function rosterRows(
  read: Pick<PlatformDocumentRead, 'platform' | 'roster'>,
  opts: {
    readonly unit: DirectoryUnit;
    readonly bodyName: string;
    readonly readOn: string;
    readonly asOf?: string | null | undefined;
    readonly seatCount?: number | null | undefined;
  },
): { readonly rows: DirectoryRow[]; readonly droppedContact: number } {
  const cleanBodyName = clean(opts.bodyName);
  if (cleanBodyName === '' || NON_GOVERNING_BODY_RE.test(cleanBodyName)) {
    return { rows: [], droppedContact: 0 };
  }

  const seen = new Set<string>();
  const mayorRows: DirectoryRow[] = [];
  const bodyRows: DirectoryRow[] = [];
  let droppedContact = 0;

  for (const entry of read.roster) {
    if (
      looksPersonal(entry.quote) ||
      looksPersonal(entry.name.full) ||
      (entry.title !== null && looksPersonal(entry.title)) ||
      (entry.role !== null && looksPersonal(entry.role)) ||
      (entry.seat !== null && looksPersonal(entry.seat))
    ) {
      droppedContact += 1;
      continue;
    }

    if (
      (entry.title !== null && isStaffOrNonVotingLabel(entry.title)) ||
      (entry.role !== null && isStaffOrNonVotingLabel(entry.role)) ||
      (entry.seat !== null && isStaffOrNonVotingLabel(entry.seat)) ||
      isStaffOrNonVotingLabel(entry.quote)
    ) {
      continue;
    }

    const normalizedName = normalizeRosterHolderName(entry.name);
    if (normalizedName === null) continue;

    const mayor = entry.title !== null && /^mayor$/i.test(clean(entry.title));
    const dedupKey = `${normalizedName.full.toLowerCase()}|${mayor ? 'mayor' : 'body'}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const row = directoryRow({
      directory: read.platform,
      unit: opts.unit,
      officeTitle: mayor ? 'Mayor' : null,
      bodyName: mayor ? null : cleanBodyName,
      seat: entry.seat === null ? null : clean(entry.seat),
      holder: normalizedName,
      role: entry.role === null ? null : clean(entry.role),
      sourceUrl: entry.sourceUrl,
      quote: clean(entry.quote),
      readOn: opts.readOn,
      asOf: opts.asOf ?? null,
    });
    if (mayor) {
      mayorRows.push(row);
    } else {
      bodyRows.push(row);
    }
  }

  const cleanedMayors = cleanRows(mayorRows);
  const cleanedBody = cleanRows(bodyRows);
  droppedContact += cleanedMayors.droppedContact + cleanedBody.droppedContact;

  const knownSeatCount =
    opts.seatCount !== undefined && opts.seatCount !== null && opts.seatCount > 0
      ? opts.seatCount
      : null;
  const finalBodyRows =
    knownSeatCount !== null && cleanedBody.rows.length > knownSeatCount ? [] : cleanedBody.rows;

  return {
    rows: [...cleanedMayors.rows, ...finalBodyRows],
    droppedContact,
  };
}

function daysBetween(olderIso: string, newerIso: string): number | null {
  if (!validDate(olderIso) || !validDate(newerIso)) return null;
  const older = Date.parse(`${olderIso}T00:00:00.000Z`);
  const newer = Date.parse(`${newerIso}T00:00:00.000Z`);
  return Math.floor((newer - older) / 86_400_000);
}

/**
 * Selects the newest non-cancelled governing-body meeting with a readable HTML document (preferring
 * HTML minutes over HTML agendas) within `maxAgeDays` of `readOn`.
 */
export function selectNewestRosterMeeting(
  meetings: readonly PlatformMeeting[],
  opts: {
    readonly bodyPattern?: RegExp | undefined;
    readonly maxAgeDays?: number | undefined;
    readonly readOn?: string | undefined;
  } = {},
): PlatformMeeting | null {
  const maxAgeDays = opts.maxAgeDays ?? 365;
  const eligible = meetings.filter((meeting) => {
    if (meeting.cancelled) return false;
    if (!isGoverningMeetingBody(meeting.bodyName)) return false;
    if (
      opts.bodyPattern !== undefined &&
      (meeting.bodyName === null || !opts.bodyPattern.test(meeting.bodyName))
    ) {
      return false;
    }
    if (opts.readOn !== undefined) {
      const age = daysBetween(meeting.date, opts.readOn);
      if (age === null || age > maxAgeDays) return false;
    }
    return meeting.documents.some(
      (doc) => doc.format === 'html' && (doc.kind === 'minutes' || doc.kind === 'agenda'),
    );
  });

  if (eligible.length === 0) return null;

  const hasHtmlMinutes = (meeting: PlatformMeeting): boolean =>
    meeting.documents.some((doc) => doc.format === 'html' && doc.kind === 'minutes');

  const sorted = [...eligible].sort((a, b) => {
    const minDiff = Number(hasHtmlMinutes(b)) - Number(hasHtmlMinutes(a));
    if (minDiff !== 0) return minDiff;
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return sorted[0] ?? null;
}

export type PlatformRosterTarget = {
  readonly platform: MeetingPlatform;
  readonly client: string;
  readonly unit: DirectoryUnit;
  readonly bodyName?: string;
  readonly bodyPattern?: RegExp;
  /** Archive year for PrimeGov (`ListArchivedMeetings?year=<yyyy>`); defaults to current year from `ctx.today`. */
  readonly year?: number;
  readonly maxAgeDays?: number;
  readonly seatCount?: number | null;
};

/**
 * Stage-ready helper: reads the newest governing-body minutes (or agenda fallback) from a PrimeGov
 * or eScribe portal client and returns normalized, contact-stripped `DirectoryRow` entries.
 */
export async function readPlatformRoster(
  ctx: RunContext,
  target: PlatformRosterTarget,
): Promise<DirectoryRead> {
  const directory = target.platform;
  const host = platformHost(target.platform, target.client);
  const startUrl = `https://${host}/`;

  let meetings: PlatformMeeting[];
  try {
    if (target.platform === 'primegov') {
      const year = target.year ?? Number(ctx.today.slice(0, 4));
      meetings = await primegovMeetings(ctx, target.client, { year });
    } else {
      meetings = await escribeMeetingList(ctx, target.client, target.unit.state);
    }
  } catch (error) {
    if (error instanceof LocalSourceError) {
      if (error.reason === 'daily_cap' || error.reason === 'retry_later') {
        return { kind: 'deferred', directory };
      }
      if (
        error.status === 403 ||
        error.reason === 'challenge' ||
        error.reason === 'blocked_host' ||
        error.reason === 'local_only'
      ) {
        return { kind: 'refused', directory, url: startUrl, status: error.status };
      }
      return { kind: 'fetch_error', directory, url: startUrl };
    }
    throw error;
  }

  const chosen = selectNewestRosterMeeting(meetings, {
    bodyPattern: target.bodyPattern,
    maxAgeDays: target.maxAgeDays,
    readOn: ctx.today,
  });
  if (chosen === null) {
    return { kind: 'not_found', directory, url: startUrl };
  }

  let docRead: PlatformDocumentRead | null;
  try {
    if (target.platform === 'primegov') {
      docRead = await readPrimegovMeeting(ctx, chosen, target.unit.state);
    } else {
      const kind: EscribeDocumentKind = chosen.documents.some(
        (doc) => doc.format === 'html' && doc.kind === 'minutes',
      )
        ? 'minutes'
        : 'agenda';
      docRead = await readEscribeMeeting(ctx, chosen, kind, target.unit.state);
    }
  } catch (error) {
    if (error instanceof LocalSourceError) {
      if (error.reason === 'daily_cap' || error.reason === 'retry_later') {
        return { kind: 'deferred', directory };
      }
      if (
        error.status === 403 ||
        error.reason === 'challenge' ||
        error.reason === 'blocked_host' ||
        error.reason === 'local_only'
      ) {
        return { kind: 'refused', directory, url: chosen.url ?? startUrl, status: error.status };
      }
      return { kind: 'fetch_error', directory, url: chosen.url ?? startUrl };
    }
    throw error;
  }

  if (docRead === null || !docRead.published) {
    return { kind: 'format', directory, url: chosen.url ?? startUrl };
  }

  const resolvedBody = target.bodyName ?? chosen.bodyName ?? 'City Council';
  const result = rosterRows(docRead, {
    unit: target.unit,
    bodyName: resolvedBody,
    readOn: ctx.today,
    asOf: docRead.date ?? chosen.date,
    seatCount: target.seatCount,
  });

  if (result.rows.length === 0) {
    return { kind: 'format', directory, url: docRead.sourceUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: result.rows,
    counts: countsOf(result.rows, 2, result.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- discovery ---

/** A portal client found on a page, with the page it was found on. */
export type FoundClient = PlatformClient & { readonly foundOn: string };

/** The portal clients a page links to or embeds (`a[href]`, `iframe[src]`), each once. */
export function platformClientsIn(html: string, pageUrl: string): FoundClient[] {
  const $ = load(html);
  const found = new Map<string, FoundClient>();
  const consider = (raw: string | undefined) => {
    if (raw === undefined || raw.trim() === '') return;
    let url: string;
    try {
      url = new URL(raw.trim(), pageUrl).href;
    } catch {
      return;
    }
    const client = platformClientOf(url);
    if (client !== null && !found.has(client.host)) {
      found.set(client.host, { ...client, foundOn: pageUrl });
    }
  };
  for (const anchor of $('a[href]').toArray()) consider($(anchor).attr('href'));
  for (const frame of $('iframe[src]').toArray()) consider($(frame).attr('src'));
  return [...found.values()];
}

/** The portal clients a governing-body registry row names in its site or pages. */
export function platformClientsOfBody(body: {
  readonly site: string;
  readonly pages: readonly { readonly url: string }[];
}): FoundClient[] {
  const found = new Map<string, FoundClient>();
  for (const url of [body.site, ...body.pages.map((page) => page.url)]) {
    const client = platformClientOf(url);
    if (client !== null && !found.has(client.host))
      found.set(client.host, { ...client, foundOn: url });
  }
  return [...found.values()];
}

/** A unit's validated website to scan. */
export type UnitSite = { readonly unitKey: string; readonly url: string; readonly state: string };

/** What a scan of unit websites found. */
export type SiteScan = {
  readonly found: readonly (FoundClient & { readonly unitKey: string })[];
  /** Pages read. */
  readonly pages: number;
  /** Sites whose home page was refused, challenged or deferred, or failed. */
  readonly refused: readonly string[];
  readonly failed: readonly string[];
};

const MEETING_LINK = /agenda|minutes|meetings?\b|council|commission|board/i;

function sameSite(url: string, site: string): boolean {
  try {
    const a = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    const b = new URL(site).hostname.toLowerCase().replace(/^www\./, '');
    return a === b;
  } catch {
    return false;
  }
}

/**
 * Scans each unit's website for a PrimeGov or eScribe client: its home page and up to
 * `SCAN_FOLLOW_MAX` of its own links whose words name agendas, minutes or meetings (`crawl` class
 * in the unit's state). A site that names a client on its home page is not read further.
 */
export async function scanUnitWebsites(
  ctx: RunContext,
  sites: readonly UnitSite[],
): Promise<SiteScan> {
  const found: (FoundClient & { unitKey: string })[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let pages = 0;
  for (const site of sites) {
    const direct = platformClientOf(site.url);
    if (direct !== null) {
      found.push({ ...direct, foundOn: site.url, unitKey: site.unitKey });
      continue;
    }
    const home = await fetchBody(ctx, site.url, {
      class: 'crawl',
      maxBytes: SCAN_PAGE_MAX_BYTES,
      state: site.state,
    });
    if (home.kind !== 'ok') {
      (home.kind === 'fetch_error' ? failed : refused).push(site.url);
      continue;
    }
    pages += 1;
    const html = Buffer.from(home.bytes).toString('utf8');
    const onHome = platformClientsIn(html, home.finalUrl);
    if (onHome.length > 0) {
      for (const client of onHome) found.push({ ...client, unitKey: site.unitKey });
      continue;
    }
    const $ = load(html);
    const follow: string[] = [];
    for (const anchor of $('a[href]').toArray()) {
      const href = $(anchor).attr('href');
      const words = `${clean($(anchor).text())} ${href ?? ''}`;
      if (href === undefined || !MEETING_LINK.test(words)) continue;
      let url: string;
      try {
        url = new URL(href, home.finalUrl).href;
      } catch {
        continue;
      }
      if (!url.startsWith('https://') || !sameSite(url, home.finalUrl) || follow.includes(url))
        continue;
      follow.push(url);
      if (follow.length >= SCAN_FOLLOW_MAX) break;
    }
    const seen = new Set<string>();
    for (const url of follow) {
      const page = await fetchBody(ctx, url, {
        class: 'crawl',
        maxBytes: SCAN_PAGE_MAX_BYTES,
        state: site.state,
      });
      if (page.kind !== 'ok') continue;
      pages += 1;
      for (const client of platformClientsIn(
        Buffer.from(page.bytes).toString('utf8'),
        page.finalUrl,
      )) {
        if (seen.has(client.host)) continue;
        seen.add(client.host);
        found.push({ ...client, unitKey: site.unitKey });
      }
    }
  }
  return { found, pages, refused, failed };
}
