// Executive and regulatory records beyond the President's, governors' bill actions, sheriffs and
// mayors: governors' executive orders from the governor's own published list, county executives'
// vetoes from Legistar matter histories, elected public utility commissions' orders and attorneys
// general's opinions and releases. Each feed is a `data/sources.yaml` entry whose hosts are
// government hosts; a feed whose register entry is missing, or whose hosts differ from the entry's,
// is not read.
//
// A record is kept only when every link it stores is https on one of its feed's official hosts,
// and every word it stores (its number, title, action words and date as written) is found in the
// text of the page it was read from (PIPE-grounding's tight key, no fuzzy match). Nothing is
// inferred: an item without a date, a number where its kind needs one, or a title is counted and
// dropped. Governors' orders and county executives' vetoes become B-executive_actions rows
// (`executive_order`, `matter_vetoed`) with the holder on their date by the holder rule; the other
// families are regulatory records of their own shape, tied to the acting office. Logs carry counts
// only; no release's body, contact line or name is read.
import { load } from 'cheerio';
import { IsoDateSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { tightKey } from '../extract/grounding.ts';
import { appendAll } from '../lib/arrays.ts';
import { loadSources, sourceHosts } from '../lib/data-files.ts';
import type { LegistarClientsFile, SourceEntry } from '../lib/data-files.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { decodeText } from '../sources/state-results/read.ts';
import { GOVERNOR_OFFICE_TYPE } from './executive-states.ts';
import {
  buildExecutiveOutput,
  cleanSourceText,
  cutAtSpace,
  findOffices,
  resolveHolder,
} from './executive-holders.ts';
import type { HolderIndex, HolderOffice } from './executive-holders.ts';
import { LOCAL_EXECUTIVE_FROM, MAYOR_OFFICE_TYPE, readLocalVetoes } from './executive-local.ts';
import type { LocalVetoRead } from './executive-local.ts';
import type { ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';
import { ExecutiveCounterSchema } from './executive-types.ts';

/** The first day of the window (D-1024): an act dated before it is counted and not written. */
export const REGULATORY_FROM = LOCAL_EXECUTIVE_FROM;

/** The office types of the acting offices (data/office-types.yaml). */
export const COUNTY_EXECUTIVE_OFFICE_TYPE = 'county-executive';
export const ATTORNEY_GENERAL_OFFICE_TYPE = 'attorney-general';
export const UTILITY_COMMISSION_OFFICE_TYPE = 'utility-commission';

/** The families a feed reads. The first becomes executive actions; the rest regulatory records. */
export const REGULATORY_FAMILIES = [
  'governor_executive_order',
  'puc_order',
  'ag_opinion',
  'ag_release',
] as const;
export type RegulatoryFamily = (typeof REGULATORY_FAMILIES)[number];

/** The families stored as regulatory records (no T-executive_actions kind holds them). */
export const RECORD_FAMILIES = ['puc_order', 'ag_opinion', 'ag_release'] as const;
export type RecordFamily = (typeof RECORD_FAMILIES)[number];

/** How a feed's page is parsed. */
export type FeedFormat = 'ny_governor_orders' | 'tx_ag_opinions' | 'rss' | 'sd_puc_orders';

/** One verified feed: a register entry, the office type that acts and how its pages are read. */
export type RegulatoryFeed = {
  /** The `data/sources.yaml` id. */
  readonly id: string;
  readonly family: RegulatoryFamily;
  readonly state: string;
  readonly officeTypeId: string;
  readonly format: FeedFormat;
  /** The official hosts: equal to the register entry's hosts, each a government host. */
  readonly hosts: readonly string[];
  /** The pages of the read, newest first. */
  readonly pages: (window: { readonly from: string; readonly today: string }) => readonly string[];
  /** A paged list: the read stops at the first page with nothing in the window. */
  readonly paged: boolean;
  /** For a release feed: the title words that make a release an enforcement release. */
  readonly include?: RegExp;
};

// A release is an enforcement release when its title states a suit, a charge, a settlement, a
// judgment, a conviction, a sentence or an arrest, in the office's own words.
const ENFORCEMENT_TITLE =
  /\b(sues|sued|suing|lawsuit|files suit|settlement|settles|judgment|charges|charged|indict(?:ed|ment)|convict(?:ed|ion)|sentenc(?:ed|ing)|arrest(?:ed|s)?|penalt(?:y|ies)|restitution)\b/iu;

const NY_ORDERS_PAGES = 30;

/** The feeds this reader knows. Each is registered in `data/sources.yaml` under its id. */
export const REGULATORY_FEEDS: readonly RegulatoryFeed[] = [
  {
    id: 'ny-governor-executive-orders',
    family: 'governor_executive_order',
    state: 'NY',
    officeTypeId: GOVERNOR_OFFICE_TYPE,
    format: 'ny_governor_orders',
    hosts: ['www.governor.ny.gov'],
    paged: true,
    pages: () =>
      Array.from(
        { length: NY_ORDERS_PAGES },
        (_, page) =>
          `https://www.governor.ny.gov/executiveorders${page === 0 ? '' : `?page=${String(page)}`}`,
      ),
  },
  {
    id: 'tx-ag-opinions',
    family: 'ag_opinion',
    state: 'TX',
    officeTypeId: ATTORNEY_GENERAL_OFFICE_TYPE,
    format: 'tx_ag_opinions',
    hosts: ['www.texasattorneygeneral.gov'],
    paged: false,
    pages: () => ['https://www.texasattorneygeneral.gov/opinions'],
  },
  {
    id: 'ca-ag-press-releases',
    family: 'ag_release',
    state: 'CA',
    officeTypeId: ATTORNEY_GENERAL_OFFICE_TYPE,
    format: 'rss',
    hosts: ['oag.ca.gov'],
    paged: false,
    pages: () => ['https://oag.ca.gov/news/feed'],
    include: ENFORCEMENT_TITLE,
  },
  {
    id: 'sd-puc-electric-orders',
    family: 'puc_order',
    state: 'SD',
    officeTypeId: UTILITY_COMMISSION_OFFICE_TYPE,
    format: 'sd_puc_orders',
    hosts: ['puc.sd.gov'],
    // One page a year, oldest last; a year with no order in the window does not end the read.
    paged: false,
    pages: ({ from, today }) => {
      const out: string[] = [];
      for (let year = Number(today.slice(0, 4)); year >= Number(from.slice(0, 4)); year -= 1) {
        out.push(`https://puc.sd.gov/orders/electric/${String(year)}/default.aspx`);
      }
      return out;
    },
  },
];

// --- official hosts ---

/** A government host: a `.gov` name, or a state's `.us` name (`state.tx.us`, `ci.city.st.us`). */
export function isGovernmentHost(host: string): boolean {
  const name = host.toLowerCase();
  return /^([a-z0-9-]+\.)+gov$/u.test(name) || /^([a-z0-9-]+\.)+[a-z]{2}\.us$/u.test(name);
}

/**
 * The link as stored: resolved against the page, on one of the feed's official hosts, https. An
 * `http` link on an official host is the same resource the fetcher reads over https;
 * any other scheme, host or a link that does not parse gives null.
 */
export function officialUrl(raw: string, base: string, hosts: readonly string[]): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (!hosts.includes(host) || !isGovernmentHost(host)) return null;
  if (url.username !== '' || url.password !== '') return null;
  url.protocol = 'https:';
  url.hash = '';
  return url.toString();
}

/** Why a feed is not read: its register entry is missing or its hosts are not the entry's. */
export type FeedRegistration = 'registered' | 'unregistered' | 'hosts_differ' | 'not_government';

/** Whether a feed stands on its register entry: same hosts, each a government host. */
export function feedRegistration(
  feed: RegulatoryFeed,
  sources: readonly SourceEntry[],
): FeedRegistration {
  const entry = sources.find((source) => source.id === feed.id);
  if (entry === undefined || entry.forbidden || entry.link_only === true) return 'unregistered';
  const registered = [...sourceHosts(entry)].map((h) => h.toLowerCase()).sort();
  const own = [...feed.hosts].sort();
  if (registered.length !== own.length || registered.some((host, i) => host !== own[i])) {
    return 'hosts_differ';
  }
  return own.every(isGovernmentHost) ? 'registered' : 'not_government';
}

// --- grounding ---

/** The text of a page as a reader sees it: the body's words for HTML, every node's for a feed. */
export function pageText(body: string, format: FeedFormat): string {
  if (format === 'rss') {
    const $ = load(body, { xml: true });
    return cleanSourceText($.root().text());
  }
  const $ = load(body);
  $('script, style, noscript, template').remove();
  return cleanSourceText($('body').text());
}

/** True when each value's tight key is in the page text's tight key (PIPE-grounding). */
export function groundedIn(pageKey: string, values: readonly string[]): boolean {
  return values.every((value) => {
    const key = tightKey(value);
    return key !== '' && pageKey.includes(key);
  });
}

// --- dates as written ---

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** `Oct 05, 2026`, `October 5, 2026` or `Sept. 5, 2026` as YYYY-MM-DD; null otherwise. */
export function parseMonthDate(text: string): string | null {
  const match = /^([A-Za-z]{3,9})\.? (\d{1,2}), (\d{4})$/u.exec(text.trim());
  if (match === null) return null;
  const month = MONTHS[(match[1] ?? '').slice(0, 3).toLowerCase()];
  if (month === undefined) return null;
  return isoDate(Number(match[3]), month, Number(match[2]));
}

/** An RSS `pubDate` (`Mon, 21 Dec 2026 10:00:00 -0800`): the day as written, in its own offset. */
export function parseRssDate(text: string): string | null {
  const match = /^(?:[A-Za-z]{3}, )?(\d{1,2}) ([A-Za-z]{3}) (\d{4})\b/u.exec(text.trim());
  if (match === null) return null;
  const month = MONTHS[(match[2] ?? '').toLowerCase()];
  if (month === undefined) return null;
  return isoDate(Number(match[3]), month, Number(match[1]));
}

/** `01/28/26` on a page of the year 2026's orders; null when the year is not the page's. */
export function parseShortDate(text: string, pageYear: number): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{2})$/u.exec(text.trim());
  if (match === null) return null;
  const year = 2000 + Number(match[3]);
  if (year !== pageYear) return null;
  return isoDate(year, Number(match[1]), Number(match[2]));
}

// --- page parsers ---

/** One act as a page lists it, its links resolved and not yet verified. */
export type ListedAct = {
  /** The number as written (`No. 65.1` gives `65.1`, `KP-0565`); null where the family has none. */
  readonly number: string | null;
  /** The number as the page prints it (`No. 65.1`), for the identifier. */
  readonly identifier: string | null;
  readonly docket: string | null;
  readonly title: string;
  readonly actionText: string;
  /** The date as the page writes it, and as YYYY-MM-DD. */
  readonly dateText: string;
  readonly date: string;
  readonly url: string;
  readonly documentUrl: string | null;
};

/** What a page's parser gave: the acts, and the things it read and could not use, by counter. */
export type ParsedPage = {
  readonly acts: readonly ListedAct[];
  readonly skipped: Readonly<Record<string, number>>;
};

function counter(): {
  bump: (name: string, by?: number) => void;
  done: () => Record<string, number>;
} {
  const counts = new Map<string, number>();
  return {
    bump: (name, by = 1) => {
      if (by > 0) counts.set(name, (counts.get(name) ?? 0) + by);
    },
    done: () => {
      const out: Record<string, number> = {};
      for (const name of [...counts.keys()].sort()) out[name] = counts.get(name) ?? 0;
      return out;
    },
  };
}

// `No. 65.1: ...`; the list also writes `No 62: ...` without the period.
const NY_ORDER_HEADING = /^(No\.? ?(\d+(?:\.\d+)?[A-Za-z]?)): (.+)$/su;

/**
 * The governor of New York's executive orders list: one `article` card a order, its heading `No.
 * <n>: <title>` linking the order's page, the date the site gives it and the order's PDF.
 */
export function parseNyGovernorOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('article.node--type-executive-order').each((_, card) => {
    const link = $(card).find('.content-title a').first();
    const heading = cleanSourceText(link.text());
    const match = NY_ORDER_HEADING.exec(heading);
    const dateText = cleanSourceText(
      $(card).find('.content-dates .text-extra-bold').first().text(),
    );
    const date = parseMonthDate(dateText);
    if (match === null) {
      bump('order_heading_unread');
      return;
    }
    if (date === null) {
      bump('order_date_unread');
      return;
    }
    const pdf = $(card).find('.content-document a[href]').first().attr('href') ?? null;
    acts.push({
      number: match[2] ?? '',
      identifier: match[1] ?? '',
      docket: null,
      title: (match[3] ?? '').trim(),
      actionText: heading,
      dateText,
      date,
      url: absolute(link.attr('href') ?? '', pageUrl),
      documentUrl: pdf === null ? null : absolute(pdf, pageUrl),
    });
  });
  return { acts, skipped: done() };
}

/** The Texas Attorney General's most recent opinions: number, date, summary and PDF. */
export function parseTxAgOpinions(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('.sidebar-ag-opinion-content').each((_, card) => {
    const link = $(card).find('.sidebar-ag-opinion-casenum h4 a').first();
    const number = cleanSourceText(link.text());
    const dateText = cleanSourceText($(card).find('.sidebar-ag-opinion-casedate').first().text());
    const summary = cleanSourceText($(card).find('.sidebar-ag-opinion-text').first().text());
    const date = parseMonthDate(dateText);
    if (!/^[A-Z]{1,3}-\d{4}$/u.test(number)) {
      bump('opinion_number_unread');
      return;
    }
    if (date === null) {
      bump('opinion_date_unread');
      return;
    }
    if (summary === '') {
      bump('opinion_untitled');
      return;
    }
    const pdf = $(card).find('a[href$=".pdf"]').first().attr('href') ?? null;
    acts.push({
      number,
      identifier: number,
      docket: null,
      title: summary,
      actionText: number,
      dateText,
      date,
      url: absolute(link.attr('href') ?? '', pageUrl),
      documentUrl: pdf === null ? null : absolute(pdf, pageUrl),
    });
  });
  return { acts, skipped: done() };
}

/**
 * An RSS 2.0 feed of releases: each item's title, link and publication day. The description is
 * never read (a release's description carries contact lines). With `include`, an item whose title
 * does not match is counted `release_not_enforcement` and not listed.
 */
export function parseRssReleases(xml: string, pageUrl: string, include?: RegExp): ParsedPage {
  const $ = load(xml, { xml: true });
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  $('rss > channel > item').each((_, item) => {
    const title = cleanSourceText($(item).children('title').first().text());
    const link = $(item).children('link').first().text().trim();
    const dateText = cleanSourceText($(item).children('pubDate').first().text());
    const date = parseRssDate(dateText);
    if (title === '' || link === '') {
      bump('release_unread');
      return;
    }
    if (date === null) {
      bump('release_date_unread');
      return;
    }
    if (include !== undefined && !include.test(title)) {
      bump('release_not_enforcement');
      return;
    }
    acts.push({
      number: null,
      identifier: null,
      docket: null,
      title,
      actionText: title,
      // The day as written in the pubDate (`21 Dec 2026`), which the page text holds.
      dateText: dateText
        .replace(/^[A-Za-z]{3}, /u, '')
        .split(' ')
        .slice(0, 3)
        .join(' '),
      date,
      url: absolute(link, pageUrl),
      documentUrl: null,
    });
  });
  return { acts, skipped: done() };
}

const SD_DOCKET = /^([A-Z]{2}\d{2}-\d{3}) - (.+)$/su;
const SD_ORDER = /^(\d{2}\/\d{2}\/\d{2}) - (.+)$/su;

/**
 * One year's page of the South Dakota Public Utilities Commission's electric orders: each docket's
 * link (`EL25-003 - In the Matter of ...`) followed by the links to its orders' PDFs (`01/28/26 -
 * Order Granting ...`), in page order. An order link before any docket, or with no words, is
 * counted and not listed.
 */
export function parseSdPucOrders(html: string, pageUrl: string): ParsedPage {
  const $ = load(html);
  const { bump, done } = counter();
  const acts: ListedAct[] = [];
  const pageYear = Number(/\/(\d{4})\/default\.aspx$/iu.exec(new URL(pageUrl).pathname)?.[1]);
  let docket: { id: string; title: string; url: string } | null = null;
  $('a[href]').each((_, anchor) => {
    const href = $(anchor).attr('href') ?? '';
    const words = cleanSourceText($(anchor).text());
    const docketMatch = SD_DOCKET.exec(words);
    if (docketMatch !== null && /\.aspx$/iu.test(href)) {
      docket = {
        id: docketMatch[1] ?? '',
        title: (docketMatch[2] ?? '').trim(),
        url: absolute(href, pageUrl),
      };
      return;
    }
    if (!/\.pdf$/iu.test(href)) return;
    const orderMatch = SD_ORDER.exec(words);
    if (orderMatch === null) {
      bump('order_link_unread');
      return;
    }
    const current: { id: string; title: string; url: string } | null = docket;
    if (current === null) {
      bump('order_without_docket');
      return;
    }
    const dateText = orderMatch[1] ?? '';
    const date = Number.isInteger(pageYear) ? parseShortDate(dateText, pageYear) : null;
    if (date === null) {
      bump('order_date_unread');
      return;
    }
    acts.push({
      number: null,
      identifier: current.id,
      docket: current.id,
      title: current.title,
      actionText: (orderMatch[2] ?? '').trim(),
      dateText,
      date,
      url: current.url,
      documentUrl: absolute(href, pageUrl),
    });
  });
  return { acts, skipped: done() };
}

function absolute(raw: string, base: string): string {
  try {
    return new URL(raw.trim(), base).toString();
  } catch {
    return raw;
  }
}

/** The parser of a feed's format. */
export function parseFeedPage(feed: RegulatoryFeed, body: string, pageUrl: string): ParsedPage {
  switch (feed.format) {
    case 'ny_governor_orders':
      return parseNyGovernorOrders(body, pageUrl);
    case 'tx_ag_opinions':
      return parseTxAgOpinions(body, pageUrl);
    case 'rss':
      return parseRssReleases(body, pageUrl, feed.include);
    case 'sd_puc_orders':
      return parseSdPucOrders(body, pageUrl);
  }
}

// --- verification ---

/** An act that passed both checks: every link official and https, every stored word on its page. */
export type VerifiedAct = ListedAct & {
  readonly feedId: string;
  readonly family: RegulatoryFamily;
  readonly state: string;
  readonly documentUrl: string | null;
};

/**
 * The acts of one page that pass the official-host and grounding checks and fall in the window.
 * The page's own final URL must be on an official host, or none of it is kept. A document link off
 * the official hosts is dropped from the act (counted `document_off_host`), never stored.
 */
export function verifyPage(
  feed: RegulatoryFeed,
  page: { readonly finalUrl: string; readonly body: string },
  parsed: ParsedPage,
  window: { readonly from: string; readonly today: string },
): { acts: VerifiedAct[]; dropped: Record<string, number>; inWindow: number } {
  const { bump, done } = counter();
  for (const [name, count] of Object.entries(parsed.skipped)) bump(name, count);
  if (officialUrl(page.finalUrl, page.finalUrl, feed.hosts) === null) {
    bump('page_off_host', parsed.acts.length === 0 ? 1 : parsed.acts.length);
    return { acts: [], dropped: done(), inWindow: 0 };
  }
  const pageKey = tightKey(pageText(page.body, feed.format));
  const acts: VerifiedAct[] = [];
  let inWindow = 0;
  for (const act of parsed.acts) {
    if (act.date < window.from) {
      bump('before_window');
      continue;
    }
    if (act.date > window.today) {
      bump('dated_after_today');
      continue;
    }
    inWindow += 1;
    const url = officialUrl(act.url, page.finalUrl, feed.hosts);
    if (url === null) {
      bump('link_off_host');
      continue;
    }
    let documentUrl: string | null = null;
    if (act.documentUrl !== null) {
      documentUrl = officialUrl(act.documentUrl, page.finalUrl, feed.hosts);
      if (documentUrl === null) bump('document_off_host');
    }
    const words = [act.title, act.actionText, act.dateText];
    if (act.identifier !== null) words.push(act.identifier);
    if (act.docket !== null) words.push(act.docket);
    if (!groundedIn(pageKey, words)) {
      bump('not_grounded');
      continue;
    }
    acts.push({
      ...act,
      url,
      documentUrl,
      feedId: feed.id,
      family: feed.family,
      state: feed.state,
    });
  }
  return { acts, dropped: done(), inWindow };
}

// --- reading ---

/** Why a feed's read stopped: it was read, or the host or its count refused. */
export type FeedStop = 'done' | 'not_registered' | 'host_refused' | 'page_failed';

export type FeedRead = {
  readonly feed: RegulatoryFeed;
  readonly acts: readonly VerifiedAct[];
  readonly dropped: Readonly<Record<string, number>>;
  readonly pages: number;
  readonly stop: FeedStop;
};

const PAGE_MAX_BYTES = 5 * 1024 * 1024;

async function bodyOf(ctx: RunContext, result: FetchResult): Promise<string | null> {
  if (result.kind !== 'ok') return null;
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  return bytes === null ? null : decodeText(bytes);
}

/**
 * Reads one feed's pages through the fetcher (robots.txt read and recorded, the host's lock, pace
 * and day's count shared by every process, D-796), newest first. A paged list stops after a page
 * that has no act in the window; a 404 page (a year not yet published) is counted and passed; the
 * read stops when the host
 * refuses or answers a challenge (every act read so far stands, the rest waits for the next run).
 */
export async function readFeed(
  ctx: RunContext,
  feed: RegulatoryFeed,
  opts: {
    readonly sources: readonly SourceEntry[];
    readonly from?: string;
  },
): Promise<FeedRead> {
  const { bump, done } = counter();
  const registration = feedRegistration(feed, opts.sources);
  if (registration !== 'registered') {
    bump(`feed_${registration}`);
    return { feed, acts: [], dropped: done(), pages: 0, stop: 'not_registered' };
  }
  const window = { from: opts.from ?? REGULATORY_FROM, today: ctx.today };
  const acts: VerifiedAct[] = [];
  let pages = 0;
  let stop: FeedStop = 'done';
  for (const url of feed.pages(window)) {
    const result = await ctx.fetcher.fetch({
      url,
      class: 'dataset',
      maxBytes: PAGE_MAX_BYTES,
      state: feed.state,
    });
    pages += 1;
    if (result.kind === 'error' && result.status === 404) {
      bump('page_not_found');
      continue;
    }
    if (result.kind === 'disallowed' || result.kind === 'challenge') {
      bump('host_refused');
      stop = 'host_refused';
      break;
    }
    const body = await bodyOf(ctx, result);
    if (body === null || result.kind !== 'ok') {
      bump('page_failed');
      stop = 'page_failed';
      break;
    }
    const page = { finalUrl: result.finalUrl, body };
    const parsed = parseFeedPage(feed, body, result.finalUrl);
    const verified = verifyPage(feed, page, parsed, window);
    for (const [name, count] of Object.entries(verified.dropped)) bump(name, count);
    appendAll(acts, verified.acts);
    if (feed.paged && verified.inWindow === 0) break;
  }
  return { feed, acts, dropped: done(), pages, stop };
}

/** Reads every feed of the scope (`feeds` defaults to REGULATORY_FEEDS) against the register. */
export async function readRegulatoryFeeds(
  ctx: RunContext,
  input: {
    readonly scope: string;
    readonly feeds?: readonly RegulatoryFeed[];
    readonly sources?: readonly SourceEntry[];
    readonly from?: string;
  },
): Promise<FeedRead[]> {
  const sources = input.sources ?? (await loadSources());
  const reads: FeedRead[] = [];
  for (const feed of input.feeds ?? REGULATORY_FEEDS) {
    if (feed.state !== input.scope) continue;
    const from = input.from;
    reads.push(await readFeed(ctx, feed, from === undefined ? { sources } : { sources, from }));
  }
  return reads;
}

// --- output ---

const RegulatoryKeySchema = z
  .string()
  .max(300)
  .regex(/^reg:[A-Z]{2}:(puc_order|ag_opinion|ag_release):\S+$/u);

const SourceText = (max: number) => z.string().min(1).max(max);
const HttpsUrl = z
  .string()
  .max(2000)
  .regex(/^https:\/\/[^\s]+$/u);

/** One regulatory record: a commission's order or an attorney general's opinion or release. */
export const RegulatoryRecordSchema = z
  .strictObject({
    key: RegulatoryKeySchema,
    family: z.enum(RECORD_FAMILIES),
    state: StateCodeSchema,
    /** The acting office's key; for a commission, each of its seats' offices, in byte order. */
    office_keys: z.array(z.string().min(1).max(120)).min(1).max(20),
    /** The holder on the date by the holder rule for an office of one holder; null otherwise. */
    person_key: z.string().min(1).max(300).nullable(),
    holder_basis: z.literal('term_dates').nullable(),
    number: SourceText(40).nullable(),
    docket: SourceText(40).nullable(),
    title: SourceText(2000),
    action_date: IsoDateSchema,
    action_text: SourceText(500),
    source_url: HttpsUrl,
    document_url: HttpsUrl.nullable(),
    feed_id: z.string().min(1).max(100),
    checked_at: z.iso.datetime(),
  })
  .refine((row) => (row.person_key === null) === (row.holder_basis === null), {
    message: 'a holder has its basis',
  });
export type RegulatoryRecord = z.infer<typeof RegulatoryRecordSchema>;

const Count = z.int().min(0);

/** The run report of one scope: counts only, never a name or a record's words. */
export const RegulatoryReportSchema = z.strictObject({
  scope: StateCodeSchema,
  feeds: z.record(
    z.string(),
    z.strictObject({
      stop: z.enum(['done', 'not_registered', 'host_refused', 'page_failed']),
      pages: Count,
      kept: Count,
    }),
  ),
  by_family: z.record(z.enum(REGULATORY_FAMILIES), Count),
  dropped: z.record(ExecutiveCounterSchema, Count),
});
export type RegulatoryReport = z.infer<typeof RegulatoryReportSchema>;

export type RegulatoryOutput = {
  /** Governors' executive orders as B-executive_actions rows, with the queues and their report. */
  readonly executive: ExecutiveOutput;
  readonly records: readonly RegulatoryRecord[];
  readonly report: RegulatoryReport;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The order number as an executive key's reference: the number as written, no white space. */
function orderRef(act: VerifiedAct): string | null {
  return act.number !== null && act.number !== '' && !/\s/u.test(act.number) ? act.number : null;
}

/** A regulatory record's key reference: the number, the docket and day, or the link's path. */
function recordRef(act: VerifiedAct): string {
  if (act.family === 'ag_opinion' && act.number !== null) return act.number;
  if (act.family === 'puc_order' && act.docket !== null) {
    const file = new URL(act.documentUrl ?? act.url).pathname.split('/').pop() ?? '';
    return `${act.docket}@${act.date}:${file}`;
  }
  return new URL(act.url).pathname;
}

function governorDraft(act: VerifiedAct, officeKey: string): ExecutiveDraft | null {
  const ref = orderRef(act);
  if (ref === null) return null;
  return {
    scope: act.state,
    kind: 'executive_order',
    ref,
    officeKey,
    namedActor: null,
    measureKey: null,
    identifier: act.identifier,
    title: act.title,
    date: act.date,
    actionText: act.actionText,
    number: act.number,
    agreementModel: null,
    sourceUrl: act.url,
    documentUrl: act.documentUrl,
  };
}

function textOrNull(value: string | null, max: number): string | null {
  if (value === null) return null;
  const cleaned = cutAtSpace(cleanSourceText(value), max);
  return cleaned === '' ? null : cleaned;
}

/**
 * One state scope's output of its feeds' reads: governors' orders through the executive builder
 * (rows, holder on the date, conflicts queue, report), the other families as regulatory records
 * tied to the state's one office of the feed's type (a commission: each of its offices). A family
 * whose office the bundle lacks, or holds more than once for an office of one holder, gives no
 * records and is counted; nothing is guessed. Records are sorted by key; a later act with a key
 * already written is counted `duplicate_key`.
 */
export function buildRegulatoryOutput(
  index: HolderIndex,
  input: {
    readonly scope: string;
    readonly reads: readonly FeedRead[];
    readonly checkedAt: string;
  },
): RegulatoryOutput {
  const { bump, done } = counter();
  const drafts: ExecutiveDraft[] = [];
  const records = new Map<string, RegulatoryRecord>();
  const byFamily: Record<RegulatoryFamily, number> = {
    governor_executive_order: 0,
    puc_order: 0,
    ag_opinion: 0,
    ag_release: 0,
  };
  const feeds: RegulatoryReport['feeds'] = {};
  for (const read of input.reads) {
    if (read.feed.state !== input.scope) {
      throw new Error('a feed read of another scope');
    }
    for (const [name, count] of Object.entries(read.dropped))
      bump(`${name}:${read.feed.id}`, count);
    const offices = findOffices(index, {
      officeTypeId: read.feed.officeTypeId,
      state: read.feed.state,
    });
    const single = offices.length === 1 ? (offices[0] ?? null) : null;
    const isCommission = read.feed.officeTypeId === UTILITY_COMMISSION_OFFICE_TYPE;
    let kept = 0;
    for (const act of read.acts) {
      if (offices.length === 0 || offices.length > 20 || (!isCommission && single === null)) {
        bump(`${offices.length === 0 ? 'no_office' : 'several_offices'}:${read.feed.id}`);
        continue;
      }
      if (act.family === 'governor_executive_order') {
        const draft = single === null ? null : governorDraft(act, single);
        if (draft === null) {
          bump(`order_without_number:${read.feed.id}`);
          continue;
        }
        drafts.push(draft);
        kept += 1;
        continue;
      }
      const family = act.family;
      const holder =
        single !== null && !isCommission ? resolveHolder(index, single, act.date, null) : null;
      const candidate = {
        key: `reg:${act.state}:${family}:${recordRef(act)}`,
        family,
        state: act.state,
        office_keys: isCommission ? offices : [single ?? ''],
        person_key: holder?.personKey ?? null,
        holder_basis: holder?.personKey == null ? null : ('term_dates' as const),
        number: textOrNull(act.number, 40),
        docket: textOrNull(act.docket, 40),
        title: cutAtSpace(cleanSourceText(act.title), 2000),
        action_date: act.date,
        action_text: cutAtSpace(cleanSourceText(act.actionText), 500),
        source_url: act.url,
        document_url: act.documentUrl,
        feed_id: act.feedId,
        checked_at: input.checkedAt,
      };
      const parsed = RegulatoryRecordSchema.safeParse(candidate);
      if (!parsed.success) {
        bump(`invalid_record:${read.feed.id}`);
        continue;
      }
      if (records.has(parsed.data.key)) {
        bump(`duplicate_key:${read.feed.id}`);
        continue;
      }
      records.set(parsed.data.key, parsed.data);
      byFamily[family] += 1;
      kept += 1;
    }
    feeds[read.feed.id] = { stop: read.stop, pages: read.pages, kept };
  }
  const executive = buildExecutiveOutput(index, {
    scope: input.scope,
    drafts,
    checkedAt: input.checkedAt,
  });
  byFamily.governor_executive_order = executive.rows.length;
  const report = RegulatoryReportSchema.parse({
    scope: input.scope,
    feeds,
    by_family: byFamily,
    dropped: done(),
  });
  return {
    executive,
    records: [...records.values()].sort((a, b) => byteOrder(a.key, b.key)),
    report,
  };
}

// --- county executives' vetoes ---

/**
 * The holder index as the mayoral veto reader should see it to place a Legistar client at its
 * county's `county-executive` office: each such office reads as the jurisdiction's executive, and
 * no other office does. Every office keeps its jurisdiction, so a client's state is found as
 * before.
 */
export function countyExecutiveView(index: HolderIndex): HolderIndex {
  const offices = new Map<string, HolderOffice>();
  for (const [key, office] of index.offices) {
    offices.set(key, {
      ...office,
      officeTypeId:
        office.officeTypeId === COUNTY_EXECUTIVE_OFFICE_TYPE
          ? MAYOR_OFFICE_TYPE
          : office.officeTypeId === MAYOR_OFFICE_TYPE
            ? `${MAYOR_OFFICE_TYPE}:not-read`
            : office.officeTypeId,
    });
  }
  return { ...index, offices };
}

/** A counter of the mayoral reader, named for the county executive it was pointed at. */
function countyCounter(name: string): string {
  return name.replace(/mayor/gu, 'county_executive');
}

/**
 * One state scope's county executives' vetoes: the Legistar clients with the `executive_actions`
 * key (their verified veto statuses and action names) whose jurisdiction holds exactly one
 * `county-executive` office, read by the mayoral veto reader (its window, request budget, host
 * stops and per-client failures) and tied to that office, with the holder on each date by the
 * holder rule over the real index. A city client is not read here; a county with no county
 * executive gives no rows.
 */
export async function buildCountyExecutiveVetoes(
  ctx: RunContext,
  input: {
    readonly scope: string;
    readonly index: HolderIndex;
    readonly clients: LegistarClientsFile;
    readonly since?: string | null;
    readonly budget?: number | null;
  },
): Promise<{ output: ExecutiveOutput; read: LocalVetoRead }> {
  const view = countyExecutiveView(input.index);
  const read = await readLocalVetoes(ctx, { ...input, index: view });
  const dropped: Record<string, number> = {};
  for (const [name, count] of Object.entries(read.dropped)) {
    dropped[countyCounter(name)] = count;
  }
  const output = buildExecutiveOutput(input.index, {
    scope: input.scope,
    drafts: read.drafts,
    checkedAt: ctx.now.toISOString(),
    dropped,
  });
  return { output, read: { ...read, dropped } };
}
