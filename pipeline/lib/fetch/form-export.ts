// A scripted search form in the pipeline's browser (D-325 class b): it checks boxes and types dates
// into a public search form a visitor without an account sees, presses the page's own search and
// export controls, and reads lookup pages as single documents. Every request the page makes passes
// `decideRoute`, as in `browser.ts`: images, fonts and media are never loaded, forbidden hosts are
// aborted, and each request waits for its host's slot, so one request every two seconds and one at
// a time hold for every request (D-331). robots.txt is read and recorded and refuses nothing
// (D-982). A challenge page or a 403 stops the host for the run (D-087). Nothing is typed into a
// sign-in form, cookies live only in the session's own context, and a download is read into memory
// and its temporary file deleted at once: the bytes are never written anywhere.
import { performance } from 'node:perf_hooks';
import { errors } from 'playwright';
import type { BrowserContext, Download, Page, Response } from 'playwright';
import type { Logger } from '@citizenrun/shared';
import {
  PAGE_LOAD_TIMEOUT_MS,
  SLOT_HOLD_MAX_MS,
  decideRoute,
  documentChallenge,
  hostOf,
  launchBrowser,
  newHonestContext,
  readCapped,
  readDocument as readMainDocument,
} from './browser.ts';
import type { GateRequest, GateRoute, RouteAbortReason, RouteDeps } from './browser.ts';
import type { PipelineFetcher } from './fetcher.ts';

/** How long a step waits for its control before the control counts as missing. */
export const STEP_TIMEOUT_MS = 30_000;
/** How long a press that leads to another page waits for that page's address. */
export const NAVIGATION_TIMEOUT_MS = 120_000;

export type FormStep =
  | { readonly kind: 'check'; readonly selector: string }
  | { readonly kind: 'fill'; readonly selector: string; readonly value: string }
  | { readonly kind: 'click'; readonly selector: string; readonly waitForUrl: RegExp | null };

/** One request the session let through: `path` has no query; `at` is ms from the session's start. */
export type RequestStart = { readonly host: string; readonly path: string; readonly at: number };

export type FormExportFailure =
  | 'disallowed'
  | 'challenge'
  | 'sign_in_form'
  | 'control_missing'
  | 'timeout'
  | 'too_large'
  | 'http_status';

/**
 * How a form export or a document read ended when it returned nothing. The message holds the
 * reason, the status and, for a missing control, its selector; never a URL or a page's text.
 */
export class FormExportError extends Error {
  override readonly name = 'FormExportError';
  readonly reason: FormExportFailure;
  readonly status: number | null;
  /** The selector of a missing control; null for every other reason. */
  readonly selector: string | null;

  constructor(reason: FormExportFailure, status: number | null, selector: string | null = null) {
    super(
      `form_export_${reason}${status === null ? '' : `: ${String(status)}`}${
        selector === null ? '' : ` (${selector})`
      }`,
    );
    this.reason = reason;
    this.status = status;
    this.selector = selector;
  }
}

export interface FormSession {
  exportAfterForm(opts: {
    pageUrl: string;
    state: string;
    steps: readonly FormStep[];
    exportSelector: string;
    exportVisibleTimeoutMs: number;
    downloadTimeoutMs: number;
    maxBytes: number;
  }): Promise<{ bytes: Uint8Array; finalUrl: string }>;
  readDocument(opts: {
    url: string;
    state: string;
    maxBytes: number;
  }): Promise<{ status: number; html: string; finalUrl: string }>;
  requestLog(): readonly RequestStart[];
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------------------------
// The route handler

/** The release function of the host slot each request holds, given back once. */
const slots = new WeakMap<object, { give: () => void; timer: ReturnType<typeof setTimeout> }>();
/** Why a page's main document was refused, by the page that asked for it. */
const mainRefusals = new WeakMap<object, RouteAbortReason | 'failed'>();

/** Gives back the host slot `request` holds; a second call for one request does nothing. */
export function releaseFor(request: object): void {
  const held = slots.get(request);
  if (held !== undefined) {
    slots.delete(request);
    clearTimeout(held.timer);
    held.give();
  }
}

function pageOf(request: GateRequest): { isClosed(): boolean } | null {
  try {
    return request.frame().page();
  } catch {
    // A service worker's request has no frame.
    return null;
  }
}

function isMainDocument(request: GateRequest): boolean {
  try {
    return request.isNavigationRequest() && request.frame().parentFrame() === null;
  } catch {
    return false;
  }
}

/** Analytics hosts aborted in every form session without contacting them or holding a slot. */
export const BLOCKED_ANALYTICS_HOSTS: readonly string[] = [
  'google-analytics.com',
  'googletagmanager.com',
  'analytics.google.com',
  'doubleclick.net',
];

/** True when `host` is a blocked analytics host or a subdomain of one. */
export function isAnalyticsHost(host: string): boolean {
  const lower = host.toLowerCase();
  return BLOCKED_ANALYTICS_HOSTS.some(
    (blocked) => lower === blocked || lower.endsWith(`.${blocked}`),
  );
}

/**
 * The handler every request of a form session passes. With `documentOnly`, any request that is not
 * the page's document is aborted at once. Analytics hosts are aborted before robots or slot
 * checks. Otherwise `decideRoute` decides; a request it lets
 * through is recorded (host, path without its query, time) before it continues, and holds its
 * host's slot until `releaseFor` is called for it (on `requestfinished` or `requestfailed`), or
 * until SLOT_HOLD_MAX_MS for a request the browser never reports finished.
 */
export function makeRouteHandler(
  fetcher: RouteDeps,
  onStart: (start: RequestStart) => void,
  opts: { documentOnly: boolean },
): (route: GateRoute, request: GateRequest) => Promise<void> {
  return async (route, request) => {
    const main = isMainDocument(request);
    const refuse = async (reason: RouteAbortReason | 'failed'): Promise<void> => {
      if (main) {
        const page = pageOf(request);
        if (page !== null) {
          mainRefusals.set(page, reason);
        }
      }
      await route.abort(reason === 'failed' ? 'failed' : 'blockedbyclient').catch(() => undefined);
    };
    if (opts.documentOnly && request.resourceType() !== 'document') {
      await refuse('resource_type');
      return;
    }
    try {
      if (isAnalyticsHost(new URL(request.url()).hostname)) {
        await refuse('forbidden');
        return;
      }
    } catch {
      // Malformed URLs are refused by decideRoute below.
    }
    let decision;
    try {
      decision = await decideRoute(
        {
          url: request.url(),
          resourceType: request.resourceType(),
          pageClosed: () => pageOf(request)?.isClosed() === true,
        },
        fetcher,
      );
    } catch {
      await refuse('failed');
      return;
    }
    if (decision.action === 'abort') {
      await refuse(decision.reason);
      return;
    }
    let host = '';
    let path = '';
    try {
      const url = new URL(request.url());
      host = url.hostname.toLowerCase();
      path = url.pathname;
    } catch {
      // decideRoute lets through only https URLs, which parse.
    }
    onStart({ host, path, at: performance.now() });
    const timer = setTimeout(() => {
      releaseFor(request);
    }, SLOT_HOLD_MAX_MS);
    timer.unref();
    slots.set(request, { give: decision.release, timer });
    try {
      await route.continue();
    } catch {
      releaseFor(request);
    }
  };
}

/** Refuses a `fill` into a sign-in field: a selector naming a password, user, login or email. */
export function validateSteps(steps: readonly FormStep[]): void {
  for (const step of steps) {
    if (step.kind === 'fill' && /password|user|login|email/iu.test(step.selector)) {
      throw new FormExportError('sign_in_form', null);
    }
  }
}

/** Per host: the number of requests and the smallest gap in ms between consecutive starts. */
export function pacing(
  log: readonly RequestStart[],
): Record<string, { requests: number; minGapMs: number | null }> {
  const byHost = new Map<string, number[]>();
  for (const start of log) {
    byHost.set(start.host, [...(byHost.get(start.host) ?? []), start.at]);
  }
  const out: Record<string, { requests: number; minGapMs: number | null }> = {};
  for (const host of [...byHost.keys()].sort()) {
    const times = [...(byHost.get(host) ?? [])].sort((a, b) => a - b);
    let minGapMs: number | null = null;
    for (let i = 1; i < times.length; i += 1) {
      const gap = Math.round((times[i] ?? 0) - (times[i - 1] ?? 0));
      minGapMs = minGapMs === null ? gap : Math.min(minGapMs, gap);
    }
    out[host] = { requests: times.length, minGapMs };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The session

function refusalError(reason: RouteAbortReason | 'failed'): FormExportError {
  switch (reason) {
    case 'challenge':
    case 'reload_loop':
      return new FormExportError('challenge', null);
    case 'failed':
    case 'page_closed':
    case 'resource_type':
      return new FormExportError('http_status', null);
    case 'not_https':
    case 'forbidden':
    case 'refused_path':
    case 'other_host':
    case 'daily_cap':
      return new FormExportError('disallowed', null);
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof errors.TimeoutError;
}

/**
 * Opens one headless Chromium context with the fetcher's user agent, downloads accepted, service
 * workers blocked and no stored state. The caller closes the session, which drops its cookies.
 */
export async function openFormSession(fetcher: PipelineFetcher, log: Logger): Promise<FormSession> {
  const startedAt = performance.now();
  const requests: RequestStart[] = [];
  const record = (start: RequestStart): void => {
    requests.push({ ...start, at: Math.round(start.at - startedAt) });
  };
  const browser = await launchBrowser();
  let context: BrowserContext;
  try {
    context = await newHonestContext(browser, fetcher.userAgent);
    await context.route('**/*', makeRouteHandler(fetcher, record, { documentOnly: false }));
    context.on('requestfinished', (request) => {
      releaseFor(request);
    });
    context.on('requestfailed', (request) => {
      releaseFor(request);
    });
  } catch (error) {
    await browser.close();
    throw error;
  }

  /** The page's latest main-frame document answer, postbacks included. */
  const lastMain = new WeakMap<Page, Response>();
  const newPage = async (): Promise<Page> => {
    const page = await context.newPage();
    page.on('response', (response) => {
      try {
        if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) {
          lastMain.set(page, response);
        }
      } catch {
        // A response with no frame (a worker's) is never the page's document.
      }
    });
    return page;
  };

  /** Ends the call when the main document was refused, is a challenge, or answered 400 or more. */
  const checkMain = async (page: Page, state: string, given?: Response | null): Promise<void> => {
    const refused = mainRefusals.get(page);
    if (refused !== undefined) {
      mainRefusals.delete(page);
      log.info('form_export.refused', { host: hostOf(page.url()), reason: refused });
      throw refusalError(refused);
    }
    const response = given ?? lastMain.get(page) ?? null;
    if (response === null) {
      return;
    }
    const doc = await readMainDocument(response);
    const marker = documentChallenge(doc, { reloadLoop: false, firstToHost: true });
    if (marker !== null) {
      await fetcher.reportChallenge(
        hostOf(response.url()),
        doc.status,
        { url: response.url(), class: 'adapter', state, purpose: 'cache' },
        marker,
      );
      log.info('form_export.challenge', { host: hostOf(response.url()), status: doc.status });
      throw new FormExportError('challenge', doc.status);
    }
    if (doc.status >= 400) {
      throw new FormExportError('http_status', doc.status);
    }
  };

  /** Opens `url` as the page's main document; a refusal, a challenge or a 4xx ends the call. */
  const open = async (page: Page, url: string, state: string): Promise<Response> => {
    let response: Response | null;
    try {
      response = await page.goto(url, { waitUntil: 'load', timeout: PAGE_LOAD_TIMEOUT_MS });
    } catch (error) {
      await checkMain(page, state, null);
      if (isTimeout(error)) {
        throw new FormExportError('timeout', null);
      }
      throw new FormExportError('http_status', null);
    }
    if (response === null) {
      throw new FormExportError('http_status', null);
    }
    await checkMain(page, state, response);
    return response;
  };

  /** Runs one step; a control that matches nothing within STEP_TIMEOUT_MS is `control_missing`. */
  const runStep = async (page: Page, step: FormStep, state: string): Promise<void> => {
    try {
      switch (step.kind) {
        case 'check':
          await page.check(step.selector, { timeout: STEP_TIMEOUT_MS });
          break;
        case 'fill':
          await page.fill(step.selector, step.value, { timeout: STEP_TIMEOUT_MS });
          break;
        case 'click':
          await page.click(step.selector, { timeout: STEP_TIMEOUT_MS });
          break;
      }
    } catch (error) {
      await checkMain(page, state);
      if (isTimeout(error)) {
        throw new FormExportError('control_missing', null, step.selector);
      }
      throw error;
    }
    if (step.kind === 'click' && step.waitForUrl !== null) {
      try {
        await page.waitForURL(step.waitForUrl, { timeout: NAVIGATION_TIMEOUT_MS });
      } catch (error) {
        await checkMain(page, state);
        if (isTimeout(error)) {
          throw new FormExportError('timeout', null);
        }
        throw error;
      }
      await checkMain(page, state);
    }
  };

  const closePage = async (page: Page): Promise<void> => {
    await page.close().catch(() => undefined);
  };

  return {
    async exportAfterForm(opts) {
      validateSteps(opts.steps);
      const page = await newPage();
      try {
        await open(page, opts.pageUrl, opts.state);
        if ((await page.locator('input[type=password]').count()) > 0) {
          throw new FormExportError('sign_in_form', null);
        }
        for (const step of opts.steps) {
          await runStep(page, step, opts.state);
        }
        const control = page.locator(opts.exportSelector).first();
        try {
          await control.waitFor({ state: 'visible', timeout: opts.exportVisibleTimeoutMs });
        } catch (error) {
          await checkMain(page, opts.state);
          if (!isTimeout(error)) {
            throw error;
          }
          const present = (await page.locator(opts.exportSelector).count()) > 0;
          throw present
            ? new FormExportError('timeout', null)
            : new FormExportError('control_missing', null, opts.exportSelector);
        }
        const waiting = page.waitForEvent('download', { timeout: opts.downloadTimeoutMs });
        waiting.catch(() => undefined);
        await control.click({ timeout: STEP_TIMEOUT_MS });
        let saved: Download;
        try {
          saved = await waiting;
        } catch (error) {
          await checkMain(page, opts.state);
          if (isTimeout(error)) {
            throw new FormExportError('timeout', null);
          }
          throw error;
        }
        try {
          const bytes = await readCapped(await saved.createReadStream(), opts.maxBytes);
          if (bytes === null) {
            await saved.cancel().catch(() => undefined);
            throw new FormExportError('too_large', null);
          }
          return { bytes, finalUrl: saved.url() };
        } finally {
          // The temporary file names individuals: it is removed as soon as its bytes are read.
          await saved.delete().catch(() => undefined);
        }
      } finally {
        await closePage(page);
      }
    },

    async readDocument(opts) {
      const page = await newPage();
      try {
        await page.route('**/*', makeRouteHandler(fetcher, record, { documentOnly: true }));
        const response = await open(page, opts.url, opts.state);
        const doc = await readMainDocument(response);
        if (doc.body.byteLength > opts.maxBytes) {
          throw new FormExportError('too_large', null);
        }
        return {
          status: doc.status,
          html: Buffer.from(doc.body).toString('utf8'),
          finalUrl: response.url(),
        };
      } finally {
        await closePage(page);
      }
    },

    requestLog() {
      return [...requests];
    },

    async close() {
      try {
        await context.close();
      } finally {
        await browser.close();
      }
    },
  };
}
