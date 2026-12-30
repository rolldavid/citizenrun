import type { Readable } from 'node:stream';
import type { FormBrowserSession } from './browser.ts';
import type { ChallengeMarker, ExpectedPayloadKind } from './challenge.ts';

export type FetchClass =
  | 'dataset' // bulk downloads from statistical agencies and open-data hosts (stage 1, 2, 7, 11)
  | 'adapter' // candidate lists, results exports, forms (stage 8, 7, 12)
  | 'crawl' // government websites for stage 6, website validation, template quote grounding
  | 'api'; // Wikimedia, Wikidata, Congress.gov, ArcGIS and Socrata catalogs

export type FetchRequest = {
  /** Request a browser-local receipt signal. Does not change the permitted transport. */
  readonly checkCitation?: true;
  readonly url: string; // https only; an http URL is upgraded to https first
  readonly class: FetchClass;
  readonly method?: 'GET' | 'HEAD' | 'POST';
  readonly body?: Uint8Array; // POST: replayed WebForms posts only
  readonly headers?: Readonly<Record<string, string>>; // never a cookie from a login; never Authorization except the api.data.gov key
  readonly conditional?: { readonly etag: string | null; readonly lastModified: string | null };
  readonly maxBytes?: number; // default: 20 MB pages, 200 MB datasets (streamed to the bucket)
  readonly state?: string; // the state the request serves, for election night
  readonly purpose?: string; // 'cache' (the default), 'snapshot:<source id>' or 'fec_raw:<committee id>': how a queued URL is finished by the local fetch (PIPE-host-registry)
  /** A redirect is followed only to a URL this accepts; otherwise the answer is `redirect_refused` and the target is never contacted. Every redirect is followed when absent. */
  readonly followRedirect?: (url: string) => boolean;
  /** For stream calls only. Never queue the link or enter a browser path which caches its response. */
  readonly transientStream?: true;
  /**
   * Opt-in per-run anonymous session cookie jar scoped strictly to the exact request host (e.g.
   * public ASP.NET WebForms postbacks without any sign-in). Cookies stay strictly in memory inside
   * the fetcher instance, are never persisted or logged, never cross hosts, and clear on `close()`.
   * Caller-supplied `Cookie` headers remain forbidden.
   */
  readonly anonymousSession?: true;
  /** Read the original candidate-form file in a browser, never the HTML PDF viewer. */
  readonly formPdf?: true;
  /** Render an approved registered district page whose HTTP document was an empty application shell. */
  readonly schoolShell?: true;
  /** Optional pre-answer response-header timeout in milliseconds, clamped safely at MAX_HEADERS_TIMEOUT_MS. */
  readonly headersTimeoutMs?: number;
  /** Optional expected payload format; guards against caching disguised HTML or soft-block responses. */
  readonly expectedKind?: ExpectedPayloadKind;
  /**
   * Ephemeral anonymous session cookie header (e.g. from a preceding public page on the same host),
   * kept in memory only, never logged, and stripped on any cross-host redirect.
   */
  readonly sessionCookie?: string;
  /**
   * When true for an `http://` URL, probe the `http://` endpoint without prematurely upgrading it
   * and accept it ONLY if it responds with a 3xx redirect directly to `https://` on the same
   * domain. Any plain-HTTP response or cross-domain/non-HTTPS redirect returns `not_https`.
   */
  readonly allowHttpToHttpsRedirect?: true;
};

export type FetchResult =
  | {
      readonly kind: 'ok';
      readonly finalUrl: string;
      readonly status: number;
      readonly contentType: string | null;
      readonly etag: string | null;
      readonly lastModified: string | null;
      /** Response `Content-Length` header when present and valid (needed for HEAD requests whose `bytes` is 0). */
      readonly contentLength?: number | null;
      readonly sha256: string;
      readonly bytes: number;
      readonly cacheKey: string; // cache/raw/<sha256>.<ext>
      /** Set when the body is the document a browser rendered (PIPE-browser). */
      readonly via?: 'browser';
    }
  | { readonly kind: 'not_modified'; readonly finalUrl: string }
  | {
      readonly kind: 'disallowed';
      /** Manual-only form sources go to the owner, never a local browser. */
      readonly manualForm?: true;
      /** Only a browser-local page may supply evidence to a citation reader. */
      readonly localBrowser?: true;
      /**
       * `retry_later`: the host asked for a wait over the limit or spent its busy retries for this run.
       * `election_night_pace`: a results host read on election night was asked less than 30
       * minutes before (D-945).
       * `needs_browser`: a `browser` URL asked for by a process that has no browser (D-1005).
       * `local_only`: a `browser-local` or `manual` URL asked for outside `collect-local`.
       * `terms_unread`: a URL whose register row is `browser` and records no terms reading yet;
       * no request is made until the reading is recorded (ruling R2).
       * `host_cap`: the browser path's page loads per host per run are spent.
       */
      readonly reason:
        | 'blocked_host'
        | 'daily_cap'
        | 'election_night'
        | 'election_night_pace'
        | 'not_https'
        | 'retry_later'
        | 'needs_browser'
        | 'local_only'
        | 'terms_unread'
        | 'host_cap';
    }
  | {
      readonly kind: 'challenge';
      readonly status: number;
      /** What kind of challenge it was, when known (7.1 rule 5). */
      readonly marker?: ChallengeMarker;
    }
  | {
      readonly kind: 'error';
      readonly status: number | null;
      readonly reason:
        | 'timeout'
        | 'too_large'
        | 'network'
        | 'http_status'
        | 'too_many_redirects'
        | 'redirect_refused' // the request's `followRedirect` refused the target
        | 'unexpected_payload'; // HTTP 200 payload failed magic-byte or expected-format guard
      /**
       * An `api` request's `http_status` answer only (D-984): the first 4 KB of the body as text,
       * null when it could not be read. Never logged.
       */
      readonly bodyHead?: string | null;
    };

/** What `stream()` came to: the body was handed to the consumer, or any result but `ok`. */
export type StreamResult =
  | {
      readonly kind: 'streamed';
      readonly finalUrl: string;
      readonly status: number;
      readonly bytes: number;
      readonly aborted: boolean;
    }
  | Exclude<FetchResult, { kind: 'ok' }>;

/** The answer's status and headers, given to the consumer before it reads a byte. */
export type StreamMeta = {
  readonly status: number;
  readonly contentType: string | null;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly contentRange: string | null;
  readonly contentLength: number | null;
  /** Ephemeral `Set-Cookie` response headers for in-memory anonymous sessions; never logged or persisted. */
  readonly setCookies?: readonly string[];
};

export interface Fetcher {
  fetch(req: FetchRequest): Promise<FetchResult>;
  /** Streams the body into the data bucket under `key` instead of the cache (datasets). */
  download(req: FetchRequest, key: string): Promise<FetchResult>;
  /** Applies every rule of the crawl policy (D-331) but never writes the body to the cache or the bucket; `consume` reads it and may abort. */
  stream(
    req: FetchRequest,
    consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
  ): Promise<StreamResult>;
}

/** How a collected copy was read (PIPE-browser, PIPE-collect). */
export type CollectedVia = 'http' | 'browser' | 'browser_local' | 'wayback' | 'corpus_law';

/**
 * One provenance row of a rendered page, a download or a mirror read, in
 * `pipeline-state/browser/manifests/<run id>.ndjson.gz` (PIPE-browser). It never holds a body, a
 * cookie or a header value.
 */
export type BrowserManifestRow = {
  readonly source_id: string | null;
  readonly url: string;
  readonly final_url: string;
  readonly fetched_at: string;
  readonly via: CollectedVia;
  readonly user_agent: string;
  readonly status: number | null;
  readonly sha256: string | null;
  readonly bytes: number | null;
  readonly content_type: string | null;
  readonly key: string | null;
  /** The archive's capture of a mirror read; null for a live read. */
  readonly capture: { readonly url: string; readonly captured_at: string } | null;
  readonly run_id: string;
};

/** Collects a run's manifest rows and writes them to the run's manifest key. */
export interface ManifestWriter {
  add(row: BrowserManifestRow): void;
  /** Writes every row added so far; a run with no row writes nothing. */
  flush(): Promise<void>;
}

/** The shared browser fetch path (PIPE-browser, PIPE-collect). */
export interface BrowserPath {
  /** The page's DOM after load and settle, stored in the raw cache as text/html; `ok.via` is 'browser'. */
  render(req: FetchRequest): Promise<FetchResult>;
  /** A file the page gives: by pressing a control, by navigating to it, or by a request from the page's own context. */
  download(
    req: FetchRequest & {
      readonly control?: string;
      readonly from?: 'navigation' | 'page_request';
    },
    key: string,
  ): Promise<FetchResult>;
  /** The form steps of the existing session (choices, presses, paged tables). */
  form(): Promise<FormBrowserSession>;
  close(): Promise<void>;
}
