// The shared browser fetch path (PIPE-browser, D-1005): one honest browser context per process that
// serves every `browser` source. Its requests pass the same route gate as the form session, so the
// host lock, the two-second spacing, the day's count and the back-off hold exactly as for the HTTP
// fetcher. A challenge ends the page at once and is reported as the fetcher reports one; a page is
// never left for a challenge to clear. Every page and file writes one provenance row, and every
// download is checked as untrusted bytes before it is stored.
import { saveInlineForm } from './form-download.ts';
import { fetchFromPage, type PageFetchRequest, type PageFetchAnswer } from './browser-page.ts';
import type { BrowserContext, Page } from 'playwright';
import { createHash } from 'node:crypto';
import { bucketKeys } from '../bucket.ts';
import type { Logger } from '@citizenrun/shared';
import type { DataBucket } from '../bucket.ts';
import {
  BrowserExportError,
  CHALLENGE_SCAN_BYTES,
  DOWNLOAD_TIMEOUT_MS,
  PAGE_LOAD_TIMEOUT_MS,
  SETTLE_TIMEOUT_MS,
  createRouteGate,
  documentChallenge,
  formSessionOn,
  hostOf,
  installGate,
  launchBrowser,
  newHonestContext,
  pressForDownloadOn,
  readCapped,
  readDocument,
} from './browser.ts';
import type {
  DocumentResponse,
  ExportResult,
  FormBrowserSession,
  PostBack,
  RefusePath,
  RouteAbortReason,
  RouteGate,
} from './browser.ts';
import { storeRawBody } from './cache.ts';
import { classifyChallenge } from './challenge.ts';
import type { ChallengeMarker } from './challenge.ts';
import { systemClock } from './clock.ts';
import type { Clock } from './clock.ts';
import { FetchRequestError } from './errors.ts';
import { MS_2027_CALENDAR } from './ms-calendar.ts';
import type { ChallengeEntry, PipelineFetcher } from './fetcher.ts';
import type { BrowserPath, FetchRequest, FetchResult, ManifestWriter } from './types.ts';
import { UNTRUSTED_FILE_MAX_BYTES, UNTRUSTED_PAGE_MAX_BYTES, storeUntrusted } from './untrusted.ts';

// These exact public documents need the original PDF. Keep the registered
// crawl route and every browser gate. Only the response reader differs.
const AK_COMMISSION_REPORT = 'https://www.akleg.gov/basis/get_documents.asp?docid=2002&session=34';
// The Alabama Legislature's PDFs (the Constitution, enrolled acts, the Law Institute's handbook).
// The old host answers each with a permanent redirect to the same path on alaleg.gov.
const AL_LEGISLATURE_PDF =
  /^https:\/\/(?:alison\.legislature\.state\.al\.us|alaleg\.gov)(\/files\/pdf\/[\w/.-]+\.pdf)$/u;
/** Where an Alabama Legislature PDF is served: the same path on alaleg.gov; null for any other URL. */
export function alabamaPdfHome(url: string): string | null {
  const path = AL_LEGISLATURE_PDF.exec(url)?.[1];
  return path === undefined || path.includes('/../') || path.includes('/./')
    ? null
    : `https://alaleg.gov${path}`;
}
/** The addresses a reviewed PDF may be answered from: its own, and an Alabama file's home. */
function reviewedFinalUrls(url: string): readonly string[] {
  const home = alabamaPdfHome(url);
  return home === null || home === url ? [url] : [url, home];
}
function reviewedPdf(req: FetchRequest): boolean {
  return (
    ((req.url === AK_COMMISSION_REPORT && req.state === 'AK') ||
      (req.url === MS_2027_CALENDAR && req.state === 'MS') ||
      (req.state === 'AL' && alabamaPdfHome(req.url) !== null)) &&
    req.class === 'crawl' &&
    (req.method ?? 'GET') === 'GET' &&
    req.body === undefined &&
    !req.schoolShell
  );
}

const DOCUMENT_FILE_PATH = /\.(?:pdf|docx)$/i;

/** True when a URL path points directly at a PDF or Word document that Chromium opens as a file download. */
export function isDocumentFileUrl(rawUrl: string): boolean {
  try {
    return DOCUMENT_FILE_PATH.test(new URL(rawUrl).pathname);
  } catch {
    return false;
  }
}

function canRenderFileDownload(req: FetchRequest): boolean {
  return (
    req.class === 'crawl' &&
    (req.method ?? 'GET') === 'GET' &&
    req.body === undefined &&
    !req.schoolShell
  );
}

function isDownloadStartingError(error: unknown): boolean {
  return error instanceof Error && /download is starting/i.test(error.message);
}

function rawCacheExtension(bytes: Uint8Array, contentType: string | null): string {
  if (Buffer.from(bytes.subarray(0, 5)).toString('ascii') === '%PDF-') return 'pdf';
  if (
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) ||
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x05 && bytes[3] === 0x06)
  ) {
    return 'zip';
  }
  const mime = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html';
  if (mime === 'text/plain') return 'txt';
  return 'bin';
}

/** A main document's answer, as the path reads it. */
export type PathResponse = DocumentResponse;

export type { PageFetchRequest, PageFetchAnswer } from './browser-page.ts';

/** What a navigation to a file came to: its download, the document the page shows, or nothing. */
export type FileAnswer =
  | {
      readonly kind: 'download';
      readonly bytes: Uint8Array | null;
      readonly url: string;
      readonly status?: number;
    }
  | { readonly kind: 'document'; readonly response: PathResponse }
  | { readonly kind: 'failed' };

/** The page operations the path uses: a Playwright page, or a test's fake. */
export interface PathPage {
  /** Navigates and waits for `load`; null when there was no answer. Throws when the load failed. */
  goto(url: string, schoolShell?: boolean): Promise<PathResponse | null>;
  /** Waits at most SETTLE_TIMEOUT_MS for the network to go quiet; never throws. */
  settle(): Promise<void>;
  content(): Promise<string>;
  visibleText?(): Promise<string>;
  url(): string;
  /** Navigates to a file and reads its download into memory, refusing more than `maxBytes`. */
  navigateForFile(url: string, maxBytes: number, originalPdf?: boolean): Promise<FileAnswer>;
  /** Presses the control by its visible text and reads the download it starts. */
  pressForDownload(text: string, maxBytes: number): Promise<ExportResult>;
  /** A `fetch` made by the page itself, through its routes. Throws when it was refused or failed. */
  fetchInPage(req: PageFetchRequest): Promise<PageFetchAnswer>;
  close(): Promise<void>;
}

/** A browser whose every request passes the gate. */
export interface PathDriver {
  newPage(): Promise<PathPage>;
  /** The form steps of the existing session, on the same context and gate. */
  formSession(): Promise<FormBrowserSession>;
  close(): Promise<void>;
}

export type PathDriverFactory = (
  fetcher: PipelineFetcher,
  gate: RouteGate,
  opts: { readonly headed: boolean },
) => Promise<PathDriver>;

export type BrowserPathOptions = {
  readonly bucket: DataBucket;
  readonly manifest: ManifestWriter;
  /** Page loads per host in this process; 0 means no cap (PIPELINE_BROWSER_HOST_CAP). */
  readonly hostCap: number;
  /** The run the manifest rows belong to. */
  readonly runId: string;
  /** collect-local: the owner's Chrome, visible; rows are `browser_local`. */
  readonly headed?: boolean;
  /** The register's refused paths (voter files). */
  readonly refusePath?: RefusePath | undefined;
  /** The register's source of a URL, for its manifest row. */
  readonly sourceIdFor?: ((url: string) => string | null) | undefined;
  readonly clock?: Clock;
  /** Another browser than Playwright's: a test's fake. */
  readonly driver?: PathDriverFactory;
};

/** Playwright's page as the path uses it. */
function playwrightPage(
  page: Page,
  gate: RouteGate,
  statuses: ReadonlyMap<string, number>,
): PathPage {
  return {
    async goto(url, schoolShell) {
      // Socket traffic is not intercepted by the HTTP route handler.
      if (schoolShell) await page.routeWebSocket('**/*', (socket) => socket.close());
      return page.goto(url, { waitUntil: 'load', timeout: PAGE_LOAD_TIMEOUT_MS });
    },
    async settle() {
      await page
        .waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT_MS })
        .catch(() => undefined);
      // Script-rendered pages can reach initial networkidle before client hydration paints main
      // text; wait briefly for non-trivial visible text and a follow-up quiet window.
      const hydrateWaitMs = Math.min(5_000, SETTLE_TIMEOUT_MS);
      await page
        .waitForFunction(
          '(() => { const root = document.querySelector("main") || document.body; return (root && root.innerText ? root.innerText : "").trim().length >= 120; })()',
          undefined,
          { timeout: hydrateWaitMs },
        )
        .catch(() => undefined);
      await page.waitForLoadState('networkidle', { timeout: hydrateWaitMs }).catch(() => undefined);
    },
    content: () => page.content(),
    visibleText: () => page.locator('body:visible').innerText({ timeout: SETTLE_TIMEOUT_MS }),
    url: () => page.url(),
    async navigateForFile(url, maxBytes, originalPdf) {
      // A browser download event alone does not prove that the response was
      // successful. Observe the status of this navigation's own document.
      let status: number | undefined;
      let responses = 0;
      const release = originalPdf
        ? await saveInlineForm(page, (target, code, pdf) => {
            if (url === AK_COMMISSION_REPORT && target === url) {
              status = code;
            } else if (url === MS_2027_CALENDAR) {
              status = ++responses === 1 && target === url && pdf ? code : undefined;
            } else if (alabamaPdfHome(url) !== null && reviewedFinalUrls(url).includes(target)) {
              status = pdf ? code : undefined;
            } else if (target === url || hostOf(target) === hostOf(url)) {
              if (code !== undefined) status = code;
            }
          })
        : undefined;
      try {
        const downloadWait = page.waitForEvent('download', { timeout: DOWNLOAD_TIMEOUT_MS }).then(
          (download) => download,
          () => null,
        );
        let response: PathResponse | null = null;
        let failed = false;
        try {
          response = await page.goto(url, { waitUntil: 'load', timeout: PAGE_LOAD_TIMEOUT_MS });
        } catch {
          // A navigation that starts a download ends without a document.
          failed = true;
        }
        if (!failed && response !== null) {
          return { kind: 'document', response };
        }
        if (gate.mainAbort() !== null) {
          return { kind: 'failed' };
        }
        const download = await downloadWait;
        if (download === null) {
          return { kind: 'failed' };
        }
        const bytes = await readCapped(await download.createReadStream(), maxBytes);
        const finalUrl = download.url();
        const observedStatus = status ?? statuses.get(finalUrl) ?? statuses.get(url);
        if (bytes === null) {
          await download.cancel();
        }
        await download.delete().catch(() => undefined);
        return {
          kind: 'download',
          bytes,
          url: finalUrl,
          ...(observedStatus === undefined ? {} : { status: observedStatus }),
        };
      } finally {
        await release?.();
      }
    },
    pressForDownload: (text, maxBytes) =>
      pressForDownloadOn(page, text, gate, (url) => statuses.get(url), maxBytes),
    fetchInPage: (req) => fetchFromPage(page, req),
    close: () => page.close(),
  };
}

/** The path's browser: Playwright's bundled Chromium, or the owner's Chrome when headed. */
export const playwrightDriver: PathDriverFactory = async (fetcher, gate, opts) => {
  const browser = await launchBrowser(opts.headed ? { headed: true, channel: 'chrome' } : {});
  let context: BrowserContext;
  try {
    context = await newHonestContext(browser, fetcher.userAgent);
    await installGate(context, gate);
  } catch (error) {
    await browser.close();
    throw error;
  }
  const statuses = new Map<string, number>();
  context.on('response', (response) => {
    statuses.set(response.url(), response.status());
  });
  let session: FormBrowserSession | null = null;
  return {
    async newPage() {
      return playwrightPage(await context.newPage(), gate, statuses);
    },
    formSession() {
      session ??= formSessionOn(context, gate, fetcher);
      return Promise.resolve(session);
    },
    async close() {
      gate.releaseAll();
      await context.close();
      await browser.close();
    },
  };
};

/** An https URL, an http one upgraded; anything else is refused before the browser sees it. */
function httpsUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchRequestError('not a URL');
  }
  if (url.protocol === 'http:') {
    url.protocol = 'https:';
  }
  if (url.protocol !== 'https:') {
    throw new FetchRequestError('only https URLs are fetched');
  }
  return url.href;
}

/** A page request's headers: never a cookie or an Authorization header; the user agent is ours. */
function pageHeaders(headers: Readonly<Record<string, string>> = {}): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (lower === 'cookie' || lower === 'authorization') {
      throw new FetchRequestError('a page request never sends a cookie or an Authorization header');
    }
    if (lower !== 'user-agent') {
      kept[name] = value;
    }
  }
  return kept;
}

type Loaded = {
  readonly page: PathPage;
  readonly status: number;
};

/**
 * Async FIFO serialization queue ensuring at most one browser operation runs at a time.
 * Always releases its turn on both normal completion and thrown/rejected errors.
 */
export class AsyncSerialQueue {
  private tail: Promise<void> = Promise.resolve();

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release: (() => void) | undefined;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    return previous.then(async () => {
      try {
        return await task();
      } finally {
        release?.();
      }
    });
  }
}

/** Opens the shared browser path over one context (PIPE-browser). The caller closes it. */
export async function openBrowserPath(
  fetcher: PipelineFetcher,
  log: Logger,
  opts: BrowserPathOptions,
): Promise<BrowserPath> {
  const clock = opts.clock ?? systemClock;
  const headed = opts.headed === true;
  const via = headed ? 'browser_local' : 'browser';
  const gate = createRouteGate(fetcher, log, { refusePath: opts.refusePath });
  const driver = await (opts.driver ?? playwrightDriver)(fetcher, gate, { headed });
  const queue = new AsyncSerialQueue();
  // Page loads per host in this process, counted against the cap.
  const loads = new Map<string, number>();
  // Hosts whose main document this process has already read (a 403 to the first one refuses us).
  const documented = new Set<string>();
  let current: PathPage | null = null;
  let form: FormBrowserSession | null = null;

  const takeLoad = (host: string): boolean => {
    const count = loads.get(host) ?? 0;
    if (opts.hostCap > 0 && count >= opts.hostCap) {
      return false;
    }
    loads.set(host, count + 1);
    return true;
  };

  const closeCurrent = async (): Promise<void> => {
    const page = current;
    current = null;
    if (page !== null) {
      try {
        await page.close();
      } finally {
        gate.releaseAll();
      }
    }
  };

  const entryOf = (req: FetchRequest, url: string): ChallengeEntry => ({
    url,
    class: req.class,
    state: req.state ?? null,
    purpose: req.purpose ?? 'cache',
  });

  /** Writes the result's log line and manifest row, and hands the result back. */
  const record = (
    event: 'browser.page' | 'browser.download',
    url: string,
    started: number,
    result: FetchResult,
    finalUrl: string = url,
  ): FetchResult => {
    const ok = result.kind === 'ok' ? result : null;
    const status =
      result.kind === 'ok' || result.kind === 'challenge' || result.kind === 'error'
        ? result.status
        : null;
    const fields = {
      host: hostOf(url),
      result: result.kind,
      ...(result.kind === 'disallowed' || result.kind === 'error' ? { reason: result.reason } : {}),
      marker: result.kind === 'challenge' ? (result.marker ?? null) : null,
      status,
      bytes: ok?.bytes ?? 0,
      durationMs: clock.now() - started,
    };
    if (event === 'browser.page') {
      log.info('browser.page', fields);
    } else {
      log.info('browser.download', fields);
    }
    opts.manifest.add({
      source_id: opts.sourceIdFor?.(url) ?? null,
      url,
      final_url: ok?.finalUrl ?? finalUrl,
      fetched_at: new Date(started).toISOString(),
      via,
      user_agent: fetcher.userAgent,
      status,
      sha256: ok?.sha256 ?? null,
      bytes: ok?.bytes ?? null,
      content_type: ok?.contentType ?? null,
      key: ok?.cacheKey ?? null,
      capture: null,
      run_id: opts.runId,
    });
    return result;
  };

  /** Reports a challenge as the fetcher reports one (blocked in CI, a strike) and ends the page. */
  const challenged = async (
    req: FetchRequest,
    url: string,
    status: number,
    marker: ChallengeMarker,
  ): Promise<FetchResult> => {
    await closeCurrent();
    await fetcher.reportChallenge(hostOf(url), status, entryOf(req, url), marker);
    return { kind: 'challenge', status, marker };
  };

  /** What a refused request means for the call. */
  const refused = async (
    req: FetchRequest,
    url: string,
    reason: RouteAbortReason | 'failed',
  ): Promise<FetchResult> => {
    switch (reason) {
      case 'reload_loop':
        return challenged(req, url, 0, 'reload_loop');
      case 'challenge':
        // robots.txt answered a challenge; robotsFor has already stopped the host.
        await closeCurrent();
        return { kind: 'challenge', status: 0 };
      case 'daily_cap':
      case 'not_https':
        return { kind: 'disallowed', reason };
      case 'forbidden':
      case 'other_host':
      case 'refused_path':
        return { kind: 'disallowed', reason: 'blocked_host' };
      case 'page_closed':
      case 'resource_type':
      case 'failed':
        return { kind: 'error', status: null, reason: 'network' };
    }
  };

  /**
   * Loads `url` as the current page: waits for `load`, stops at a challenged first document, then
   * waits at most SETTLE_TIMEOUT_MS for the network to go quiet. A page load counts against the
   * host's cap.
   */
  const loadMain = async (
    req: FetchRequest,
    url: string,
  ): Promise<Loaded | FetchResult | { readonly downloadStarting: true }> => {
    const host = hostOf(url);
    if (!takeLoad(host)) {
      return { kind: 'disallowed', reason: 'host_cap' };
    }
    await closeCurrent();
    gate.begin(req.schoolShell ? url : undefined);
    const page = await driver.newPage();
    current = page;
    let response: PathResponse | null = null;
    try {
      response = await page.goto(url, req.schoolShell);
    } catch (error) {
      if (gate.pageClosedCapReached()) {
        await closeCurrent();
        return { kind: 'error', status: null, reason: 'network' };
      }
      if (
        gate.mainAbort() === null &&
        canRenderFileDownload(req) &&
        isDownloadStartingError(error)
      ) {
        return { downloadStarting: true };
      }
      return refused(req, url, gate.mainAbort() ?? 'failed');
    }
    if (gate.pageClosedCapReached()) {
      await closeCurrent();
      return { kind: 'error', status: null, reason: 'network' };
    }
    if (response === null) {
      return refused(req, url, gate.mainAbort() ?? 'failed');
    }
    const doc = await readDocument(response);
    const first = !documented.has(host);
    documented.add(host);
    const marker = documentChallenge(doc, { reloadLoop: gate.reloadLoop(), firstToHost: first });
    if (marker !== null) {
      return challenged(req, url, doc.status, marker);
    }
    if (doc.status < 200 || doc.status >= 300) {
      return { kind: 'error', status: doc.status, reason: 'http_status' };
    }
    await page.settle();
    if (gate.pageClosedCapReached()) {
      await closeCurrent();
      return { kind: 'error', status: null, reason: 'network' };
    }
    if (gate.reloadLoop()) {
      return challenged(req, url, doc.status, 'reload_loop');
    }
    return { page, status: doc.status };
  };

  /** Checks and stores a downloaded file under `key`; a challenge body is never stored. */
  const store = async (
    req: FetchRequest,
    url: string,
    key: string | null,
    answer: {
      readonly bytes: Uint8Array;
      readonly contentType: string | null;
      readonly finalUrl: string;
      readonly status: number;
    },
  ): Promise<FetchResult> => {
    const host = hostOf(url);
    if (answer.bytes.byteLength < CHALLENGE_SCAN_BYTES) {
      const marker = classifyChallenge({
        status: answer.status,
        bodyHead: Buffer.from(answer.bytes).toString('utf8'),
      });
      if (marker !== null) {
        return challenged(req, url, answer.status, marker);
      }
    }
    if (reviewedPdf(req)) {
      if (!reviewedFinalUrls(url).includes(answer.finalUrl))
        return { kind: 'error', status: answer.status, reason: 'redirect_refused' };
      if (answer.status !== 200)
        return { kind: 'error', status: answer.status, reason: 'http_status' };
      if (
        (req.state === 'MS' &&
          answer.contentType !== null &&
          answer.contentType.split(';')[0]?.trim().toLowerCase() !== 'application/pdf') ||
        Buffer.from(answer.bytes.subarray(0, 5)).toString('ascii') !== '%PDF-'
      ) {
        return { kind: 'disallowed', reason: 'blocked_host' };
      }
    } else if (key === null && !req.formPdf) {
      if (hostOf(answer.finalUrl) !== host) {
        return { kind: 'error', status: answer.status, reason: 'redirect_refused' };
      }
      if (answer.status < 200 || answer.status >= 300) {
        return { kind: 'error', status: answer.status, reason: 'http_status' };
      }
    }
    const cacheExt =
      req.formPdf || reviewedPdf(req) ? 'pdf' : rawCacheExtension(answer.bytes, answer.contentType);
    const stored = await storeUntrusted(opts.bucket, log, {
      // Cache keyless files by content, as HTTP does.
      key:
        key ??
        bucketKeys.rawCache(createHash('sha256').update(answer.bytes).digest('hex'), cacheExt),
      bytes: answer.bytes,
      contentType: answer.contentType,
      host,
      maxBytes: req.maxBytes ?? UNTRUSTED_FILE_MAX_BYTES,
    });
    if (stored.kind === 'refused') {
      return stored.reason === 'voter_file'
        ? { kind: 'disallowed', reason: 'blocked_host' }
        : { kind: 'error', status: answer.status, reason: 'too_large' };
    }
    await fetcher.noteHostOk?.(host, answer.status);
    return {
      kind: 'ok',
      finalUrl: answer.finalUrl,
      status: answer.status,
      contentType: stored.contentType,
      etag: null,
      lastModified: null,
      sha256: stored.sha256,
      bytes: stored.bytes,
      cacheKey: stored.key,
      via: 'browser',
    };
  };

  const renderUnlocked = async (req: FetchRequest): Promise<FetchResult> => {
    const url = httpsUrl(req.url);
    if (reviewedPdf(req) || (canRenderFileDownload(req) && isDocumentFileUrl(url))) {
      return downloadUnlocked(
        {
          ...req,
          maxBytes: Math.min(req.maxBytes ?? UNTRUSTED_PAGE_MAX_BYTES, UNTRUSTED_PAGE_MAX_BYTES),
        },
        null,
      );
    }
    if (req.formPdf) {
      if (req.class !== 'adapter' || (req.method ?? 'GET') !== 'GET' || req.body !== undefined)
        throw new FetchRequestError('a form needs an adapter GET');
      return downloadUnlocked(req, null);
    }
    const started = clock.now();
    const loaded = await loadMain(req, url);
    if ('downloadStarting' in loaded) {
      return downloadUnlocked(
        {
          ...req,
          maxBytes: Math.min(req.maxBytes ?? UNTRUSTED_PAGE_MAX_BYTES, UNTRUSTED_PAGE_MAX_BYTES),
        },
        null,
        { allowKeylessFile: true, countLoad: false },
      );
    }
    if (!('page' in loaded)) {
      return record('browser.page', url, started, loaded);
    }
    let dom: string;
    try {
      dom = await loaded.page.content();
    } catch {
      return record('browser.page', url, started, {
        kind: 'error',
        status: null,
        reason: 'network',
      });
    }
    // The rendered document is scanned too: Incapsula serves its interstitial with a 200.
    const marker = classifyChallenge({
      status: loaded.status,
      bodyHead: dom.slice(0, CHALLENGE_SCAN_BYTES),
    });
    if (marker !== null) {
      return record(
        'browser.page',
        url,
        started,
        await challenged(req, url, loaded.status, marker),
      );
    }
    if (req.schoolShell) {
      // Store the unchanged rendered document only when the text used for
      // grounding is also visible to a reader on this exact public page.
      const visible = await loaded.page.visibleText?.().catch(() => '');
      const { visibleSchoolPage } = await import('../../crawlers/school-shell.ts');
      if (!visible || !visibleSchoolPage(dom, visible)) {
        await closeCurrent();
        return record('browser.page', url, started, {
          kind: 'error',
          status: loaded.status,
          reason: 'network',
        });
      }
    }
    const finalUrl = loaded.page.url();
    if (req.schoolShell && (finalUrl !== url || gate.mainAbort() !== null)) {
      await closeCurrent();
      return record('browser.page', url, started, {
        kind: 'error',
        status: loaded.status,
        reason: 'redirect_refused',
      });
    }
    const bytes = new Uint8Array(Buffer.from(dom, 'utf8'));
    if (bytes.byteLength > (req.maxBytes ?? UNTRUSTED_PAGE_MAX_BYTES)) {
      return record('browser.page', url, started, {
        kind: 'error',
        status: loaded.status,
        reason: 'too_large',
      });
    }
    const stored = await storeRawBody(opts.bucket, bytes, 'text/html');
    await fetcher.noteHostOk?.(hostOf(url), loaded.status);
    return record('browser.page', url, started, {
      kind: 'ok',
      finalUrl,
      status: loaded.status,
      contentType: 'text/html',
      etag: null,
      lastModified: null,
      sha256: stored.sha256,
      bytes: bytes.byteLength,
      cacheKey: stored.key,
      via: 'browser',
    });
  };

  /** A request made by the current page itself, through its routes (D-1005 item 1). */
  const pageRequest = async (
    req: FetchRequest,
    url: string,
    key: string | null,
    started: number,
  ): Promise<FetchResult> => {
    const page = current;
    if (page === null) {
      throw new FetchRequestError('a page request needs a page the path has loaded');
    }
    const headers = pageHeaders(req.headers);
    gate.begin();
    let answer: PageFetchAnswer;
    try {
      answer = await page.fetchInPage({
        url,
        method: req.method ?? 'GET',
        headers,
        body: req.body === undefined ? null : Buffer.from(req.body).toString('utf8'),
        maxBytes: req.maxBytes ?? UNTRUSTED_FILE_MAX_BYTES,
      });
    } catch {
      return record(
        'browser.download',
        url,
        started,
        await refused(req, url, gate.refusalOf(url) ?? 'failed'),
      );
    }
    if (answer.body === null) {
      return record('browser.download', url, started, {
        kind: 'error',
        status: answer.status,
        reason: 'too_large',
      });
    }
    if (answer.status < 200 || answer.status >= 300) {
      const marker = documentChallenge(
        {
          status: answer.status,
          bodyHead: Buffer.from(answer.body.subarray(0, CHALLENGE_SCAN_BYTES)).toString('utf8'),
          setCookies: [],
        },
        { reloadLoop: false, firstToHost: false },
      );
      return record(
        'browser.download',
        url,
        started,
        marker === null
          ? { kind: 'error', status: answer.status, reason: 'http_status' }
          : await challenged(req, url, answer.status, marker),
      );
    }
    return record(
      'browser.download',
      url,
      started,
      await store(req, url, key, {
        bytes: answer.body,
        contentType: answer.contentType,
        finalUrl: answer.url,
        status: answer.status,
      }),
      answer.url,
    );
  };

  /** What a form step's refusal means for a download. */
  const exportFailure = async (
    req: FetchRequest,
    url: string,
    error: unknown,
  ): Promise<FetchResult> => {
    if (!(error instanceof BrowserExportError)) {
      throw error;
    }
    switch (error.result) {
      case 'challenge':
        await closeCurrent();
        return {
          kind: 'challenge',
          status: 0,
          ...(error.marker === null ? {} : { marker: error.marker }),
        };
      case 'disallowed':
        return refused(
          req,
          url,
          error.reason === 'daily_cap' || error.reason === 'not_https' ? error.reason : 'forbidden',
        );
      case 'error':
        return error.reason === 'too_large'
          ? { kind: 'error', status: null, reason: 'too_large' }
          : { kind: 'error', status: null, reason: 'network' };
    }
  };

  const downloadUnlocked = async (
    req: FetchRequest & {
      readonly control?: string;
      readonly from?: 'navigation' | 'page_request';
    },
    key: string | null,
    internal: { readonly allowKeylessFile?: boolean; readonly countLoad?: boolean } = {},
  ): Promise<FetchResult> => {
    const started = clock.now();
    const url = httpsUrl(req.url);
    const maxBytes = req.maxBytes ?? UNTRUSTED_FILE_MAX_BYTES;
    const isDocumentDownload =
      reviewedPdf(req) ||
      (canRenderFileDownload(req) &&
        (isDocumentFileUrl(url) || internal.allowKeylessFile === true));
    if (key === null && !req.formPdf && !isDocumentDownload)
      throw new FetchRequestError('a download needs a destination');
    if (req.from === 'page_request') {
      return pageRequest(req, url, key, started);
    }
    if (req.control !== undefined) {
      const loaded = await loadMain(req, url);
      if ('downloadStarting' in loaded) {
        return record('browser.download', url, started, {
          kind: 'error',
          status: null,
          reason: 'network',
        });
      }
      if (!('page' in loaded)) {
        return record('browser.download', url, started, loaded);
      }
      let exported: ExportResult;
      try {
        exported = await loaded.page.pressForDownload(req.control, maxBytes);
      } catch (error) {
        return record('browser.download', url, started, await exportFailure(req, url, error));
      }
      return record(
        'browser.download',
        url,
        started,
        await store(req, url, key, {
          bytes: exported.bytes,
          contentType: null,
          finalUrl: exported.finalUrl,
          status: exported.status,
        }),
        exported.finalUrl,
      );
    }
    const host = hostOf(url);
    if (internal.countLoad !== false && !takeLoad(host)) {
      return record('browser.download', url, started, { kind: 'disallowed', reason: 'host_cap' });
    }
    await closeCurrent();
    gate.begin();
    const page = await driver.newPage();
    current = page;
    const answer = await page.navigateForFile(url, maxBytes, req.formPdf || isDocumentDownload);
    if (gate.reloadLoop()) {
      return record('browser.download', url, started, await refused(req, url, 'reload_loop'));
    }
    switch (answer.kind) {
      case 'failed':
        return record(
          'browser.download',
          url,
          started,
          await refused(req, url, gate.mainAbort() ?? 'failed'),
        );
      case 'download':
        if (reviewedPdf(req) && answer.status === undefined) {
          return record('browser.download', url, started, {
            kind: 'error',
            status: null,
            reason: 'network',
          });
        }
        if (answer.bytes === null) {
          return record('browser.download', url, started, {
            kind: 'error',
            status: null,
            reason: 'too_large',
          });
        }
        return record(
          'browser.download',
          url,
          started,
          await store(req, url, key, {
            bytes: answer.bytes,
            contentType: null,
            finalUrl: answer.url,
            status: answer.status ?? 200,
          }),
          answer.url,
        );
      case 'document': {
        const doc = await readDocument(answer.response);
        const first = !documented.has(host);
        documented.add(host);
        const marker = documentChallenge(doc, { reloadLoop: false, firstToHost: first });
        if (marker !== null) {
          return record(
            'browser.download',
            url,
            started,
            await challenged(req, url, doc.status, marker),
          );
        }
        if (doc.status < 200 || doc.status >= 300) {
          return record('browser.download', url, started, {
            kind: 'error',
            status: doc.status,
            reason: 'http_status',
          });
        }
        if (doc.body.byteLength > maxBytes) {
          return record('browser.download', url, started, {
            kind: 'error',
            status: doc.status,
            reason: 'too_large',
          });
        }
        const finalUrl = answer.response.url();
        return record(
          'browser.download',
          url,
          started,
          await store(req, url, key, {
            bytes: doc.body,
            contentType: doc.contentType,
            finalUrl,
            status: doc.status,
          }),
          finalUrl,
        );
      }
    }
  };

  /** The session's form steps, each page load counted against its host's cap and each export recorded. */
  const wrapForm = (session: FormBrowserSession): FormBrowserSession => {
    const loading = <T>(pageUrl: string, step: () => Promise<T>): Promise<T> =>
      queue.enqueue(async () => {
        if (!takeLoad(hostOf(pageUrl))) {
          throw new BrowserExportError('disallowed', 'host_cap');
        }
        await closeCurrent();
        return step();
      });
    const exported = (pageUrl: string, started: number, result: ExportResult): ExportResult => {
      opts.manifest.add({
        source_id: opts.sourceIdFor?.(pageUrl) ?? null,
        url: pageUrl,
        final_url: result.finalUrl,
        fetched_at: new Date(started).toISOString(),
        via,
        user_agent: fetcher.userAgent,
        status: result.status,
        sha256: createSha256(result.bytes),
        bytes: result.bytes.byteLength,
        content_type: null,
        key: null,
        capture: null,
        run_id: opts.runId,
      });
      return result;
    };
    return {
      readElectionIds: (pageUrl, state, select) =>
        loading(pageUrl, () => session.readElectionIds(pageUrl, state, select)),
      readSelectOptions: (args) => loading(args.pageUrl, () => session.readSelectOptions(args)),
      readTablePages: (args) => loading(args.pageUrl, () => session.readTablePages(args)),
      ...(session.exportPostBack
        ? {
            async exportPostBack(args: PostBack) {
              const started = clock.now();
              const submit = session.exportPostBack?.bind(session);
              if (!submit) throw new BrowserExportError('error', 'control');
              return exported(
                args.pageUrl,
                started,
                await loading(args.pageUrl, () => submit(args)),
              );
            },
          }
        : {}),
      async exportDownload(args) {
        const started = clock.now();
        return exported(
          args.pageUrl,
          started,
          await loading(args.pageUrl, () => session.exportDownload(args)),
        );
      },
      async exportAfterChoices(args) {
        const started = clock.now();
        return exported(
          args.pageUrl,
          started,
          await loading(args.pageUrl, () => session.exportAfterChoices(args)),
        );
      },
      close: () => session.close(),
    };
  };

  const render = (req: FetchRequest): Promise<FetchResult> =>
    queue.enqueue(() => renderUnlocked(req));

  const download = (
    req: FetchRequest & {
      readonly control?: string;
      readonly from?: 'navigation' | 'page_request';
    },
    key: string | null,
  ): Promise<FetchResult> => queue.enqueue(() => downloadUnlocked(req, key));

  return {
    render,
    download,
    form() {
      return queue.enqueue(async () => {
        form ??= wrapForm(await driver.formSession());
        return form;
      });
    },
    close() {
      return queue.enqueue(async () => {
        try {
          await closeCurrent();
          await form?.close();
          await driver.close();
        } finally {
          await opts.manifest.flush();
        }
      });
    },
  };
}

function createSha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
