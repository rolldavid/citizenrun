// E-WEB-22 and E-WEB-23: the open-in-app host, `go.<host>` (D-167), off while the variant has no host.
import { brandVariant, goHost, variantForAppEnv } from '@citizenrun/shared';
import type { Context, MiddlewareHandler } from 'hono';
import type { Deps } from '../deps.ts';
import type { ApiEnv } from '../env.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import type { WellKnownFiles } from './well-known.ts';

const PLAIN_TEXT = 'text/plain; charset=utf-8';

/** The go host of an environment's variant, or null while the variant has no host (OI-domain). */
export function resolveGoHostName(appEnv: ApiEnv['APP_ENV']): string | null {
  const variant = variantForAppEnv(appEnv);
  // goHost throws for a null host, so the check comes first.
  return brandVariant(variant).host === null ? null : goHost(variant);
}

function notFound(c: Context<RouterEnv>): Response {
  c.set('errorCode', 'not_found');
  return c.text('Not found', 404, { 'Content-Type': PLAIN_TEXT, 'Cache-Control': 'no-store' });
}

/**
 * Answers every request whose host is `goHostName` under the `web_wellknown` limiter, and passes
 * every other request on. No session is read.
 */
export const goHostDispatch: (
  goHostName: string,
  files: WellKnownFiles,
  deps: Deps,
  env: ApiEnv,
) => MiddlewareHandler<RouterEnv> = (goHostName, _files, deps) => {
  const host = goHostName.toLowerCase();
  const limiter = limit(deps, 'web_wellknown');
  return async (c, next) => {
    if (new URL(c.req.url).hostname.toLowerCase() !== host) {
      await next();
      return;
    }
    const limited = await limiter(c, async () => {});
    return limited ?? notFound(c);
  };
};
