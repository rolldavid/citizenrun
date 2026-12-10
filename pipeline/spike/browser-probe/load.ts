// The browser probe's own page loader (D-1005): Playwright's bundled Chromium, headless, with the
// fetcher's user agent and nothing that disguises it. Every request the page makes passes
// `decideRoute`, so forbidden hosts, the host slot, the spacing and the robots record hold. A
// challenge is never waited out: the first challenged main document ends the page. Bodies are held
// in memory only.
import { chromium } from 'playwright';
import type { Page, Request, Response } from 'playwright';
import type { Logger } from '@citizenrun/shared';
import {
  PAGE_LOAD_TIMEOUT_MS,
  SETTLE_TIMEOUT_MS,
  SLOT_HOLD_MAX_MS,
  decideRoute,
} from '../../lib/fetch/browser.ts';
import type { RouteAbortReason, RouteDeps } from '../../lib/fetch/browser.ts';
import { CHALLENGE_SCAN_CHARS, classifyChallenge } from '../../lib/fetch/challenge.ts';
import type { ChallengeMarker } from '../../lib/fetch/challenge.ts';

/** How much of the main document's body the loader keeps, in memory only. */
export const BODY_HEAD_BYTES = 65_536;
/** The most bytes a captured download may hold. */
export const CAPTURE_MAX_BYTES = 20_000_000;

/** One request the page makes, as the route handler sees it. */
export type ProbeRequest = {
  readonly url: string;
  readonly resourceType: string;
  /** A navigation of the page's main frame. */
  readonly isMainNavigation: boolean;
  continue(): Promise<void>;
  abort(): Promise<void>;
  /** Calls `listener` once the request has ended, answered or failed. */
  onEnd(listener: () => void): void;
};

/** One answer to a navigation of the page's main frame. */
export type ProbeResponse = {
  readonly url: string;
  readonly status: number;
  /** The names of the cookies the answer sets; never their values. */
  setCookieNames(): Promise<readonly string[]>;
  /** The first `max` bytes of the body as text; empty when there is none. */
  bodyHead(max: number): Promise<string>;
};

/** What the page holds once it has loaded. */
export type PageFacts = {
  readonly textChars: number;
  readonly hasForm: boolean;
  readonly hasTable: boolean;
};

/** The page operations the loader uses: a Playwright page, or a fake in a test. */
export interface ProbePage {
  route(handler: (request: ProbeRequest) => Promise<void>): Promise<void>;
  onMainNavigation(listener: (url: string) => void): void;
  onMainResponse(listener: (response: ProbeResponse) => void): void;
  /** A file the page gives instead of a document; its bytes, or null over `max`. */
  onDownload(listener: (bytes: Promise<Uint8Array | null>) => void): void;
  /** Navigates and resolves once the page has fired `load`. */
  goto(url: string, timeoutMs: number): Promise<void>;
  /** Waits at most `timeoutMs` for the page's requests to go quiet. */
  settle(timeoutMs: number): Promise<void>;
  facts(): Promise<PageFacts>;
  /** The page's DOM as it now stands. */
  content(): Promise<string>;
  close(): Promise<void>;
}

export interface ProbeBrowser {
  newPage(): Promise<ProbePage>;
  close(): Promise<void>;
}

/** What one page load came to. A body is held only while the caller reads it. */
export type LoadResult =
  | {
      readonly kind: 'loaded';
      readonly status: number;
      readonly bodyHead: string;
      readonly setCookieNames: readonly string[];
      readonly sameUrlReloads: number;
      readonly textChars: number;
      readonly hasForm: boolean;
      readonly hasTable: boolean;
      /** The rendered DOM, only when the caller asked for it. */
      readonly dom: string | null;
    }
  | {
      readonly kind: 'challenge';
      readonly status: number | null;
      readonly marker: ChallengeMarker;
      readonly sameUrlReloads: number;
    }
  | { readonly kind: 'download'; readonly bytes: Uint8Array | null }
  | { readonly kind: 'refused'; readonly reason: RouteAbortReason | 'failed' }
  | { readonly kind: 'error'; readonly reason: 'load' | 'no_document' };

export type PageLoader = {
  load(url: string, opts?: { readonly keepDom?: boolean }): Promise<LoadResult>;
  close(): Promise<void>;
};

type MainDocument = {
  readonly status: number;
  readonly bodyHead: string;
  readonly setCookieNames: readonly string[];
};

/** What the page's listeners record during one load. */
type LoadState = {
  closed: boolean;
  /** Set once the load has its result; a later event changes nothing. */
  finished: boolean;
  mainRefused: RouteAbortReason | 'failed' | null;
  /** Main-frame navigations to a URL already navigated to in this load. */
  reloads: number;
  firstDocument: boolean;
  main: MainDocument | null;
  /** The classification of the latest main document, in arrival order. */
  pendingMain: Promise<void>;
  download: Promise<Uint8Array | null> | null;
};

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** A URL as a navigation is compared: without its fragment. */
function navigationKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return url;
  }
}

/**
 * Loads one page at a time in `browser`. A main document that is a challenge, or a second
 * main-frame navigation to the same URL within the load, ends the page at once with its marker
 * (D-1005). Otherwise the load waits for `load`, then at most 15 s for the
 * network to go quiet, and reads the page.
 */
export function createLoader(browser: ProbeBrowser, deps: RouteDeps, log: Logger): PageLoader {
  return {
    async load(url, opts = {}) {
      const page = await browser.newPage();
      const held = new Set<() => void>();
      // Set by the page's listeners while the load is awaited.
      const state: LoadState = {
        closed: false,
        finished: false,
        mainRefused: null,
        reloads: 0,
        firstDocument: true,
        main: null,
        pendingMain: Promise.resolve(),
        download: null,
      };
      const seen = new Set<string>();

      let endEarly: (result: LoadResult) => void = () => undefined;
      const early = new Promise<LoadResult>((resolve) => {
        endEarly = resolve;
      });
      // Read through a function: a listener may end the load while it is awaited.
      const isFinished = (): boolean => state.finished;
      const finish = (result: LoadResult): void => {
        if (!state.finished) {
          state.finished = true;
          endEarly(result);
        }
      };

      page.onMainNavigation((navigated) => {
        const key = navigationKey(navigated);
        if (!seen.has(key)) {
          seen.add(key);
          return;
        }
        state.reloads += 1;
        const marker = classifyChallenge({
          status: state.main?.status ?? 0,
          bodyHead: '',
          sameUrlReloads: state.reloads,
        });
        if (marker !== null) {
          finish({
            kind: 'challenge',
            status: state.main?.status ?? null,
            marker,
            sameUrlReloads: state.reloads,
          });
        }
      });

      page.onMainResponse((response) => {
        const first = state.firstDocument;
        state.firstDocument = false;
        state.pendingMain = state.pendingMain.then(async () => {
          const [bodyHead, setCookieNames] = await Promise.all([
            response.bodyHead(BODY_HEAD_BYTES),
            response.setCookieNames(),
          ]);
          state.main = { status: response.status, bodyHead, setCookieNames };
          const marker = classifyChallenge({
            status: response.status,
            bodyHead: bodyHead.slice(0, CHALLENGE_SCAN_CHARS),
            setCookies: setCookieNames,
            sameUrlReloads: state.reloads,
            firstRequestToHost: first,
          });
          if (marker !== null) {
            finish({
              kind: 'challenge',
              status: response.status,
              marker,
              sameUrlReloads: state.reloads,
            });
          }
        });
      });

      page.onDownload((bytes) => {
        state.download ??= bytes;
      });

      await page.route(async (request) => {
        let decision;
        try {
          decision = await decideRoute(
            {
              url: request.url,
              resourceType: request.resourceType,
              pageClosed: () => state.closed,
            },
            deps,
          );
        } catch {
          if (request.isMainNavigation) {
            state.mainRefused = 'failed';
          }
          await request.abort().catch(() => undefined);
          return;
        }
        if (decision.action === 'abort') {
          if (request.isMainNavigation) {
            state.mainRefused = decision.reason;
          }
          if (decision.reason !== 'resource_type') {
            log.info('browser_probe.request_refused', {
              host: hostOf(request.url),
              resourceType: request.resourceType,
              reason: decision.reason,
            });
          }
          await request.abort().catch(() => undefined);
          return;
        }
        let given = false;
        const give = (): void => {
          if (!given) {
            given = true;
            held.delete(give);
            clearTimeout(timer);
            decision.release();
          }
        };
        const timer = setTimeout(give, SLOT_HOLD_MAX_MS);
        timer.unref();
        held.add(give);
        request.onEnd(give);
        try {
          await request.continue();
        } catch {
          give();
        }
      });

      const normal = (async (): Promise<LoadResult> => {
        try {
          await page.goto(url, PAGE_LOAD_TIMEOUT_MS);
        } catch {
          await state.pendingMain;
          if (state.download !== null) {
            return { kind: 'download', bytes: await state.download };
          }
          if (state.mainRefused !== null) {
            return { kind: 'refused', reason: state.mainRefused };
          }
          return { kind: 'error', reason: 'load' };
        }
        await state.pendingMain;
        if (isFinished()) {
          return early;
        }
        await page.settle(SETTLE_TIMEOUT_MS);
        await state.pendingMain;
        if (isFinished()) {
          return early;
        }
        const found = state.main;
        if (found === null) {
          return state.download === null
            ? { kind: 'error', reason: 'no_document' }
            : { kind: 'download', bytes: await state.download };
        }
        const facts = await page.facts();
        return {
          kind: 'loaded',
          status: found.status,
          bodyHead: found.bodyHead,
          setCookieNames: found.setCookieNames,
          sameUrlReloads: state.reloads,
          textChars: facts.textChars,
          hasForm: facts.hasForm,
          hasTable: facts.hasTable,
          dom: opts.keepDom === true ? await page.content() : null,
        };
      })();
      // A load the challenge ended is never awaited further: the page is closed under it.
      normal.catch(() => undefined);
      let result: LoadResult;
      try {
        result = await Promise.race([early, normal]);
      } finally {
        state.finished = true;
        state.closed = true;
        await page.close().catch(() => undefined);
        for (const give of [...held]) {
          give();
        }
      }
      return result;
    },
    close: () => browser.close(),
  };
}

function isMainNavigation(request: Request): boolean {
  try {
    return request.isNavigationRequest() && request.frame().parentFrame() === null;
  } catch {
    // A service worker's request has no frame.
    return false;
  }
}

/** The cookie names of an answer's `Set-Cookie` headers; values are never read past the name. */
async function cookieNames(response: Response): Promise<readonly string[]> {
  const headers = await response.headersArray();
  return headers
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .flatMap((header) => header.value.split('\n'))
    .map((cookie) => cookie.split('=')[0]?.trim() ?? '')
    .filter((name) => name !== '');
}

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

const FACTS =
  '({ textChars: document.body ? document.body.innerText.length : 0, hasForm: document.querySelector("form") !== null, hasTable: document.querySelector("table") !== null })';

function probePage(page: Page): ProbePage {
  const ends = new Map<Request, () => void>();
  const ended = (request: Request): void => {
    const listener = ends.get(request);
    if (listener !== undefined) {
      ends.delete(request);
      listener();
    }
  };
  page.on('requestfinished', ended);
  page.on('requestfailed', ended);
  return {
    async route(handler) {
      await page.route('**/*', async (route) => {
        const request = route.request();
        await handler({
          url: request.url(),
          resourceType: request.resourceType(),
          isMainNavigation: isMainNavigation(request),
          continue: () => route.continue(),
          abort: () => route.abort('blockedbyclient'),
          onEnd: (listener) => {
            ends.set(request, listener);
          },
        });
      });
    },
    onMainNavigation(listener) {
      page.on('request', (request) => {
        if (isMainNavigation(request)) {
          listener(request.url());
        }
      });
    },
    onMainResponse(listener) {
      page.on('response', (response) => {
        const status = response.status();
        if (!isMainNavigation(response.request()) || (status >= 300 && status < 400)) {
          return;
        }
        listener({
          url: response.url(),
          status,
          setCookieNames: () => cookieNames(response),
          async bodyHead(max) {
            try {
              return Buffer.from(await response.body())
                .subarray(0, max)
                .toString('utf8');
            } catch {
              return '';
            }
          },
        });
      });
    },
    onDownload(listener) {
      page.on('download', (started) => {
        listener(
          (async () => {
            try {
              const bytes = await readCapped(await started.createReadStream(), CAPTURE_MAX_BYTES);
              if (bytes === null) {
                await started.cancel();
              }
              return bytes;
            } finally {
              await started.delete().catch(() => undefined);
            }
          })(),
        );
      });
    },
    async goto(url, timeoutMs) {
      await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
    },
    async settle(timeoutMs) {
      await page.waitForLoadState('networkidle', { timeout: timeoutMs }).catch(() => undefined);
    },
    async facts() {
      const value = await page.evaluate<Partial<PageFacts> | null>(FACTS);
      return {
        textChars: typeof value?.textChars === 'number' ? value.textChars : 0,
        hasForm: value?.hasForm === true,
        hasTable: value?.hasTable === true,
      };
    },
    content: () => page.content(),
    close: () => page.close(),
  };
}

/**
 * Playwright's bundled Chromium, headless, in one context whose user agent is `userAgent`. No
 * launch argument changes the automation markers; viewport, locale and time zone are the defaults;
 * no state is stored; service workers are blocked so that no request escapes the route.
 */
export async function openProbeBrowser(userAgent: string): Promise<ProbeBrowser> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      userAgent,
      acceptDownloads: true,
      serviceWorkers: 'block',
    });
    return {
      async newPage() {
        return probePage(await context.newPage());
      },
      async close() {
        await context.close().catch(() => undefined);
        await browser.close();
      },
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
