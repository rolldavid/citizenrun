// A headless browser for form-driven sources only (D-325 class b): pages whose list a visitor gets
// by pressing an export control. Images, fonts and media are never loaded. Every request the page
// makes passes `decideRoute`, so forbidden hosts, the host slot and the daily cap hold for each of
// them (D-331); robots.txt is read but refuses nothing (D-982); a challenge, including one served in
// place of robots.txt, stops the host as the fetcher's own requests do (D-087).
import { load } from 'cheerio';
import { chromium } from 'playwright';
import type { Browser, BrowserContext, Locator, Page, Request, Route } from 'playwright';
import type { Logger } from '@citizenrun/shared';
import { isChallenge } from './challenge.ts';
import type { PipelineFetcher, RobotsRecordValue } from './fetcher.ts';
import { DailyCapError } from './rate.ts';

/** Wait for the export's download (rule 10's page limit). */
export const DOWNLOAD_TIMEOUT_MS = 120_000;
/** Page loads take at most this long (rule 10). */
export const PAGE_LOAD_TIMEOUT_MS = 120_000;
/** How long a form step waits for the page's own requests to go quiet after a choice or a press. */
export const SETTLE_TIMEOUT_MS = 15_000;
/** The most bytes an export may hold (the download limit of PIPE-fetch). */
export const EXPORT_MAX_BYTES = 200_000_000;
/**
 * The longest a request of the page holds its host's slot. A request the browser never reports as
 * finished (one still open when its page closes, or a long poll) gives the slot back then.
 */
export const SLOT_HOLD_MAX_MS = 120_000;

const ABORTED_TYPES: ReadonlySet<string> = new Set(['image', 'font', 'media']);

/** What the route handler needs to know about one request the page makes. */
export type RouteRequest = {
  readonly url: string;
  readonly resourceType: string;
  /** Whether the page that made the request has closed; read once the host slot is granted. */
  readonly pageClosed?: () => boolean;
};

/** The parts of the fetcher the route decision uses. */
export type RouteDeps = Pick<PipelineFetcher, 'isForbidden' | 'robotsFor' | 'acquireHostSlot'>;

export type RouteAbortReason =
  | 'resource_type'
  | 'not_https'
  | 'forbidden'
  | 'refused_path'
  | 'other_host'
  | 'page_closed'
  | 'challenge'
  | 'daily_cap';

export type RouteDecision =
  | { readonly action: 'abort'; readonly reason: RouteAbortReason }
  | {
      readonly action: 'continue';
      readonly release: () => void;
      /** What robots.txt says of the request, for the record (D-982). */
      readonly robots: RobotsRecordValue;
    };

function abort(reason: RouteAbortReason): RouteDecision {
  return { action: 'abort', reason };
}

/**
 * Paths a source asks the session never to request: `path` is the request's path and query. True
 * refuses the request.
 */
export type RefusePath = (host: string, path: string) => boolean;

/**
 * The route handler's decision for one request: aborted when it is an image, font or media
 * request, not https, to a host outside `hosts` (when given), to a forbidden host, a path
 * `refusePath` refuses or a host whose robots.txt answered a challenge (robots.txt itself refuses
 * nothing, D-982); otherwise it continues once the host's slot is
 * granted, and `release` gives the slot back when the request ends. A request whose page closed while
 * it waited for the slot gives the slot back at once and is aborted.
 */
export async function decideRoute(
  request: RouteRequest,
  deps: RouteDeps,
  refusePath?: RefusePath,
  hosts?: ReadonlySet<string>,
): Promise<RouteDecision> {
  if (ABORTED_TYPES.has(request.resourceType)) {
    return abort('resource_type');
  }
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return abort('not_https');
  }
  if (url.protocol !== 'https:') {
    return abort('not_https');
  }
  const host = url.hostname.toLowerCase();
  if (hosts !== undefined && !hosts.has(host)) {
    return abort('other_host');
  }
  if (deps.isForbidden(host)) {
    return abort('forbidden');
  }
  if (refusePath?.(host, `${url.pathname}${url.search}`) === true) {
    return abort('refused_path');
  }
  const { verdict, decision } = await deps.robotsFor(url.href);
  let robots: RobotsRecordValue;
  switch (verdict.kind) {
    case 'challenge':
      return abort('challenge');
    case 'rules':
      robots = decision === 'disallowed' ? 'disallowed_read' : 'allowed';
      break;
    case 'absent':
      robots = 'absent';
      break;
    case 'unavailable':
      robots = 'unavailable';
      break;
  }
  try {
    const release = await deps.acquireHostSlot(host);
    if (request.pageClosed?.() === true) {
      // Nothing will report this request finished, so the slot would be held until it times out.
      release();
      return abort('page_closed');
    }
    return { action: 'continue', release, robots };
  } catch (error) {
    if (error instanceof DailyCapError) {
      return abort('daily_cap');
    }
    throw error;
  }
}

/** How a browser export ended when it saved nothing. Its reason never holds a URL. */
export class BrowserExportError extends Error {
  override readonly name = 'BrowserExportError';
  readonly result: 'disallowed' | 'challenge' | 'error';
  readonly reason: string;

  constructor(result: 'disallowed' | 'challenge' | 'error', reason: string) {
    super(`${result}: ${reason}`);
    this.result = result;
    this.reason = reason;
  }
}

/** What an aborted main document means for the export. */
export function mainDocumentError(reason: RouteAbortReason | 'failed'): BrowserExportError {
  switch (reason) {
    case 'challenge':
      return new BrowserExportError('challenge', 'robots_challenge');
    case 'refused_path':
      return new BrowserExportError('disallowed', 'refused_path');
    case 'daily_cap':
    case 'not_https':
      return new BrowserExportError('disallowed', reason);
    case 'forbidden':
    case 'other_host':
      return new BrowserExportError('disallowed', 'blocked_host');
    case 'page_closed':
    case 'resource_type':
    case 'failed':
      return new BrowserExportError('error', 'load');
  }
}

const POSITIVE_INTEGER = /^[1-9]\d{0,9}$/;
const FOUR_DIGITS = /(?<!\d)\d{4}(?!\d)/g;

/**
 * The election ids of a page's election list (PIPE-snapshot-archiver): the element
 * `electionSelect` selects, else the first `select` whose id or name contains `lection`; the values
 * of its options that are positive integers and whose label holds a four-digit year not earlier
 * than `year`, in page order. A given selector that matches no `select` is `election_select`.
 */
export function electionIdsFromHtml(
  html: string,
  electionSelect: string | null,
  year: number,
): readonly number[] {
  const $ = load(html);
  let list;
  if (electionSelect !== null) {
    try {
      list = $(electionSelect).filter('select').first();
    } catch {
      throw new BrowserExportError('error', 'election_select');
    }
    if (list.length === 0) {
      throw new BrowserExportError('error', 'election_select');
    }
  } else {
    list = $('select')
      .filter((_index, element) => {
        const id = $(element).attr('id') ?? '';
        const name = $(element).attr('name') ?? '';
        return /lection/i.test(id) || /lection/i.test(name);
      })
      .first();
  }
  const ids: number[] = [];
  list.find('option').each((_index, element) => {
    const option = $(element);
    const value = (option.attr('value') ?? option.text()).trim();
    if (!POSITIVE_INTEGER.test(value)) {
      return;
    }
    const label = option.attr('label') ?? option.text();
    const years = [...label.matchAll(FOUR_DIGITS)].map((match) => Number(match[0]));
    if (!years.some((found) => found >= year)) {
      return;
    }
    const id = Number(value);
    if (!ids.includes(id)) {
      ids.push(id);
    }
  });
  return ids;
}

export interface BrowserSession {
  readElectionIds(
    pageUrl: string,
    state: string,
    electionSelect: string | null,
  ): Promise<readonly number[]>;
  exportDownload(opts: {
    pageUrl: string;
    buttonText: string;
    state: string;
  }): Promise<ExportResult>;
  close(): Promise<void>;
}

/** One option of a page's select, its label as the page shows it. */
export type SelectOption = { readonly value: string; readonly label: string };
/** An option to choose in a select, by its value. */
export type Choice = { readonly select: string; readonly value: string };
/** A download an export control started. */
export type ExportResult = {
  bytes: Uint8Array;
  suggestedName: string;
  finalUrl: string;
  status: number;
};
/** One page of a results table: the page's URL at that moment and the table's outer HTML. */
export type TablePage = { readonly url: string; readonly html: string };

export type TablePagesOptions = {
  choices: readonly Choice[];
  /** The table element's selector. */
  table: string;
  /** The page-size select and the option to choose in it, or null when the page has none. */
  pageSize: Choice | null;
  /** The visible text of the page's own next control, or null when the table is one page. */
  nextText: string | null;
  maxPages: number;
  /**
   * Controls pressed by their visible text, in order, after the choices and before the first table
   * read (an office chooser's "Select All", then its view control). None when absent.
   */
  presses?: readonly string[];
};

/**
 * The form steps of a session, for a list a visitor gets by choosing options and then pressing an
 * export control or paging a results table (the Texas and Louisiana lists). A select is changed only
 * by choosing one of its existing options, never by typing (7.1 rule 2).
 */
export interface FormBrowserSession extends BrowserSession {
  readSelectOptions(opts: {
    pageUrl: string;
    state: string;
    select: string;
  }): Promise<readonly SelectOption[]>;
  exportAfterChoices(opts: {
    pageUrl: string;
    state: string;
    choices: readonly Choice[];
    buttonText: string;
    /** Controls pressed by their visible text, in order, after the choices and before the export control. */
    presses?: readonly string[];
  }): Promise<ExportResult>;
  readTablePages(
    opts: { pageUrl: string; state: string } & TablePagesOptions,
  ): Promise<readonly TablePage[]>;
}

/** The page operations the form steps use: a page of the session, or a fake in a test. */
export interface FormPage {
  url(): string;
  /** The page's HTML as it now stands. */
  content(): Promise<string>;
  /** Chooses the option whose value is `value` in the select `select`, as a visitor does. */
  selectOption(select: string, value: string): Promise<void>;
  /** Whether the page has an enabled control whose visible text is `text`. */
  hasControl(text: string): Promise<boolean>;
  /** Waits for a control whose visible text is `text` to be on the page; returns when it is or the wait ends. */
  waitForControl(text: string): Promise<void>;
  /** Waits for an element `selector` matches to be on the page; returns when it is or the wait ends. */
  waitFor(selector: string): Promise<void>;
  /** Presses the control whose visible text is `text` and waits for the page to settle. */
  press(text: string): Promise<void>;
  /** Presses the control whose visible text is `text` and returns the download it starts. */
  pressForDownload(text: string): Promise<ExportResult>;
}

/** The first element `selector` matches in `html`, as cheerio holds it; `code` when none or invalid. */
function firstMatch(html: string, selector: string, code: string) {
  const $ = load(html);
  let found;
  try {
    found = $(selector).first();
  } catch {
    throw new BrowserExportError('error', code);
  }
  if (found.length === 0) {
    throw new BrowserExportError('error', code);
  }
  return { $, found };
}

/** The options of the select `select` in `html`, in page order; `select` when there is none. */
export function selectOptionsFromHtml(html: string, select: string): readonly SelectOption[] {
  const { $, found } = firstMatch(html, select, 'select');
  if (!found.is('select')) {
    throw new BrowserExportError('error', 'select');
  }
  const options: SelectOption[] = [];
  found.find('option').each((_index, element) => {
    const option = $(element);
    const label = (option.attr('label') ?? option.text()).replace(/\s+/g, ' ').trim();
    options.push({ value: option.attr('value') ?? option.text().trim(), label });
  });
  return options;
}

/** The outer HTML of the first element `table` matches in `html`, or null when none does. */
export function tableHtmlFrom(html: string, table: string): string | null {
  try {
    const { $, found } = firstMatch(html, table, 'table');
    return $.html(found);
  } catch {
    return null;
  }
}

/** The options of a select on the page. */
export async function readSelectOptionsOn(
  page: FormPage,
  select: string,
): Promise<readonly SelectOption[]> {
  return selectOptionsFromHtml(await page.content(), select);
}

/** Chooses each option in order; a value the select does not offer is `select_option`. */
export async function chooseOptions(page: FormPage, choices: readonly Choice[]): Promise<void> {
  for (const choice of choices) {
    const options = await readSelectOptionsOn(page, choice.select);
    if (!options.some((option) => option.value === choice.value)) {
      throw new BrowserExportError('error', 'select_option');
    }
    await page.selectOption(choice.select, choice.value);
  }
}

/** Presses each control in order, each once it is on the page (a list the page loads after a choice). */
export async function pressInOrder(page: FormPage, presses: readonly string[]): Promise<void> {
  for (const text of presses) {
    await page.waitForControl(text);
    await page.press(text);
  }
}

/** Chooses the options, presses the `presses` controls in order, then presses the export control and returns its download. */
export async function exportAfterChoicesOn(
  page: FormPage,
  choices: readonly Choice[],
  buttonText: string,
  presses: readonly string[] = [],
): Promise<ExportResult> {
  await chooseOptions(page, choices);
  await pressInOrder(page, presses);
  return page.pressForDownload(buttonText);
}

/**
 * Chooses the options, presses the `presses` controls in order (each once it is on the page, then
 * waits for the table to appear), chooses the page size, then keeps the table page by page, pressing the page's own next control while it is there. A press that
 * leaves the table as it was ends the reading; a table that still has a next page after `maxPages`
 * pages is `max_pages`, so a list is never cut short without a word.
 */
export async function readTablePagesOn(
  page: FormPage,
  opts: TablePagesOptions,
): Promise<readonly TablePage[]> {
  if (!Number.isInteger(opts.maxPages) || opts.maxPages < 1) {
    throw new RangeError('maxPages is a whole number of at least 1');
  }
  await chooseOptions(page, opts.choices);
  const presses = opts.presses ?? [];
  await pressInOrder(page, presses);
  if (presses.length > 0) {
    // A pressed control may load the table after the press has settled.
    await page.waitFor(opts.table);
  }
  if (opts.pageSize !== null) {
    await chooseOptions(page, [opts.pageSize]);
  }
  const pages: TablePage[] = [];
  for (;;) {
    const html = tableHtmlFrom(await page.content(), opts.table);
    if (html === null) {
      throw new BrowserExportError('error', 'table');
    }
    if (pages.at(-1)?.html === html) {
      break;
    }
    pages.push({ url: page.url(), html });
    if (opts.nextText === null || !(await page.hasControl(opts.nextText))) {
      break;
    }
    if (pages.length >= opts.maxPages) {
      throw new BrowserExportError('error', 'max_pages');
    }
    await page.press(opts.nextText);
  }
  return pages;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** Whether the page that made `request` has closed (false when the request has no page). */
function pageOfRequestClosed(request: Request): boolean {
  try {
    return request.frame().page().isClosed();
  } catch {
    return false;
  }
}

/**
 * The download a press starts: on the page itself, or in a pop-up the press opens (a form posted to
 * a new window). Rejects only when neither gives one.
 */
export function downloadOnPageOrPopup<D>(
  onPage: Promise<D>,
  popup: Promise<{ download(): Promise<D> }>,
): Promise<D> {
  return Promise.any([onPage, popup.then((opened) => opened.download())]);
}

function isMainDocument(request: Request): boolean {
  try {
    return request.isNavigationRequest() && request.frame().parentFrame() === null;
  } catch {
    // A service worker's request has no frame.
    return false;
  }
}

/** Reads a download's stream into memory, refusing more than `max` bytes. */
async function readCapped(
  stream: NodeJS.ReadableStream & { destroy(): void },
  max: number,
): Promise<Uint8Array | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buffer.byteLength;
    if (total > max) {
      stream.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * Opens one headless Chromium context with the fetcher's user agent, downloads accepted and no
 * stored state. A request `refusePath` refuses is aborted and ends the step as `refused_path`. With
 * `hosts`, a request to any other host (a page's analytics) is aborted without being sent. The
 * caller closes the session.
 */
export async function openBrowserSession(
  fetcher: PipelineFetcher,
  log: Logger,
  opts: { refusePath?: RefusePath; hosts?: readonly string[] } = {},
): Promise<FormBrowserSession> {
  const hosts =
    opts.hosts === undefined ? undefined : new Set(opts.hosts.map((host) => host.toLowerCase()));
  const browser: Browser = await chromium.launch({ headless: true });
  let context: BrowserContext;
  try {
    context = await browser.newContext({
      userAgent: fetcher.userAgent,
      acceptDownloads: true,
      javaScriptEnabled: true,
      // A service worker's requests would bypass the route below.
      serviceWorkers: 'block',
    });
  } catch (error) {
    await browser.close();
    throw error;
  }
  const held = new Map<Request, { give: () => void; timer: ReturnType<typeof setTimeout> }>();
  const statuses = new Map<string, number>();
  // The reason the current page's main document was refused, if it was.
  let mainAbort: RouteAbortReason | 'failed' | null = null;
  // Whether any request of the current page was refused by `refusePath`.
  let pathRefused = false;
  // The status of the current page's latest main document, a postback's included.
  let mainStatus: number | null = null;
  // Read through functions: the route handler sets them while a page call is awaited.
  const refusedMain = (): RouteAbortReason | 'failed' | null => mainAbort;
  const refusedPath = (): boolean => pathRefused;
  const lastMainStatus = (): number | null => mainStatus;

  const release = (request: Request): void => {
    const slot = held.get(request);
    if (slot !== undefined) {
      held.delete(request);
      clearTimeout(slot.timer);
      slot.give();
    }
  };

  /** Pages are used one at a time, so once a page is closed none of its requests holds a slot. */
  const releaseAll = (): void => {
    for (const request of [...held.keys()]) {
      release(request);
    }
  };

  const closePage = async (page: Page): Promise<void> => {
    try {
      await page.close();
    } finally {
      releaseAll();
    }
  };

  const handle = async (route: Route): Promise<void> => {
    const request = route.request();
    const main = isMainDocument(request);
    let decision: RouteDecision;
    try {
      decision = await decideRoute(
        {
          url: request.url(),
          resourceType: request.resourceType(),
          pageClosed: () => pageOfRequestClosed(request),
        },
        fetcher,
        opts.refusePath,
        hosts,
      );
    } catch {
      if (main) {
        mainAbort = 'failed';
      }
      await route.abort('failed').catch(() => undefined);
      return;
    }
    if (decision.action === 'abort') {
      if (main) {
        mainAbort = decision.reason;
      }
      if (decision.reason === 'refused_path') {
        pathRefused = true;
      }
      if (decision.reason !== 'resource_type') {
        log.info('browser.request_refused', {
          host: hostOf(request.url()),
          resourceType: request.resourceType(),
          reason: decision.reason,
        });
      }
      await route.abort('blockedbyclient').catch(() => undefined);
      return;
    }
    if (decision.robots === 'disallowed_read') {
      // Recorded, never refused (D-982).
      log.info('browser.request_read', {
        host: hostOf(request.url()),
        resourceType: request.resourceType(),
        robots: decision.robots,
      });
    }
    const timer = setTimeout(() => {
      release(request);
    }, SLOT_HOLD_MAX_MS);
    timer.unref();
    held.set(request, { give: decision.release, timer });
    try {
      await route.continue();
    } catch {
      release(request);
    }
  };

  // Routed on the context, so pop-ups and the download request are covered too.
  await context.route('**/*', handle);
  context.on('requestfinished', release);
  context.on('requestfailed', release);
  context.on('response', (response) => {
    statuses.set(response.url(), response.status());
    if (isMainDocument(response.request())) {
      mainStatus = response.status();
    }
  });

  /** Ends the step when the page was refused, by the route decision or by a challenge page. */
  const checkPage = async (page: Page, state: string): Promise<void> => {
    const refused = refusedMain();
    if (refused !== null) {
      throw mainDocumentError(refused);
    }
    if (refusedPath()) {
      throw new BrowserExportError('disallowed', 'refused_path');
    }
    const status = lastMainStatus();
    if (status === null || (status >= 200 && status < 300)) {
      return;
    }
    let text = '';
    try {
      text = await page.content();
    } catch {
      text = '';
    }
    if (isChallenge(status, text) || status === 403) {
      await fetcher.reportChallenge(hostOf(page.url()), status, {
        url: page.url(),
        class: 'adapter',
        state,
        purpose: 'cache',
      });
      throw new BrowserExportError('challenge', `http_${String(status)}`);
    }
    throw new BrowserExportError('error', `http_${String(status)}`);
  };

  /** Loads a page; a refused main document or a challenge ends the export. */
  const loadPage = async (pageUrl: string, state: string): Promise<Page> => {
    mainAbort = null;
    pathRefused = false;
    mainStatus = null;
    statuses.clear();
    const page = await context.newPage();
    let response;
    try {
      response = await page.goto(pageUrl, { waitUntil: 'load', timeout: PAGE_LOAD_TIMEOUT_MS });
    } catch {
      await closePage(page);
      throw mainDocumentError(refusedMain() ?? 'failed');
    }
    if (response === null) {
      await closePage(page);
      throw new BrowserExportError('error', 'load');
    }
    const status = response.status();
    let text = '';
    try {
      text = await response.text();
    } catch {
      text = '';
    }
    if (isChallenge(status, text) || status === 403) {
      await fetcher.reportChallenge(hostOf(pageUrl), status, {
        url: pageUrl,
        class: 'adapter',
        state,
        purpose: 'cache',
      });
      await closePage(page);
      throw new BrowserExportError('challenge', `http_${String(status)}`);
    }
    if (status < 200 || status >= 300) {
      await closePage(page);
      throw new BrowserExportError('error', `http_${String(status)}`);
    }
    mainAbort = null;
    if (refusedPath()) {
      await closePage(page);
      throw new BrowserExportError('disallowed', 'refused_path');
    }
    return page;
  };

  const findControl = async (page: Page, text: string): Promise<Locator | null> => {
    const candidates = [
      page.getByRole('button', { name: text }),
      page.getByRole('link', { name: text }),
      page.getByText(text, { exact: true }),
      // An image-style submit control whose only name is its title (a grid's export icon).
      page.getByTitle(text, { exact: true }),
    ];
    for (const candidate of candidates) {
      if ((await candidate.count()) > 0) {
        return candidate.first();
      }
    }
    return null;
  };

  /** A control is off when it, or an element around it, is disabled or marked disabled. */
  const isOff = async (control: Locator): Promise<boolean> => {
    if (!(await control.isEnabled())) {
      return true;
    }
    if ((await control.getAttribute('aria-disabled')) === 'true') {
      return true;
    }
    const marked = control.locator(
      'xpath=ancestor-or-self::*[contains(concat(" ", normalize-space(@class), " "), " disabled ")]',
    );
    return (await marked.count()) > 0;
  };

  /** Waits for the page's own requests after a choice or a press, then checks it was not refused. */
  const settle = async (page: Page, state: string): Promise<void> => {
    await page.waitForLoadState('load', { timeout: PAGE_LOAD_TIMEOUT_MS }).catch(() => undefined);
    await page
      .waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT_MS })
      .catch(() => undefined);
    await checkPage(page, state);
  };

  /** Presses the control and reads the download it starts into memory. */
  const pressForDownload = async (page: Page, buttonText: string): Promise<ExportResult> => {
    const control = await findControl(page, buttonText);
    if (control === null) {
      throw new BrowserExportError('error', 'export_control');
    }
    // Never typed into: the control is pressed as a visitor presses it (7.1 rule 2).
    const popups: Page[] = [];
    const waiting = downloadOnPageOrPopup(
      page.waitForEvent('download', { timeout: DOWNLOAD_TIMEOUT_MS }),
      page.waitForEvent('popup', { timeout: DOWNLOAD_TIMEOUT_MS }).then((popup) => {
        popups.push(popup);
        return {
          download: () => popup.waitForEvent('download', { timeout: DOWNLOAD_TIMEOUT_MS }),
        };
      }),
    );
    waiting.catch(() => undefined);
    const closePopups = async (): Promise<void> => {
      for (const popup of popups) {
        await popup.close().catch(() => undefined);
      }
    };
    try {
      await control.click();
    } catch {
      throw new BrowserExportError('error', 'click');
    }
    let download;
    try {
      download = await waiting;
    } catch {
      await closePopups();
      if (refusedPath()) {
        throw new BrowserExportError('disallowed', 'refused_path');
      }
      const refused = refusedMain();
      throw refused === null
        ? new BrowserExportError('error', 'no_download')
        : mainDocumentError(refused);
    }
    let bytes: Uint8Array | null;
    try {
      const stream = await download.createReadStream();
      bytes = await readCapped(stream, EXPORT_MAX_BYTES);
    } finally {
      await closePopups();
    }
    if (bytes === null) {
      await download.cancel();
      await download.delete().catch(() => undefined);
      throw new BrowserExportError('error', 'too_large');
    }
    const finalUrl = download.url();
    const suggestedName = download.suggestedFilename();
    await download.delete();
    // A download event follows a successful answer; its status is read when the page saw it.
    const status = statuses.get(finalUrl) ?? 200;
    return { bytes, suggestedName, finalUrl, status };
  };

  /** The form steps' view of a page of this session. */
  const formPage = (page: Page, state: string): FormPage => ({
    url: () => page.url(),
    content: () => page.content(),
    async selectOption(select, value) {
      try {
        await page
          .locator(select)
          .first()
          .selectOption({ value }, { timeout: PAGE_LOAD_TIMEOUT_MS });
      } catch {
        await checkPage(page, state);
        throw new BrowserExportError('error', 'select_option');
      }
      await settle(page, state);
    },
    async hasControl(text) {
      const control = await findControl(page, text);
      return control !== null && !(await isOff(control));
    },
    async waitForControl(text) {
      await page
        .getByRole('button', { name: text })
        .or(page.getByRole('link', { name: text }))
        .or(page.getByText(text, { exact: true }))
        .or(page.getByTitle(text, { exact: true }))
        .first()
        .waitFor({ state: 'attached', timeout: PAGE_LOAD_TIMEOUT_MS })
        .catch(() => undefined);
      await checkPage(page, state);
    },
    async waitFor(selector) {
      try {
        await page
          .locator(selector)
          .first()
          .waitFor({ state: 'attached', timeout: PAGE_LOAD_TIMEOUT_MS });
      } catch {
        // A table that never appears is reported by the read that follows.
      }
      await checkPage(page, state);
    },
    async press(text) {
      const control = await findControl(page, text);
      if (control === null) {
        throw new BrowserExportError('error', 'control');
      }
      try {
        await control.click();
      } catch {
        throw new BrowserExportError('error', 'click');
      }
      await settle(page, state);
    },
    pressForDownload: (text) => pressForDownload(page, text),
  });

  return {
    async readElectionIds(pageUrl, state, electionSelect) {
      const page = await loadPage(pageUrl, state);
      try {
        return electionIdsFromHtml(
          await page.content(),
          electionSelect,
          new Date().getUTCFullYear(),
        );
      } finally {
        await closePage(page);
      }
    },

    async exportDownload({ pageUrl, buttonText, state }) {
      const page = await loadPage(pageUrl, state);
      try {
        return await pressForDownload(page, buttonText);
      } finally {
        await closePage(page);
      }
    },

    async readSelectOptions({ pageUrl, state, select }) {
      const page = await loadPage(pageUrl, state);
      try {
        return await readSelectOptionsOn(formPage(page, state), select);
      } finally {
        await closePage(page);
      }
    },

    async exportAfterChoices({ pageUrl, state, choices, buttonText, presses }) {
      const page = await loadPage(pageUrl, state);
      try {
        return await exportAfterChoicesOn(formPage(page, state), choices, buttonText, presses);
      } finally {
        await closePage(page);
      }
    },

    async readTablePages({ pageUrl, state, ...rest }) {
      const page = await loadPage(pageUrl, state);
      try {
        return await readTablePagesOn(formPage(page, state), rest);
      } finally {
        await closePage(page);
      }
    },

    async close() {
      releaseAll();
      await context.close();
      await browser.close();
    },
  };
}
