// The meeting platforms of Municode (CivicPlus) and Granicus Peak, read for the governing bodies of
// the body registry (`s09-bodies`, its `platform` field and pages).
//
// Municode Meetings is forbidden (its register entry `municode-meetings`, D-331): a body whose pages
// are on a Municode Meetings host is recorded with that platform and never requested.
//
// Granicus Peak publishes each client's meetings on its view page,
// `https://<client>.granicus.com/ViewPublisher.php?view_id=<n>`: server-drawn HTML with the upcoming
// events and the archive by folder and year, each meeting with its name, date and time and its
// agenda and minutes viewer links, and an RSS feed of the minutes
// (`ViewPublisherRSS.php?view_id=<n>&mode=minutes`). The minutes themselves are PDF documents, read
// by the minutes reader; no structured roll call or roster is published there. Every request goes
// through the pipeline's fetcher as `crawl` class with the body's state, and a redirect is followed
// only on the client's own host. `/JSON.php`, the search and the email sign-up are never requested.
// Nothing a page holds about a person is kept: a meeting is its name, date, time and links.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { MeetingTime } from '@citizenrun/shared';
import { z } from 'zod';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import { decodeHtml, decodeText } from '../crawlers/text-decode.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import { hostIsOrUnder } from '../lib/fetch/hosts.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { parseXml } from '../lib/xml.ts';
import { MINUTES_WINDOW_MONTHS } from '../records/minutes-policy.ts';
import { isoDate, linkDate, monthsBefore } from '../records/minutes-validity.ts';
import { loadStateBodies } from '../stages/local/bodies.ts';
import { meetingClasses, meetingTimes } from '../stages/local/meetings.ts';
import { StoredEventSchema } from '../stages/local/state.ts';
import type { StoredEvent } from '../stages/local/state.ts';
import { LocalSourceError } from './legistar.ts';

export const SOURCE_IDS = ['granicus-peak'] as const;

// --- Municode Meetings: recorded, never read ---

/** The register entry that forbids Municode Meetings. */
export const MUNICODE_MEETINGS_SOURCE_ID = 'municode-meetings';

/** The hosts of that entry: every host at or under one of these is refused before any request. */
export const MUNICODE_MEETINGS_HOSTS: readonly string[] = Object.freeze([
  'municodemeetings.com',
  'meetings.municode.com',
]);

/** True when `host` is a Municode Meetings site, which is never requested. */
export function isMunicodeMeetingsHost(host: string): boolean {
  const lower = host.toLowerCase().replace(/\.$/, '');
  return MUNICODE_MEETINGS_HOSTS.some((listed) => hostIsOrUnder(lower, listed));
}

// --- Granicus view pages: addresses ---

/** The domain every Granicus client host is under. */
export const GRANICUS_DOMAIN = 'granicus.com';

const CLIENT = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DIGITS = /^[0-9]{1,15}$/;
/** Hosts under granicus.com that are Granicus's own, never a client's view page. */
const NOT_CLIENTS = new Set(['www', 'archive-video', 'trust-center', 'support', 'media', 'api']);

/** A client's view: `<client>.granicus.com` and its `view_id`. */
export type GranicusView = { readonly client: string; readonly viewId: string };

/** A client name or view id the reader refuses before any request. */
export class GranicusRequestError extends Error {
  override readonly name = 'GranicusRequestError';
}

/** `<client>.granicus.com`. */
export function granicusHost(client: string): string {
  if (!CLIENT.test(client) || NOT_CLIENTS.has(client)) {
    throw new GranicusRequestError('a Granicus client is lower-case letters, digits and -');
  }
  return `${client}.${GRANICUS_DOMAIN}`;
}

function viewIdOf(viewId: string): string {
  if (!DIGITS.test(viewId)) {
    throw new GranicusRequestError('a Granicus view id is digits');
  }
  return viewId;
}

/** The view page, `https://<client>.granicus.com/ViewPublisher.php?view_id=<n>`. */
export function granicusViewUrl(view: GranicusView): string {
  return `https://${granicusHost(view.client)}/ViewPublisher.php?view_id=${viewIdOf(view.viewId)}`;
}

/** The view's minutes feed, `ViewPublisherRSS.php?view_id=<n>&mode=minutes`. */
export function granicusMinutesFeedUrl(view: GranicusView): string {
  return `https://${granicusHost(view.client)}/ViewPublisherRSS.php?view_id=${viewIdOf(view.viewId)}&mode=minutes`;
}

/**
 * The client and view a URL names when it is a Granicus view page or its feed
 * (`ViewPublisher.php` or `ViewPublisherRSS.php` with a digits `view_id`, http or https, on a
 * client host); null for any other URL.
 */
export function granicusViewOf(url: string): GranicusView | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!host.endsWith(`.${GRANICUS_DOMAIN}`)) return null;
  const client = host.slice(0, -(GRANICUS_DOMAIN.length + 1));
  if (!CLIENT.test(client) || NOT_CLIENTS.has(client)) return null;
  if (!/^\/(?:ViewPublisher|ViewPublisherRSS)\.php$/i.test(parsed.pathname)) return null;
  const viewId = parsed.searchParams.get('view_id');
  return viewId !== null && DIGITS.test(viewId) ? { client, viewId } : null;
}

/** Ids a viewer, player or event link carries in its query. */
function idsIn(text: string): { clipId: string | null; eventId: string | null } {
  const clip = /[?&]clip_id=([0-9]{1,15})(?![0-9])/.exec(text);
  const event = /[?&]event_id=([0-9]{1,15})(?![0-9])/.exec(text);
  return { clipId: clip?.[1] ?? null, eventId: event?.[1] ?? null };
}

/**
 * A viewer link (`AgendaViewer.php` or `MinutesViewer.php`) as an https URL on the client's own
 * host, resolved against the page (protocol-relative links included); null for any other link.
 */
function viewerUrl(
  href: string | undefined,
  pageUrl: string,
  view: GranicusView,
  viewer: 'AgendaViewer' | 'MinutesViewer',
): string | null {
  if (href === undefined) return null;
  let url: URL;
  try {
    url = new URL(href.trim(), pageUrl);
  } catch {
    return null;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== granicusHost(view.client)) {
    return null;
  }
  if (url.pathname.toLowerCase() !== `/${viewer.toLowerCase()}.php`) return null;
  url.hash = '';
  return url.href;
}

// --- the view page ---

/** One meeting of a view page. */
export type GranicusMeeting = {
  /** The clip id, or the event id of an upcoming event that has no clip yet: digits. */
  readonly id: string;
  readonly clipId: string | null;
  readonly eventId: string | null;
  /** The archive folder the meeting is listed under (a body or meeting type); null when none. */
  readonly folder: string | null;
  /** The meeting's name as written. */
  readonly name: string;
  /** YYYY-MM-DD as the page writes it, never converted. */
  readonly date: string;
  /** The start time as `h:mm AM|PM` when the page gives one; null otherwise. */
  readonly time: string | null;
  /** Listed under the upcoming events. */
  readonly upcoming: boolean;
  readonly agendaUrl: string | null;
  /** The meeting's minutes viewer links, in page order. */
  readonly minutesUrls: readonly string[];
};

/** A view page as read: its meetings in page order, each once. */
export type GranicusViewPage = {
  readonly view: GranicusView;
  readonly url: string;
  readonly meetings: readonly GranicusMeeting[];
};

const TIME = /(?<![0-9])([0-9]{1,2}):([0-9]{2})\s*([AaPp])\.?\s*[Mm]\b\.?/;

/** Anything `$` takes: a selector or a node of the page. */
type Selected = Parameters<CheerioAPI>[0];

/** An element's text with the screen-reader labels left out, on one line (no-break spaces too). */
function cellText($: CheerioAPI, cell: Selected): string {
  const copy = $(cell).clone();
  copy.find('.visuallyHidden, .displayNone, script, style').remove();
  return copy.text().replace(/\s+/g, ' ').trim();
}

/** `h:mm AM|PM` of the first 12-hour time in `text`, or null. */
function timeOf(text: string): string | null {
  const match = TIME.exec(text);
  if (match === null) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 1 || hour > 12 || minute > 59) return null;
  return `${String(hour)}:${match[2] ?? ''} ${(match[3] ?? '').toUpperCase()}M`;
}

function headersOf($: CheerioAPI, cell: Selected): string {
  return ($(cell).attr('headers') ?? '').trim();
}

/**
 * The meetings of a view page: every table row with a name cell (`headers="Name"`) and a date
 * cell (`headers` starting `Date`) whose date reads, and whose links carry a clip or event id. A
 * row under the upcoming events' heading is upcoming; the folder is the title of the archive
 * panel the row is in. A meeting with several minutes lists them in a document selector, whose
 * options are read as links. A meeting listed twice (by clip id, or by event id) is kept once.
 */
export function parseGranicusViewPage(
  html: string,
  view: GranicusView,
  pageUrl: string = granicusViewUrl(view),
): GranicusViewPage {
  const $ = load(html);
  const meetings: GranicusMeeting[] = [];
  const seen = new Set<string>();
  $('tr').each((_, element) => {
    const row = $(element);
    const cells = row.children('td');
    const nameCell = cells.filter((_, cell) => /^Name\b/.test(headersOf($, cell))).get(0);
    const dateCell = cells.filter((_, cell) => /^Date\b/.test(headersOf($, cell))).get(0);
    if (nameCell === undefined || dateCell === undefined) return;
    const name = cellText($, nameCell);
    const dateText = cellText($, dateCell);
    const date = linkDate(dateText);
    if (name === '' || date === null) return;
    const links = row
      .find('a, option')
      .toArray()
      .map((anchor) => {
        const link = $(anchor);
        const href = link.attr('href') ?? link.attr('value');
        return { href, ids: idsIn(`${href ?? ''} ${link.attr('onclick') ?? ''}`) };
      });
    const clipId = links.find((link) => link.ids.clipId !== null)?.ids.clipId ?? null;
    const eventId = links.find((link) => link.ids.eventId !== null)?.ids.eventId ?? null;
    const agendaUrl =
      links
        .map((link) => viewerUrl(link.href, pageUrl, view, 'AgendaViewer'))
        .find((url) => url !== null) ?? null;
    const minutesUrls: string[] = [];
    for (const link of links) {
      const minutes = viewerUrl(link.href, pageUrl, view, 'MinutesViewer');
      if (minutes !== null && !minutesUrls.includes(minutes)) minutesUrls.push(minutes);
    }
    const id = clipId ?? eventId;
    if (id === null) return;
    const key = clipId === null ? `event:${id}` : `clip:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    const table = row.closest('table');
    const labelledBy = table.attr('aria-labelledby') ?? '';
    const panel = row.closest('.CollapsiblePanel');
    const tab = panel.find('.CollapsiblePanelTab').get(0);
    const folder = tab === undefined ? '' : cellText($, tab);
    meetings.push({
      id,
      clipId,
      eventId,
      folder: folder === '' ? null : folder,
      name,
      date,
      time: timeOf(dateText),
      upcoming: /upcoming/i.test(labelledBy),
      agendaUrl,
      minutesUrls,
    });
  });
  return { view, url: pageUrl, meetings };
}

// --- the minutes feed ---

/** One item of a minutes feed. */
export type GranicusFeedItem = {
  readonly clipId: string | null;
  /** The meeting's name: the item title before its last ` - `. */
  readonly name: string;
  /** YYYY-MM-DD: the item's date parts, else the date its title names. */
  readonly date: string;
  /** The minutes viewer link on the client's host. */
  readonly url: string;
};

const TextSchema = z
  .union([z.string(), z.object({ '#text': z.string() })])
  .transform((value) =>
    (typeof value === 'string' ? value : value['#text']).replace(/\s+/g, ' ').trim(),
  );

const FeedItemSchema = z.object({
  title: TextSchema,
  link: TextSchema,
  'gran:pubDateParts': z
    .object({ '@_yr': z.string(), '@_mo': z.string(), '@_day': z.string() })
    .optional(),
});

const FeedSchema = z.object({
  rss: z.object({
    channel: z.object({ item: z.union([z.array(z.unknown()), z.unknown()]).optional() }),
  }),
});

/**
 * The items of a view's minutes feed: each with a minutes viewer link on the client's own host
 * and a date that reads; any other item is passed over. A feed that is not RSS throws.
 */
export function parseGranicusFeed(xml: string, view: GranicusView): GranicusFeedItem[] {
  const feed = FeedSchema.safeParse(parseXml(xml));
  if (!feed.success) {
    throw new LocalSourceError(granicusHost(view.client), 200, 'invalid_shape');
  }
  const raw = feed.data.rss.channel.item;
  const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const pageUrl = granicusViewUrl(view);
  const items: GranicusFeedItem[] = [];
  for (const entry of list) {
    const item = FeedItemSchema.safeParse(entry);
    if (!item.success) continue;
    const url = viewerUrl(item.data.link, pageUrl, view, 'MinutesViewer');
    if (url === null) continue;
    const parts = item.data['gran:pubDateParts'];
    const date =
      (parts === undefined
        ? null
        : isoDate(Number(parts['@_yr']), Number(parts['@_mo']), Number(parts['@_day']))) ??
      linkDate(item.data.title);
    if (date === null) continue;
    const cut = item.data.title.lastIndexOf(' - ');
    const name = (cut > 0 ? item.data.title.slice(0, cut) : item.data.title).trim();
    items.push({ clipId: idsIn(url).clipId, name, date, url });
  }
  return items;
}

// --- requests ---

const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;
const XML_TYPE = /^(text\/xml|application\/xml|application\/rss\+xml)\b/i;

/** One GET of a client's page through the fetcher as `crawl` class, its body as text. */
async function fetchClientText(
  ctx: RunContext,
  view: GranicusView,
  url: string,
  state: string,
  kind: 'html' | 'xml',
): Promise<string> {
  const type = kind === 'html' ? HTML_TYPE : XML_TYPE;
  const host = granicusHost(view.client);
  const result = await ctx.fetcher.fetch({
    url,
    class: 'crawl',
    state,
    followRedirect: (target) => {
      try {
        return new URL(target).hostname.toLowerCase() === host;
      } catch {
        return false;
      }
    },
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
  }
  if (result.contentType === null || !type.test(result.contentType.trim())) {
    throw new LocalSourceError(host, result.status, 'invalid_shape');
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new LocalSourceError(host, result.status, 'not_cached');
  }
  return kind === 'html'
    ? decodeHtml(bytes, result.contentType)
    : decodeText(bytes, result.contentType);
}

/** A view page, read for the body's `state`. */
export async function readGranicusView(
  ctx: RunContext,
  view: GranicusView,
  state: string,
): Promise<GranicusViewPage> {
  const url = granicusViewUrl(view);
  return parseGranicusViewPage(await fetchClientText(ctx, view, url, state, 'html'), view, url);
}

/** A view's minutes feed, read for the body's `state`. */
export async function readGranicusMinutesFeed(
  ctx: RunContext,
  view: GranicusView,
  state: string,
): Promise<GranicusFeedItem[]> {
  const url = granicusMinutesFeedUrl(view);
  return parseGranicusFeed(await fetchClientText(ctx, view, url, state, 'xml'), view);
}

// --- what the local stage and the minutes reader take ---

function nameKey(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** True when `listed` (a folder or meeting name) names the body `bodyName`. */
function namesBody(listed: string, bodyName: string): boolean {
  const a = nameKey(listed);
  const b = nameKey(bodyName);
  if (a === '' || b === '') return false;
  return a === b || b.endsWith(` ${a}`) || a.startsWith(`${b} `);
}

/**
 * The meetings of the body named `bodyName` (the registry's name, such as `City Council`): those
 * whose archive folder names it, or, for a meeting with no folder, whose own name does (the body's
 * name with or without the unit's name before it, or the body's name followed by more words).
 */
export function bodyMeetings(
  meetings: readonly GranicusMeeting[],
  bodyName: string,
): GranicusMeeting[] {
  return meetings.filter((meeting) => namesBody(meeting.folder ?? meeting.name, bodyName));
}

/**
 * The meetings as the local stage keeps a body's events: by clip id (an upcoming event with no
 * clip by its event id), the meeting's own name as the body name so that a special meeting or a
 * work session is not counted as regular, sorted by date and id.
 */
export function granicusStoredEvents(meetings: readonly GranicusMeeting[]): StoredEvent[] {
  const events: StoredEvent[] = [];
  const seen = new Set<string>();
  for (const meeting of meetings) {
    if (seen.has(meeting.id)) continue;
    const parsed = StoredEventSchema.safeParse({
      id: meeting.id,
      date: meeting.date,
      time: meeting.time,
      comment: null,
      bodyName: meeting.name.slice(0, 500),
    });
    if (!parsed.success) continue;
    seen.add(meeting.id);
    events.push(parsed.data);
  }
  return events.sort((a, b) =>
    a.date === b.date
      ? a.id.length - b.id.length || (a.id < b.id ? -1 : 1)
      : a.date < b.date
        ? -1
        : 1,
  );
}

/** A body's meeting times with the evidence the local stage cites. */
export type GranicusSchedule = {
  readonly times: readonly MeetingTime[];
  readonly quote: string;
  readonly sourceUrl: string;
};

const MEETING_ORDER: readonly MeetingTime[] = ['daytime', 'evenings', 'weekends'];
const MS_PER_DAY = 86_400_000;

function dayBefore(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00.000Z`) - days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

/**
 * The body's `meeting_times` from its regular meetings of the last 365 days up to `today` on the
 * view page (the local stage's rule: at least 6 with a time, each class at least 3 and 20%), with
 * the quote of the counts and the view page as the source; null when the rule gives none.
 */
export function granicusMeetingSchedule(
  page: GranicusViewPage,
  bodyName: string,
  today: string,
): GranicusSchedule | null {
  const events = granicusStoredEvents(bodyMeetings(page.meetings, bodyName));
  const times = meetingTimes(events, today);
  if (times === null) return null;
  const classes = meetingClasses(events, today);
  const tally = MEETING_ORDER.map(
    (name) => `${name} ${String(classes.filter((value) => value === name).length)}`,
  ).join(', ');
  return {
    times: [...times],
    quote:
      `${String(classes.length)} regular meetings of ${bodyName} ` +
      `from ${dayBefore(today, 364)} to ${today}: ${tally}`,
    sourceUrl: page.url,
  };
}

/** A minutes document for the minutes reader: the viewer link and the meeting's date. */
export type GranicusMinutesDocument = { readonly url: string; readonly date: string };

/**
 * The minutes documents of meetings dated in [from, today], newest first (then by URL), each URL
 * once. `from` defaults to the minutes reader's window before `today`.
 */
export function granicusMinutesDocuments(
  meetings: readonly (
    Pick<GranicusMeeting, 'date' | 'minutesUrls'> | Pick<GranicusFeedItem, 'date' | 'url'>
  )[],
  today: string,
  from: string = monthsBefore(today, MINUTES_WINDOW_MONTHS),
): GranicusMinutesDocument[] {
  const documents = new Map<string, string>();
  for (const meeting of meetings) {
    if (meeting.date < from || meeting.date > today) continue;
    const urls = 'url' in meeting ? [meeting.url] : meeting.minutesUrls;
    for (const url of urls) {
      if (!documents.has(url)) documents.set(url, meeting.date);
    }
  }
  return [...documents.entries()]
    .map(([url, date]) => ({ url, date }))
    .sort((a, b) => (a.date === b.date ? (a.url < b.url ? -1 : 1) : a.date > b.date ? -1 : 1));
}

// --- the bodies of the registry ---

/** A body whose pages are on a Granicus view page, with that view. */
export type GranicusBodyTarget = {
  readonly body: GoverningBodyRow;
  readonly view: GranicusView;
};

/** A body recorded on Municode Meetings: never read. */
export type RefusedBody = {
  readonly body: GoverningBodyRow;
  readonly platform: 'municode';
  readonly sourceId: typeof MUNICODE_MEETINGS_SOURCE_ID;
};

export type PlatformPlan = {
  readonly granicus: readonly GranicusBodyTarget[];
  readonly refused: readonly RefusedBody[];
  /** Bodies on the `granicus` platform with no view page among their pages (a Granicus site). */
  readonly granicusWithoutView: number;
};

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * Which of the registry's bodies each reader takes: a body with any page (or its site) on a
 * Municode Meetings host is refused and nothing of it is read; otherwise a body with a Granicus
 * view page among its pages (its meetings page first) is read from that view.
 */
export function planPlatformBodies(bodies: readonly GoverningBodyRow[]): PlatformPlan {
  const granicus: GranicusBodyTarget[] = [];
  const refused: RefusedBody[] = [];
  let granicusWithoutView = 0;
  for (const body of bodies) {
    const urls = [
      ...body.pages.filter((page) => page.role === 'meetings').map((page) => page.url),
      ...body.pages.filter((page) => page.role !== 'meetings').map((page) => page.url),
      body.site,
    ];
    if (urls.some((url) => isMunicodeMeetingsHost(hostOf(url) ?? ''))) {
      refused.push({ body, platform: 'municode', sourceId: MUNICODE_MEETINGS_SOURCE_ID });
      continue;
    }
    const view = urls.map(granicusViewOf).find((found) => found !== null) ?? null;
    if (view !== null) {
      granicus.push({ body, view });
    } else if (body.platform === 'granicus') {
      granicusWithoutView += 1;
    }
  }
  return { granicus, refused, granicusWithoutView };
}

/** What one body's view page gave. */
export type GranicusBodyRead = {
  readonly unitKey: string;
  readonly bodyName: string;
  readonly officeTypeIds: readonly string[];
  readonly view: GranicusView;
  readonly sourceUrl: string;
  readonly checkedAt: string;
  /** The body's meetings as the local stage keeps events. */
  readonly events: readonly StoredEvent[];
  /** The body's `meeting_times`, or null when its meetings give none. */
  readonly schedule: GranicusSchedule | null;
  /** The body's minutes documents in the minutes reader's window, newest first. */
  readonly minutes: readonly GranicusMinutesDocument[];
};

/** A body whose view page gave nothing: the reason (a refusal, an error status, a bad body). */
export type GranicusBodyFailure = {
  readonly unitKey: string;
  readonly view: GranicusView;
  readonly reason: string;
};

export type PlatformStateResult = {
  readonly state: string;
  readonly reads: readonly GranicusBodyRead[];
  readonly failed: readonly GranicusBodyFailure[];
  /** The unit keys of the bodies recorded on Municode Meetings and not read. */
  readonly refused: readonly string[];
  readonly granicusWithoutView: number;
};

/**
 * One state's platform bodies read: each Granicus view page once (bodies that share one view share
 * the request), each body's meetings, meeting times and minutes documents from it. A body whose
 * view failed is listed with the reason and the others go on. Municode Meetings bodies are listed
 * and never requested.
 */
export async function readPlatformBodies(
  ctx: RunContext,
  state: string,
  bodies: readonly GoverningBodyRow[],
): Promise<PlatformStateResult> {
  const plan = planPlatformBodies(bodies);
  const today = ctx.now.toISOString().slice(0, 10);
  const checkedAt = ctx.now.toISOString();
  const pages = new Map<string, GranicusViewPage | { failed: string }>();
  const reads: GranicusBodyRead[] = [];
  const failed: GranicusBodyFailure[] = [];
  for (const target of plan.granicus) {
    const url = granicusViewUrl(target.view);
    let page = pages.get(url);
    if (page === undefined) {
      try {
        page = await readGranicusView(ctx, target.view, state);
      } catch (error) {
        if (error instanceof LocalSourceError) {
          page = { failed: error.reason };
        } else if (error instanceof ForbiddenHostError) {
          page = { failed: 'blocked_host' };
        } else {
          throw error;
        }
      }
      pages.set(url, page);
    }
    if ('failed' in page) {
      failed.push({ unitKey: target.body.unit_key, view: target.view, reason: page.failed });
      continue;
    }
    const meetings = bodyMeetings(page.meetings, target.body.name);
    reads.push({
      unitKey: target.body.unit_key,
      bodyName: target.body.name,
      officeTypeIds: [...target.body.office_type_ids],
      view: target.view,
      sourceUrl: page.url,
      checkedAt,
      events: granicusStoredEvents(meetings),
      schedule: granicusMeetingSchedule(page, target.body.name, today),
      minutes: granicusMinutesDocuments(meetings, today),
    });
  }
  ctx.log.info('platform_bodies.read', {
    state,
    granicus: plan.granicus.length,
    read: reads.length,
    failed: failed.length,
    refused: plan.refused.length,
  });
  return {
    state,
    reads,
    failed,
    refused: plan.refused.map((entry) => entry.body.unit_key),
    granicusWithoutView: plan.granicusWithoutView,
  };
}

/** The states a `--state <ST,...|all>` value names, in the order given; `all` is every state. */
export function platformStates(value: string): string[] {
  const codes = new Set(PIPELINE_STATES.map((state) => state.code));
  if (value.trim().toLowerCase() === 'all') return [...codes];
  const out: string[] = [];
  for (const part of value.split(',')) {
    const code = part.trim().toUpperCase();
    if (!codes.has(code)) {
      throw new GranicusRequestError(`not a state code: ${code}`);
    }
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

/** `--state <ST,...|all>`: each state's registry bodies (discovered and verified) read in turn. */
export async function readPlatformStates(
  ctx: RunContext,
  states: string,
): Promise<PlatformStateResult[]> {
  const out: PlatformStateResult[] = [];
  for (const state of platformStates(states)) {
    out.push(await readPlatformBodies(ctx, state, await loadStateBodies(ctx, state)));
  }
  return out;
}
