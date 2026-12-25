import type { MiddlewareHandler } from 'hono';
import { ApiError } from '@citizenrun/shared';
import type { RateLimitPolicyName } from '../../config/rate-limits.ts';
import type { Deps } from '../../deps.ts';
import { checkRateLimitPolicy } from '../../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';

// The middleware of the tile and map group (D-163): errors are never cached, and the
// rate limit answers with the JSON envelope, not the web routes' plain text.

const ERROR_STATUS_FLOOR = 400;

/** For /tiles/* and /map/*: after next(), a response with status 400 or more gets Cache-Control: no-store. */
export function tileGroupHeaders(): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    await next();
    if (c.res.status >= ERROR_STATUS_FLOOR) {
      c.header('Cache-Control', 'no-store');
    }
  };
}

/** The route's rate-limit policy, answered with the JSON envelope: a refusal sets retryAfterSeconds and throws ApiError('rate_limited'). */
export function tileLimit(deps: Deps, policy: RateLimitPolicyName): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    const result = await checkRateLimitPolicy(deps, {
      policy,
      userId: null,
      addrHash: c.get('addrHash'),
      networkHash: c.get('networkHash'),
      now: deps.clock.now(),
    });
    if (!result.ok) {
      c.set('retryAfterSeconds', result.retryAfterSeconds);
      throw new ApiError('rate_limited');
    }
    await next();
  };
}
