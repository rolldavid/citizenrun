// How a named recipe reaches a public endpoint (D-1005 item 1): through the fetcher when the
// endpoint's collection mode is `http`, or, when it is `browser` (or in collect-local), from inside
// the agency's own application page in the shared browser path, as the page itself calls it. Every
// answer is held at a key the recipe gives, read into memory, and the held copy deleted.
import { loadSources, sourceHostRules } from '../../../lib/data-files.ts';
import { readHostModes } from '../../../lib/fetch/host-modes.ts';
import { NO_MODE_RULES, effectiveMode } from '../../../lib/fetch/modes.ts';
import type { HostModes, ModeRules, SourceMode } from '../../../lib/fetch/modes.ts';
import { jsonExport } from '../../../lib/fetch/recipes/json-export.ts';
import type { BrowserPath, CollectedVia, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { CollectContext, CollectOutcome } from '../../types.ts';

/** The effective collection mode of a URL. */
export type ModeOf = (url: string) => Promise<SourceMode>;

let registerRules: Promise<ModeRules> | null = null;

/** The register's URL-to-mode rules, read once per process. */
function registerModeRules(): Promise<ModeRules> {
  registerRules ??= loadSources().then(
    (sources) => sourceHostRules(sources).modeRules ?? NO_MODE_RULES,
  );
  return registerRules;
}

/** A URL's mode from the register and the hosts' recorded modes (PIPE-host-registry). */
export function registerModeOf(bucket: DataBucket): ModeOf {
  let hostModes: Promise<HostModes> | null = null;
  return async (url) => {
    hostModes ??= readHostModes(bucket);
    const [rules, modes] = await Promise.all([registerModeRules(), hostModes]);
    return effectiveMode(url, rules, modes).mode;
  };
}

/** One call to an endpoint. */
export type EndpointCall = {
  readonly url: string;
  readonly method: 'GET' | 'POST';
  readonly json?: unknown;
  readonly maxBytes: number;
  readonly state: string;
  /** Where the answer is held while it is read; deleted after. */
  readonly holdKey: string;
};

/** An answer read into memory, or why there is none. */
export type EndpointAnswer =
  | {
      readonly kind: 'read';
      readonly bytes: Uint8Array;
      readonly contentType: string | null;
      readonly finalUrl: string;
      readonly status: number;
    }
  | Exclude<FetchResult, { kind: 'ok' }>
  /** A challenge to the application page, which names its own host. */
  | (Extract<FetchResult, { kind: 'challenge' }> & { readonly host: string });

export interface EndpointTransport {
  readonly via: CollectedVia;
  call(call: EndpointCall): Promise<EndpointAnswer>;
}

/** Reads a stored answer at `key` and deletes it. */
async function takeHeld(
  bucket: DataBucket,
  result: Extract<FetchResult, { kind: 'ok' }>,
): Promise<EndpointAnswer> {
  const bytes = await bucket.getBytes(result.cacheKey);
  await bucket.delete([result.cacheKey]);
  if (bytes === null) {
    return { kind: 'error', status: result.status, reason: 'network' };
  }
  return {
    kind: 'read',
    bytes,
    contentType: result.contentType,
    finalUrl: result.finalUrl,
    status: result.status,
  };
}

/** The fetcher's path: `jsonExport` downloads the answer to the hold key. */
export function httpTransport(
  fetcher: Pick<Fetcher, 'fetch' | 'download'>,
  bucket: DataBucket,
): EndpointTransport {
  return {
    via: 'http',
    async call(call) {
      const result = await jsonExport(fetcher, {
        url: call.url,
        method: call.method,
        ...(call.json === undefined ? {} : { json: call.json }),
        sink: { rawKey: call.holdKey },
        maxBytes: call.maxBytes,
        state: call.state,
      });
      return result.kind === 'ok' ? takeHeld(bucket, result) : result;
    },
  };
}

/**
 * The browser path: the application page is rendered once, then each call is a request made by
 * that page itself (`page_request`). A failure to load the page, or a challenge, ends every later
 * call with the same result: a challenge is never retried in the same run.
 */
export function browserTransport(
  path: BrowserPath,
  bucket: DataBucket,
  opts: { readonly appPage: string; readonly state: string; readonly local: boolean },
): EndpointTransport {
  let opened: Promise<EndpointAnswer | null> | null = null;
  let stopped: EndpointAnswer | null = null;
  const open = (): Promise<EndpointAnswer | null> => {
    opened ??= path
      .render({ url: opts.appPage, class: 'adapter', state: opts.state })
      .then((result) => {
        if (result.kind === 'ok') {
          return null;
        }
        return result.kind === 'challenge' ? { ...result, host: hostOf(opts.appPage) } : result;
      });
    return opened;
  };
  return {
    via: opts.local ? 'browser_local' : 'browser',
    async call(call) {
      const failed = stopped ?? (await open());
      if (failed !== null) {
        return failed;
      }
      const body =
        call.json === undefined
          ? undefined
          : new Uint8Array(Buffer.from(JSON.stringify(call.json), 'utf8'));
      const result = await path.download(
        {
          url: call.url,
          class: 'api',
          method: call.method,
          headers: {
            accept: 'application/json, text/plain, */*',
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          maxBytes: call.maxBytes,
          state: call.state,
          ...(body === undefined ? {} : { body }),
          from: 'page_request',
        },
        call.holdKey,
      );
      if (result.kind === 'ok') {
        return takeHeld(bucket, result);
      }
      if (result.kind === 'challenge' || result.kind === 'disallowed') {
        stopped = result;
      }
      return result;
    },
  };
}

/** The transport for an endpoint, or the outcome that refuses it without a request. */
export async function endpointTransport(
  ctx: CollectContext,
  opts: {
    readonly endpoint: string;
    readonly appPage: string;
    readonly state: string;
    readonly modeOf: ModeOf;
  },
): Promise<EndpointTransport | CollectOutcome> {
  const mode = await opts.modeOf(opts.endpoint);
  if (!ctx.local && (mode === 'browser-local' || mode === 'manual')) {
    return { result: 'disallowed', reason: 'local_only' };
  }
  if (ctx.local || mode === 'browser') {
    return browserTransport(await ctx.browser(), ctx.run.bucket, {
      appPage: opts.appPage,
      state: opts.state,
      local: ctx.local,
    });
  }
  return httpTransport(ctx.fetcher, ctx.run.bucket);
}

/** True for a transport, false for a refusal outcome. */
export function isTransport(value: EndpointTransport | CollectOutcome): value is EndpointTransport {
  return 'call' in value;
}

/** The lower-case host of a URL (log lines carry hosts only). */
export function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

/** The outcome of an answer that is not `read`. */
export function outcomeOf(
  answer: Exclude<EndpointAnswer, { kind: 'read' }>,
  url: string,
): CollectOutcome {
  switch (answer.kind) {
    case 'challenge':
      return {
        result: 'challenge',
        host: 'host' in answer ? answer.host : hostOf(url),
        marker: answer.marker ?? null,
      };
    case 'disallowed':
      return { result: 'disallowed', reason: answer.reason };
    case 'not_modified':
      return { result: 'error', reason: 'not_modified' };
    case 'error':
      return {
        result: 'error',
        reason:
          answer.status !== null && answer.status >= 500
            ? 'server_error'
            : answer.status !== null && answer.reason === 'http_status'
              ? `http_${String(answer.status)}`
              : answer.reason,
      };
  }
}
