// The browser the pipeline reads pages with (D-325 class b, D-1005): form-driven sources whose list
// a visitor gets by pressing an export control, and the shared browser path's pages. It is an honest
// browser: the fetcher's user agent, no launch argument that changes an automation marker, no stored
// state, and service workers blocked. Images, fonts and media are never loaded. Every request the
// page makes passes `decideRoute`, so forbidden hosts, the source's refused paths, the host slot and
// the daily cap hold for each of them (D-331); robots.txt is read but refuses nothing (D-982); a
// challenge, including one served in place of robots.txt and a reload loop, stops the host as the
// fetcher's own requests do (D-087), and is never left to clear.
import { load } from 'cheerio';
import { chromium } from 'playwright';
import { schoolAsset } from './school-page.ts';
import type { Browser, BrowserContext, Locator, Page, Route } from 'playwright';
import type { Logger } from '@citizenrun/shared';
import { classifyChallenge } from './challenge.ts';
import type { ChallengeMarker } from './challenge.ts';
import type { PipelineFetcher, RobotsRecordValue } from './fetcher.ts';
import { fetchFromPage } from './browser-page.ts';
import { checkUntrusted } from './untrusted.ts';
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
  | 'daily_cap'
  | 'reload_loop';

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

/** The parts of a register row that say which paths of its hosts are never requested. */
export type RefusePathRow = {
  readonly url: string;
  readonly hosts?: readonly string[] | undefined;
  readonly refuse_paths?: readonly string[] | undefined;
};

/**
 * The register's `refuse_paths` as one `RefusePath` (D-1005): a request to a row's hosts (its
 * `hosts`, else its `url`'s host) whose path and query match one of the row's patterns, in any case,
 * is refused. Rows without `refuse_paths` refuse nothing.
 */
export function refusePathFromRows(rows: readonly RefusePathRow[]): RefusePath {
  const byHost = new Map<string, RegExp[]>();
  for (const row of rows) {
    if (row.refuse_paths === undefined || row.refuse_paths.length === 0) {
      continue;
    }
    let hosts: readonly string[];
    try {
      hosts = row.hosts ?? [new URL(row.url).hostname];
    } catch {
      continue;
    }
    const patterns = row.refuse_paths.map((source) => new RegExp(source, 'i'));
    for (const host of hosts) {
      const name = host.toLowerCase();
      byHost.set(name, [...(byHost.get(name) ?? []), ...patterns]);
    }
  }
  return (host, path) => (byHost.get(host.toLowerCase()) ?? []).some((re) => re.test(path));
}

/** Refuses what any of `checks` refuses. */
export function anyRefusePath(...checks: readonly (RefusePath | undefined)[]): RefusePath {
  const given = checks.filter((check): check is RefusePath => check !== undefined);
  return (host, path) => given.some((check) => check(host, path));
}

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
  /** The kind of challenge, when the result is one and its kind is known (7.1 rule 5). */
  readonly marker: ChallengeMarker | null;

  constructor(
    result: 'disallowed' | 'challenge' | 'error',
    reason: string,
    marker: ChallengeMarker | null = null,
  ) {
    super(`${result}: ${reason}`);
    this.result = result;
    this.reason = reason;
    this.marker = marker;
  }
}

/** What an aborted main document means for the export. */
export function mainDocumentError(reason: RouteAbortReason | 'failed'): BrowserExportError {
  switch (reason) {
    case 'challenge':
      return new BrowserExportError('challenge', 'robots_challenge');
    case 'reload_loop':
      return new BrowserExportError('challenge', 'reload_loop', 'reload_loop');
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

export type PostBack = {
  pageUrl: string;
  state: string;
  buttonText: string;
  controlId: string;
  eventTarget: string;
  relativeAction: string;
  maxBytes: number;
};

/** An export offered by a public WebForms link. Recognize the complete action
 * without evaluating its script. No typed fields, filters or login forms. */
export function postBackFields(html: string, opts: PostBack) {
  const { pageUrl, controlId, eventTarget, buttonText, relativeAction } = opts;
  const target = URL.parse(relativeAction, pageUrl);
  if (
    !target ||
    target.protocol !== 'https:' ||
    target.origin !== new URL(pageUrl).origin ||
    target.username ||
    target.password ||
    target.hash ||
    !/^[a-zA-Z0-9_]+$/.test(controlId)
  )
    return null;
  const $ = load(html),
    form = $('form'),
    link = form.find('a#' + controlId);
  const call =
    'javascript:WebForm_DoPostBackWithOptions(new WebForm_PostBackOptions("' +
    eventTarget +
    '", "", false, "", "' +
    relativeAction +
    '", false, true))';
  if (
    form.length !== 1 ||
    form.attr('method')?.toLowerCase() !== 'post' ||
    URL.parse(form.attr('action') ?? pageUrl, pageUrl)?.href !== pageUrl ||
    form.find('input[type=password]').length ||
    link.length !== 1 ||
    link.text().trim() !== buttonText ||
    link.attr('href')?.replace(/;$/, '') !== call ||
    link.attr('onclick') !== undefined
  )
    return null;
  const body = new URLSearchParams();
  for (const el of form.find('input[type=hidden][name]').toArray()) {
    const key = $(el).attr('name') ?? '';
    if (
      !/^__(?:VIEWSTATE(?:GENERATOR|FIELDCOUNT|\d+)?|EVENTVALIDATION|EVENTTARGET|EVENTARGUMENT|LASTFOCUS)$/.test(
        key,
      )
    )
      continue;
    if (body.has(key)) return null;
    body.set(key, $(el).attr('value') ?? '');
  }
  if (!body.get('__VIEWSTATE')) return null;
  body.set('__EVENTTARGET', eventTarget);
  body.set('__EVENTARGUMENT', '');
  return { url: target.href, body: body.toString() };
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
  /** A visible WebForms download link with an explicit same-origin form action. */
  exportPostBack?(opts: PostBack): Promise<ExportResult>;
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

/** The lower-case host of a URL, or '' when it is not one. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** The parts of a request the route gate reads: a Playwright request, or a test's fake. */
export interface GateRequest {
  url(): string;
  method(): string;
  resourceType(): string;
  isNavigationRequest(): boolean;
  frame(): { parentFrame(): unknown; page(): { isClosed(): boolean } };
}

/** The parts of a route the gate uses: a Playwright route, or a test's fake. */
export interface GateRoute {
  request(): GateRequest;
  abort(errorCode?: string): Promise<void>;
  continue(): Promise<void>;
  fetch?: (...args: Parameters<Route['fetch']>) => ReturnType<Route['fetch']>;
  fulfill?: Route['fulfill'];
}

/** Maximum `page_closed` refusals processed per page before fast-aborting remaining subrequests. */
export const MAX_PAGE_CLOSED_PER_PAGE = 20;

/** The page object of `request`, or null when the request has no page. */
function pageOfRequest(request: GateRequest): { isClosed(): boolean } | null {
  try {
    return request.frame().page();
  } catch {
    return null;
  }
}

/** Whether the page that made `request` has closed (false when the request has no page). */
function pageOfRequestClosed(request: GateRequest): boolean {
  try {
    return pageOfRequest(request)?.isClosed() ?? false;
  } catch {
    return false;
  }
}

function isMainDocument(request: GateRequest): boolean {
  try {
    return request.isNavigationRequest() && request.frame().parentFrame() === null;
  } catch {
    // A service worker's request has no frame.
    return false;
  }
}

/** A URL without its fragment, as the reload guard compares it. */
function withoutFragment(url: string): string {
  const at = url.indexOf('#');
  return at < 0 ? url : url.slice(0, at);
}

/**
 * The route handler of a browser context, with what it learned during the current page load or
 * form step. Every request passes `decideRoute` and holds its host's slot until it ends. A second
 * main-frame GET of the same URL within one step is a reload loop (7.1 rule 5): it is aborted, never
 * left to clear.
 */
export interface RouteGate {
  handle(route: GateRoute): Promise<void>;
  /** Gives back the slot a request holds; called when the request ends. */
  release(request: GateRequest): void;
  /**
   * Gives back the slot of a request that failed (the page aborted it). One whose route decision
   * is still pending is remembered: when the decision returns, its slot is given back at once and
   * the request is never continued.
   */
  fail(request: GateRequest): void;
  /** Gives back every slot: pages are used one at a time, so a closed page holds none. */
  releaseAll(): void;
  /** Starts a page load or a form step: the refusals and the reload count start again. */
  begin(schoolDocument?: string): void;
  /** Forgets a refused main document once its page has loaded. */
  clearMainAbort(): void;
  /** Why the step's main document was refused, if it was. */
  mainAbort(): RouteAbortReason | 'failed' | null;
  /** Whether any request of the step was refused by its path. */
  pathRefused(): boolean;
  /** Why the step's latest request to `url` was refused, or null when it was not. */
  refusalOf(url: string): RouteAbortReason | 'failed' | null;
  /** Whether the step's main document was requested twice. */
  reloadLoop(): boolean;
  /** Whether the current page hit the per-page `page_closed` refusal cap. */
  pageClosedCapReached(): boolean;
}

export type RouteGateOptions = {
  /** Paths never requested; a refused request ends a form step as `refused_path`. */
  readonly refusePath?: RefusePath | undefined;
  /** With hosts, a request to any other host (a page's analytics) is aborted without being sent. */
  readonly hosts?: readonly string[] | undefined;
};

export function createRouteGate(
  deps: RouteDeps,
  log: Logger,
  opts: RouteGateOptions = {},
): RouteGate {
  const hosts =
    opts.hosts === undefined ? undefined : new Set(opts.hosts.map((host) => host.toLowerCase()));
  const held = new Map<GateRequest, { give: () => void; timer: ReturnType<typeof setTimeout> }>();
  // Requests the page aborted, by the request itself (Playwright gives one object per request).
  const failed = new WeakSet<GateRequest>();
  const mainGets = new Map<string, number>();
  const refusals = new Map<string, RouteAbortReason | 'failed'>();
  const pageClosedByPage = new WeakMap<object, number>();
  let mainAbort: RouteAbortReason | 'failed' | null = null;
  let pathRefused = false;
  let reload = false;
  let pageClosedCount = 0;
  let schoolDocument: string | undefined;

  const release = (request: GateRequest): void => {
    const slot = held.get(request);
    if (slot !== undefined) {
      held.delete(request);
      clearTimeout(slot.timer);
      slot.give();
    }
  };

  const refuse = async (
    route: GateRoute,
    request: GateRequest,
    main: boolean,
    reason: RouteAbortReason | 'failed',
  ): Promise<void> => {
    if (main) {
      mainAbort = reason;
    }
    if (reason === 'refused_path') {
      pathRefused = true;
    }
    refusals.set(withoutFragment(request.url()), reason);
    if (reason !== 'resource_type' && reason !== 'failed') {
      log.info('browser.request_refused', {
        host: hostOf(request.url()),
        resourceType: request.resourceType(),
        reason,
      });
    }
    await route.abort(reason === 'failed' ? 'failed' : 'blockedbyclient').catch(() => undefined);
  };

  return {
    async handle(route) {
      const request = route.request();
      const main = isMainDocument(request);
      const page = pageOfRequest(request);
      if (
        (page !== null && (pageClosedByPage.get(page) ?? 0) >= MAX_PAGE_CLOSED_PER_PAGE) ||
        (pageClosedCount >= MAX_PAGE_CLOSED_PER_PAGE && pageOfRequestClosed(request))
      ) {
        if (main && mainAbort === null) {
          mainAbort = 'page_closed';
        }
        await route.abort('blockedbyclient').catch(() => undefined);
        return;
      }
      const school = schoolDocument;
      if (
        school &&
        (request.method() !== 'GET' ||
          (main ? request.url() !== school : !schoolAsset(request.url(), request.resourceType())))
      ) {
        await refuse(route, request, main, main ? 'refused_path' : 'resource_type');
        return;
      }
      if (main && request.method() === 'GET') {
        const url = withoutFragment(request.url());
        const seen = (mainGets.get(url) ?? 0) + 1;
        mainGets.set(url, seen);
        if (seen >= 2) {
          reload = true;
          await refuse(route, request, true, 'reload_loop');
          return;
        }
      }
      let decision: RouteDecision;
      try {
        decision = await decideRoute(
          {
            url: request.url(),
            resourceType: request.resourceType(),
            pageClosed: () => pageOfRequestClosed(request),
          },
          deps,
          opts.refusePath,
          hosts,
        );
      } catch {
        await refuse(route, request, main, 'failed');
        return;
      }
      if (decision.action === 'abort') {
        if (decision.reason === 'page_closed') {
          pageClosedCount += 1;
          const nextForPage =
            page === null ? pageClosedCount : (pageClosedByPage.get(page) ?? 0) + 1;
          if (page !== null) {
            pageClosedByPage.set(page, nextForPage);
          }
          if (nextForPage === MAX_PAGE_CLOSED_PER_PAGE) {
            log.info('browser.page_closed_cap', {
              host: hostOf(request.url()),
              count: MAX_PAGE_CLOSED_PER_PAGE,
            });
          }
        }
        await refuse(route, request, main, decision.reason);
        return;
      }
      if (failed.has(request)) {
        // The page aborted the request while its decision was pending: nothing will report it
        // finished, so the slot is given back now, not after SLOT_HOLD_MAX_MS.
        decision.release();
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
        if (!school) {
          await route.continue();
          return;
        }
        // Playwright normally follows a redirect without another route
        // event. Refuse it here, before any request can reach its target.
        if (!route.fetch || !route.fulfill) {
          release(request);
          await refuse(route, request, main, 'failed');
          return;
        }
        const response = await route.fetch({
          maxRedirects: 0,
          maxRetries: 0,
          timeout: PAGE_LOAD_TIMEOUT_MS,
        });
        try {
          if (response.status() >= 300 && response.status() < 400) {
            release(request);
            await refuse(route, request, main, 'refused_path');
            return;
          }
          await route.fulfill({ response });
        } finally {
          await response.dispose();
        }
      } catch {
        release(request);
        if (school) await refuse(route, request, main, 'failed');
      }
    },
    release,
    fail(request) {
      failed.add(request);
      release(request);
    },
    releaseAll() {
      for (const request of [...held.keys()]) {
        release(request);
      }
    },
    begin(document) {
      schoolDocument = document;
      mainAbort = null;
      pathRefused = false;
      reload = false;
      pageClosedCount = 0;
      mainGets.clear();
      refusals.clear();
    },
    clearMainAbort() {
      mainAbort = null;
    },
    mainAbort: () => mainAbort,
    pathRefused: () => pathRefused,
    refusalOf: (url) => refusals.get(withoutFragment(url)) ?? null,
    reloadLoop: () => reload,
    pageClosedCapReached: () => pageClosedCount >= MAX_PAGE_CLOSED_PER_PAGE,
  };
}

/** Routes every request of `context` through the gate; pop-ups and downloads are covered too. */
export async function installGate(context: BrowserContext, gate: RouteGate): Promise<void> {
  await context.route('**/*', (route) => gate.handle(route));
  context.on('requestfinished', (request) => {
    gate.release(request);
  });
  context.on('requestfailed', (request) => {
    gate.fail(request);
  });
}

/**
 * Launches the browser (PIPE-browser): Playwright's bundled Chromium, headless, unless `headed`.
 * With `channel: 'chrome'` (collect-local) it is the installed Chrome, falling back to the bundled
 * Chromium. No launch argument changes an automation marker (D-1005).
 */
export async function launchBrowser(
  opts: { readonly headed?: boolean; readonly channel?: 'chrome' } = {},
): Promise<Browser> {
  const headless = opts.headed !== true;
  if (opts.channel !== undefined) {
    try {
      return await chromium.launch({ headless, channel: opts.channel });
    } catch {
      // The installed browser is missing: the bundled Chromium serves.
    }
  }
  return chromium.launch({ headless });
}

/**
 * A context that identifies itself with the fetcher's user agent and keeps Playwright's default
 * viewport, locale and time zone: no stored state, downloads accepted, service workers blocked (a
 * service worker's requests would bypass the gate).
 */
export function newHonestContext(browser: Browser, userAgent: string): Promise<BrowserContext> {
  return browser.newContext({
    userAgent,
    acceptDownloads: true,
    javaScriptEnabled: true,
    serviceWorkers: 'block',
  });
}

/** The parts of a main document's response the challenge check reads. */
export interface DocumentResponse {
  status(): number;
  url(): string;
  body(): Promise<Buffer>;
  headersArray(): Promise<{ name: string; value: string }[]>;
}

/** A main document as read: its status, body, content type and the cookies it sets. */
export type ReadDocument = {
  readonly status: number;
  readonly body: Uint8Array;
  /** The start of the body as text, as the challenge scan reads it. */
  readonly bodyHead: string;
  readonly contentType: string | null;
  readonly setCookies: readonly string[];
};

/** Reads a main document's answer; a body that cannot be read (a redirect's) is empty. */
export async function readDocument(response: DocumentResponse): Promise<ReadDocument> {
  let body: Uint8Array;
  try {
    body = new Uint8Array(await response.body());
  } catch {
    body = new Uint8Array(0);
  }
  let headers: { name: string; value: string }[];
  try {
    headers = await response.headersArray();
  } catch {
    headers = [];
  }
  const named = (name: string) => headers.filter((header) => header.name.toLowerCase() === name);
  return {
    status: response.status(),
    body,
    bodyHead: Buffer.from(body.subarray(0, CHALLENGE_SCAN_BYTES)).toString('utf8'),
    contentType: named('content-type')[0]?.value ?? null,
    setCookies: named('set-cookie').flatMap((header) => header.value.split('\n')),
  };
}

/** The bytes of a main document the challenge scan reads (7.1 rule 5). */
export const CHALLENGE_SCAN_BYTES = 65_536;

/**
 * The challenge a main document is, or null (7.1 rule 5): a marker in its body or cookies, a reload
 * of the same URL, or a 403 when it is the host's first main document.
 */
export function documentChallenge(
  doc: Pick<ReadDocument, 'status' | 'bodyHead' | 'setCookies'>,
  opts: { readonly reloadLoop: boolean; readonly firstToHost: boolean },
): ChallengeMarker | null {
  return classifyChallenge({
    status: doc.status,
    bodyHead: doc.bodyHead,
    setCookies: doc.setCookies,
    sameUrlReloads: opts.reloadLoop ? 1 : 0,
    firstRequestToHost: opts.firstToHost,
  });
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

/** Reads a download's stream into memory, refusing more than `max` bytes. */
export async function readCapped(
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

/** The first control on the page whose visible text, name or title is `text`. */
export async function findControl(page: Page, text: string): Promise<Locator | null> {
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
}

/** A control is off when it, or an element around it, is disabled or marked disabled. */
async function isOff(control: Locator): Promise<boolean> {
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
}

/**
 * Presses the control and reads the download it starts into memory. Never typed into: the control
 * is pressed as a visitor presses it (7.1 rule 2).
 */
export async function pressForDownloadOn(
  page: Page,
  buttonText: string,
  gate: RouteGate,
  statusOf: (url: string) => number | undefined,
  maxBytes: number = EXPORT_MAX_BYTES,
): Promise<ExportResult> {
  const control = await findControl(page, buttonText);
  if (control === null) {
    throw new BrowserExportError('error', 'export_control');
  }
  gate.begin();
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
    if (gate.pathRefused()) {
      throw new BrowserExportError('disallowed', 'refused_path');
    }
    const refused = gate.mainAbort();
    throw refused === null
      ? new BrowserExportError('error', 'no_download')
      : mainDocumentError(refused);
  }
  let bytes: Uint8Array | null;
  try {
    const stream = await download.createReadStream();
    bytes = await readCapped(stream, maxBytes);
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
  const status = statusOf(finalUrl) ?? 200;
  return { bytes, suggestedName, finalUrl, status };
}

/**
 * The form steps over an open context whose requests already pass `gate` (`installGate`). Every
 * page is closed when its step ends; `close` gives back every slot and leaves the context open.
 */
export function formSessionOn(
  context: BrowserContext,
  gate: RouteGate,
  fetcher: Pick<PipelineFetcher, 'reportChallenge'>,
): FormBrowserSession {
  const statuses = new Map<string, number>();
  // The status of the current page's latest main document, a postback's included.
  let mainStatus: number | null = null;
  const lastMainStatus = (): number | null => mainStatus;
  context.on('response', (response) => {
    statuses.set(response.url(), response.status());
    if (isMainDocument(response.request())) {
      mainStatus = response.status();
    }
  });

  const closePage = async (page: Page): Promise<void> => {
    try {
      await page.close();
    } finally {
      gate.releaseAll();
    }
  };

  const report = (
    url: string,
    status: number,
    state: string,
    marker: ChallengeMarker,
  ): Promise<void> =>
    fetcher.reportChallenge(
      hostOf(url),
      status,
      {
        url,
        class: 'adapter',
        state,
        purpose: 'cache',
      },
      marker,
    );

  /** Ends the step when the page was refused, by the route decision or by a challenge page. */
  const checkPage = async (page: Page, state: string): Promise<void> => {
    const refused = gate.mainAbort();
    if (refused === 'reload_loop') {
      await report(page.url(), lastMainStatus() ?? 0, state, 'reload_loop');
    }
    if (refused !== null) {
      throw mainDocumentError(refused);
    }
    if (gate.pathRefused()) {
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
    // Any 403 to a form step is the host refusing the session.
    const marker = documentChallenge(
      { status, bodyHead: text, setCookies: [] },
      { reloadLoop: false, firstToHost: true },
    );
    if (marker !== null) {
      await report(page.url(), status, state, marker);
      throw new BrowserExportError('challenge', `http_${String(status)}`, marker);
    }
    throw new BrowserExportError('error', `http_${String(status)}`);
  };

  /** Loads a page; a refused main document or a challenge ends the export. */
  const loadPage = async (pageUrl: string, state: string): Promise<Page> => {
    gate.begin();
    mainStatus = null;
    statuses.clear();
    const page = await context.newPage();
    let response;
    try {
      response = await page.goto(pageUrl, { waitUntil: 'load', timeout: PAGE_LOAD_TIMEOUT_MS });
    } catch {
      await closePage(page);
      const refused = gate.mainAbort() ?? 'failed';
      if (refused === 'reload_loop') {
        await report(pageUrl, 0, state, 'reload_loop');
      }
      throw mainDocumentError(refused);
    }
    if (response === null) {
      await closePage(page);
      throw new BrowserExportError('error', 'load');
    }
    const doc = await readDocument(response);
    const marker = documentChallenge(doc, {
      reloadLoop: gate.reloadLoop(),
      // Any 403 to the session's first document is the host refusing it.
      firstToHost: true,
    });
    if (marker !== null) {
      await report(pageUrl, doc.status, state, marker);
      await closePage(page);
      throw new BrowserExportError(
        'challenge',
        marker === 'reload_loop' ? 'reload_loop' : `http_${String(doc.status)}`,
        marker,
      );
    }
    if (doc.status < 200 || doc.status >= 300) {
      await closePage(page);
      throw new BrowserExportError('error', `http_${String(doc.status)}`);
    }
    gate.clearMainAbort();
    if (gate.pathRefused()) {
      await closePage(page);
      throw new BrowserExportError('disallowed', 'refused_path');
    }
    return page;
  };

  /** Waits for the page's own requests after a choice or a press, then checks it was not refused. */
  const settle = async (page: Page, state: string): Promise<void> => {
    await page.waitForLoadState('load', { timeout: PAGE_LOAD_TIMEOUT_MS }).catch(() => undefined);
    await page
      .waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT_MS })
      .catch(() => undefined);
    await checkPage(page, state);
  };

  const statusOf = (url: string): number | undefined => statuses.get(url);

  /** The form steps' view of a page of this session. */
  const formPage = (page: Page, state: string): FormPage => ({
    url: () => page.url(),
    content: () => page.content(),
    async selectOption(select, value) {
      gate.begin();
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
      gate.begin();
      try {
        await control.click();
      } catch {
        throw new BrowserExportError('error', 'click');
      }
      await settle(page, state);
    },
    pressForDownload: (text) => pressForDownloadOn(page, text, gate, statusOf),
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

    async exportPostBack(opts) {
      const { pageUrl, state, maxBytes } = opts;
      const page = await loadPage(pageUrl, state);
      try {
        const post = postBackFields(await page.content(), opts);
        if (
          !post ||
          page.url() !== pageUrl ||
          !Number.isSafeInteger(maxBytes) ||
          maxBytes < 1 ||
          maxBytes > EXPORT_MAX_BYTES ||
          !(await page.locator('a#' + opts.controlId).isVisible())
        )
          throw new BrowserExportError('error', 'control');
        gate.begin();
        const answer = await fetchFromPage(page, {
          ...post,
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          maxBytes,
          postBackTimeout: DOWNLOAD_TIMEOUT_MS,
        }).catch(() => null);
        await checkPage(page, state);
        const refused = gate.refusalOf(post.url);
        if (refused) throw mainDocumentError(refused);
        if (!answer || answer.url !== post.url)
          throw new BrowserExportError('error', 'no_download');
        const { body, status } = answer;
        const marker = documentChallenge(
          {
            status,
            bodyHead: Buffer.from(body?.subarray(0, CHALLENGE_SCAN_BYTES) ?? []).toString(),
            setCookies: [],
          },
          { firstToHost: true, reloadLoop: false },
        );
        if (marker) {
          await report(post.url, status, state, marker);
          throw new BrowserExportError('challenge', 'http_' + String(status), marker);
        }
        if (status !== 200) throw new BrowserExportError('error', 'http_' + String(status));
        if (body === null) throw new BrowserExportError('error', 'too_large');
        if (checkUntrusted(body, null, maxBytes).action !== 'store')
          throw new BrowserExportError('error', 'no_download');
        return { bytes: body, status, suggestedName: '', finalUrl: answer.url };
      } finally {
        await closePage(page);
      }
    },

    async exportDownload({ pageUrl, buttonText, state }) {
      const page = await loadPage(pageUrl, state);
      try {
        return await pressForDownloadOn(page, buttonText, gate, statusOf);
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

    close() {
      gate.releaseAll();
      return Promise.resolve();
    },
  };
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
  const browser: Browser = await launchBrowser();
  let context: BrowserContext;
  let session: FormBrowserSession;
  const gate = createRouteGate(fetcher, log, opts);
  try {
    context = await newHonestContext(browser, fetcher.userAgent);
    await installGate(context, gate);
    session = formSessionOn(context, gate, fetcher);
  } catch (error) {
    await browser.close();
    throw error;
  }
  return {
    ...session,
    async close() {
      await session.close();
      await context.close();
      await browser.close();
    },
  };
}
