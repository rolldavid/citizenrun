import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit as honoBodyLimit } from 'hono/body-limit';
import { ApiError } from '@citizenrun/shared';
import type { Deps } from '../deps.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import type { RouteMetaIndex } from './route-meta.ts';

/** The body limit of a `/v1` route that states none. */
export const DEFAULT_BODY_LIMIT_BYTES = 65_536; // L-body-limit

/**
 * How long the request says it is, when nothing else in it says how long: the server reads no further.
 * Null without that. A body whose length nobody said is only known to be too long once it has been read.
 */
export function saidLength(c: Context<RouterEnv>): number | null {
  const length = c.req.header('content-length');
  return length === undefined ||
    !/^\d+$/.test(length) ||
    c.req.header('transfer-encoding') !== undefined
    ? null
    : Number(length);
}

const LIMITED_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const limiters = new Map<number, MiddlewareHandler<RouterEnv>>();

/** Holds a body to so many bytes: from `Content-Length`, and while it is read. 413 above that. */
export function holdBodyTo(maxSize: number): MiddlewareHandler<RouterEnv> {
  let limiter = limiters.get(maxSize);
  if (limiter === undefined) {
    limiter = honoBodyLimit({
      maxSize,
      onError: () => {
        throw new ApiError('payload_too_large');
      },
    });
    limiters.set(maxSize, limiter);
  }
  return limiter;
}

/**
 * L-body-limit for `/v1`: a write may carry at most its route's `bodyLimitBytes`, and 65,536 bytes
 * when the route states none or no route's metadata matched (D-854), checked from `Content-Length`
 * and while reading; over it is 413 `payload_too_large`. On a route with a `largeBodyLimitBytes` nothing
 * is read here: `largeBody` decides about it once it is known who asks.
 */
export function bodyLimit(_deps: Deps, index: RouteMetaIndex): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    if (!LIMITED_METHODS.has(c.req.method)) {
      await next();
      return;
    }
    const meta = index.match(c);
    const most = meta?.largeBodyLimitBytes;
    if (most !== undefined && saidLength(c) === null) {
      await next();
      return;
    }
    return holdBodyTo(most ?? meta?.bodyLimitBytes ?? DEFAULT_BODY_LIMIT_BYTES)(c, next);
  };
}
