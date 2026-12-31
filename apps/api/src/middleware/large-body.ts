import type { MiddlewareHandler } from 'hono';
import { ApiError } from '@citizenrun/shared';
import type { Deps } from '../deps.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import { groupsOpen } from '../services/protected/host.ts';
import { DEFAULT_BODY_LIMIT_BYTES, holdBodyTo, saidLength } from './body-limit.ts';
import type { RouteMetaIndex } from './route-meta.ts';

/** Large bodies of one person that this process takes at once. */
export const LARGE_BODIES_OF_ONE = 2;
/** And of everybody: each is some eight megabytes, and several times that while it is read. */
export const LARGE_BODIES_AT_ONCE = 8;
/** When another try is worth it. */
const AGAIN_AFTER_SECONDS = 5;

/**
 * Bodies above a route's `bodyLimitBytes`, up to its `largeBodyLimitBytes`: what the largest private
 * groups need. It comes after the session and the rate limits and before anything is read, so nobody
 * fills the memory of the server without an account, and one account does it for a moment. While private
 * groups are closed there is no such body: 413 `payload_too_large`. One too many at once is 429
 * `rate_limited`. A body whose length nobody said counts as a large one.
 */
export function largeBody(
  deps: Deps,
  index: RouteMetaIndex,
  isOpen: () => Promise<boolean> = () => groupsOpen(deps),
): MiddlewareHandler<RouterEnv> {
  const reading = new Map<string, number>();
  let all = 0;
  return async (c, next) => {
    const meta = index.match(c);
    const usual = meta?.bodyLimitBytes ?? DEFAULT_BODY_LIMIT_BYTES;
    const most = meta?.largeBodyLimitBytes;
    const said = saidLength(c);
    if (most === undefined || (said !== null && said <= usual)) {
      await next();
      return;
    }
    const viewer = c.get('viewer');
    if (viewer === null || !(await isOpen())) {
      // Without a length it may be a small one all the same.
      return holdBodyTo(usual)(c, next);
    }
    const { userId } = viewer;
    const own = reading.get(userId) ?? 0;
    if (own >= LARGE_BODIES_OF_ONE || all >= LARGE_BODIES_AT_ONCE) {
      throw new ApiError('rate_limited', { retryAfterSeconds: AGAIN_AFTER_SECONDS });
    }
    reading.set(userId, own + 1);
    all += 1;
    try {
      return await holdBodyTo(most)(c, next);
    } finally {
      all -= 1;
      const left = (reading.get(userId) ?? 1) - 1;
      if (left === 0) {
        reading.delete(userId);
      } else {
        reading.set(userId, left);
      }
    }
  };
}
