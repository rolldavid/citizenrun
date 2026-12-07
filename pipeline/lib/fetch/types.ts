import type { Readable } from 'node:stream';

export type FetchClass =
  | 'dataset' // bulk downloads from statistical agencies and open-data hosts (stage 1, 2, 7, 11)
  | 'adapter' // candidate lists, results exports, forms (stage 8, 7, 12)
  | 'crawl' // government websites for stage 6, website validation, template quote grounding
  | 'api'; // Wikimedia, Wikidata, Congress.gov, ArcGIS and Socrata catalogs

export type FetchRequest = {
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
};

export type FetchResult =
  | {
      readonly kind: 'ok';
      readonly finalUrl: string;
      readonly status: number;
      readonly contentType: string | null;
      readonly etag: string | null;
      readonly lastModified: string | null;
      readonly sha256: string;
      readonly bytes: number;
      readonly cacheKey: string; // cache/raw/<sha256>.<ext>
    }
  | { readonly kind: 'not_modified'; readonly finalUrl: string }
  | {
      readonly kind: 'disallowed';
      /**
       * `retry_later`: crawl only, the host asked for a wait over a minute (D-884).
       * `election_night_pace`: a results host read on election night was asked less than 30
       * minutes before (D-945).
       */
      readonly reason:
        | 'blocked_host'
        | 'daily_cap'
        | 'election_night'
        | 'election_night_pace'
        | 'not_https'
        | 'retry_later';
    }
  | { readonly kind: 'challenge'; readonly status: number }
  | {
      readonly kind: 'error';
      readonly status: number | null;
      readonly reason:
        | 'timeout'
        | 'too_large'
        | 'network'
        | 'http_status'
        | 'too_many_redirects'
        | 'redirect_refused'; // the request's `followRedirect` refused the target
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
