// Official White House presidential actions RSS feed reader (`www.whitehouse.gov/presidential-actions/feed/`):
// reads all recent presidential actions (executive orders, presidential memoranda, proclamations,
// and nominations sent to the Senate) in a single RSS request without touching the blocked WordPress
// JSON REST API. Accounts for post-date lag by extracting the explicit signing date from the action
// text when present (`THE WHITE HOUSE, <Month> <Day>, <Year>.`) and otherwise using Eastern time.
import { load } from 'cheerio';
import { IsoDateSchema, IsoInstantSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { writeRecordsState } from '../records/io.ts';

export const WHITEHOUSE_SOURCE_ID = 'whitehouse-presidential-actions';
export const WHITEHOUSE_HOST = 'www.whitehouse.gov';
export const WHITEHOUSE_FEED_URL = `https://${WHITEHOUSE_HOST}/presidential-actions/feed/`;
export const WHITEHOUSE_ACTIONS_STATE_KEY = `${RECORDS_PREFIXES.state}whitehouse-presidential-actions.json`;

export const WHITEHOUSE_ACTION_KINDS = [
  'executive_order',
  'memorandum',
  'proclamation',
  'nomination',
  'other',
] as const;
export type WhiteHouseActionKind = (typeof WHITEHOUSE_ACTION_KINDS)[number];

export const WhiteHouseActionSchema = z.strictObject({
  /** Stable White House post identifier (`p=<id>` from guid, else URL slug). */
  postId: z.string().min(1).max(200),
  kind: z.enum(WHITEHOUSE_ACTION_KINDS),
  title: z.string().min(1).max(2000),
  url: SafeUrlSchema,
  /** ISO instant from RSS `<pubDate>`. */
  publishedAt: IsoInstantSchema,
  /** Calendar date in America/New_York when posted on whitehouse.gov. */
  publishedDate: IsoDateSchema,
  /** Signing date from the document signature block when present, else `publishedDate`. */
  signingDate: IsoDateSchema,
  categories: z.array(z.string().min(1).max(200)),
  /** Plain-text excerpt of the document body (empty when the feed omits content). */
  text: z.string().max(200_000),
});
export type WhiteHouseAction = z.infer<typeof WhiteHouseActionSchema>;

export const WhiteHouseActionsSnapshotSchema = z.strictObject({
  fetchedAt: IsoInstantSchema,
  feedUrl: SafeUrlSchema,
  actions: z.array(WhiteHouseActionSchema),
});
export type WhiteHouseActionsSnapshot = z.infer<typeof WhiteHouseActionsSnapshotSchema>;

export class WhiteHouseFeedParseError extends Error {
  override readonly name = 'WhiteHouseFeedParseError';
}

const MONTHS: Readonly<Record<string, string>> = {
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
};

const EASTERN_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function squashText(value: string): string {
  return value
    .replace(/\u00a0/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Strips HTML tags and decodes entities from a WordPress RSS content/description payload. */
function htmlToPlainText(html: string): string {
  if (html.trim() === '') return '';
  const $ = load(`<div>${html}</div>`);
  return squashText($.root().text());
}

/** Formats a UTC timestamp as an Eastern (`America/New_York`) ISO date (`YYYY-MM-DD`). */
export function easternCalendarDate(date: Date): string {
  return EASTERN_DATE.format(date);
}

/**
 * Extracts an explicit signing date printed at the end of a White House executive order or
 * memorandum (e.g. `THE WHITE HOUSE, December 23, 2026.`), returning null when absent.
 */
export function extractWhiteHouseSigningDate(plainText: string): string | null {
  const match = /THE\s+WHITE\s+HOUSE\s*,\s*([A-Za-z]+)\s+(\d{1,2})\s*,\s*(\d{4})\b/iu.exec(
    plainText,
  );
  if (match === null) return null;
  const month = MONTHS[(match[1] ?? '').toLowerCase()];
  const day = match[2];
  const year = match[3];
  if (month === undefined || day === undefined || year === undefined) return null;
  const iso = `${year}-${month}-${day.padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

/** Classifies a White House RSS entry using its categories and title. */
export function classifyWhiteHouseAction(
  categories: readonly string[],
  title: string,
): WhiteHouseActionKind {
  const lowerCats = categories.map((c) => c.toLowerCase());
  if (lowerCats.some((c) => c.includes('executive order'))) return 'executive_order';
  if (lowerCats.some((c) => c.includes('memoranda') || c.includes('memorandum'))) {
    return 'memorandum';
  }
  if (lowerCats.some((c) => c.includes('proclamation'))) return 'proclamation';
  if (lowerCats.some((c) => c.includes('nomination') || c.includes('appointment'))) {
    return 'nomination';
  }
  const lowerTitle = title.toLowerCase();
  if (lowerTitle.includes('nominations sent to the senate')) return 'nomination';
  if (lowerTitle.startsWith('presidential memorandum') || lowerTitle.includes('nspm-')) {
    return 'memorandum';
  }
  return 'other';
}

function extractPostId(guid: string, link: string): string | null {
  const pMatch = /[?&]p=(\d+)\b/u.exec(guid);
  if (pMatch?.[1] !== undefined) return pMatch[1];
  try {
    const pathname = new URL(link).pathname.replace(/\/+$/u, '');
    const slug = pathname.split('/').at(-1) ?? '';
    const clean = slug.replace(/[^a-zA-Z0-9_-]/gu, '').slice(0, 120);
    return clean === '' ? null : clean;
  } catch {
    return null;
  }
}

function validWhiteHouseUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' && parsed.hostname === WHITEHOUSE_HOST ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Parses the White House presidential actions RSS 2.0 XML into structured actions.
 * Captures executive orders, presidential memoranda, proclamations, and nominations in one pass.
 */
export function parseWhiteHouseFeed(xml: string): WhiteHouseAction[] {
  if (!/<rss\b/iu.test(xml) || !/<channel\b/iu.test(xml)) {
    throw new WhiteHouseFeedParseError('not a White House RSS feed');
  }
  const $ = load(xml, { xmlMode: true });
  const actions: WhiteHouseAction[] = [];
  const seen = new Set<string>();

  $('item').each((_, item) => {
    const rawTitle = $(item).find('title').first().text();
    const title = squashText(htmlToPlainText(rawTitle));
    const url = validWhiteHouseUrl($(item).find('link').first().text());
    const guid = $(item).find('guid').first().text().trim();
    const pubDateRaw = $(item).find('pubDate').first().text().trim();
    if (title === '' || url === null || pubDateRaw === '') return;

    const publishedMs = Date.parse(pubDateRaw);
    if (!Number.isFinite(publishedMs)) return;
    const publishedObj = new Date(publishedMs);
    const publishedAt = publishedObj.toISOString();
    const publishedDate = easternCalendarDate(publishedObj);

    const postId = extractPostId(guid, url);
    if (postId === null || seen.has(postId)) return;
    seen.add(postId);

    const categories = $(item)
      .find('category')
      .toArray()
      .map((el) => squashText($(el).text()))
      .filter((c) => c !== '');

    const encoded = $(item).find('content\\:encoded').first().text();
    const description = $(item).find('description').first().text();
    const text = htmlToPlainText(encoded !== '' ? encoded : description).slice(0, 200_000);
    const signingDate = extractWhiteHouseSigningDate(text) ?? publishedDate;
    const kind = classifyWhiteHouseAction(categories, title);

    actions.push({
      postId,
      kind,
      title,
      url,
      publishedAt,
      publishedDate,
      signingDate,
      categories,
      text,
    });
  });

  return actions;
}

export type WhiteHouseFeedRead =
  | { readonly status: 'ok'; readonly actions: readonly WhiteHouseAction[] }
  | { readonly status: 'refused' }
  | { readonly status: 'unavailable' };

/** Reads the White House presidential actions RSS feed in a single request. */
export async function readWhiteHouseFeed(ctx: RunContext): Promise<WhiteHouseFeedRead> {
  const result = await ctx.fetcher.fetch({
    url: WHITEHOUSE_FEED_URL,
    class: 'crawl',
    maxBytes: 5_000_000,
  });
  if (
    result.kind === 'challenge' ||
    (result.kind === 'error' && result.status === 403) ||
    (result.kind === 'disallowed' && result.reason === 'blocked_host')
  ) {
    return { status: 'refused' };
  }
  if (result.kind !== 'ok') {
    return { status: 'unavailable' };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  try {
    const actions = parseWhiteHouseFeed(bytes === null ? '' : Buffer.from(bytes).toString('utf8'));
    return { status: 'ok', actions };
  } catch (error) {
    if (!(error instanceof WhiteHouseFeedParseError)) throw error;
    return { status: 'refused' };
  }
}

/** Saves the parsed White House feed snapshot (orders, memoranda, proclamations, nominations). */
export async function writeWhiteHouseSnapshot(
  ctx: RunContext,
  actions: readonly WhiteHouseAction[],
): Promise<void> {
  const snapshot: WhiteHouseActionsSnapshot = {
    fetchedAt: ctx.now.toISOString(),
    feedUrl: WHITEHOUSE_FEED_URL,
    actions: [...actions],
  };
  await writeRecordsState(
    ctx,
    WHITEHOUSE_ACTIONS_STATE_KEY,
    [snapshot],
    WhiteHouseActionsSnapshotSchema,
  );
}
