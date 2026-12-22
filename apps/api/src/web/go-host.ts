// E-WEB-22 and E-WEB-23: the open-in-app host, `go.<host>` (D-167), off while the variant has no host.
import { brandVariant, goHost, routeClassOf, variantForAppEnv } from '@citizenrun/shared';
import type { Context, MiddlewareHandler } from 'hono';
import type { Deps } from '../deps.ts';
import type { ApiEnv } from '../env.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import {
  associationFileCompress,
  associationFileResponse,
  wellKnownNotFound,
} from './well-known.ts';
import type { WellKnownFiles } from './well-known.ts';

const GO_ASSOCIATION_PATH = '/.well-known/apple-app-site-association';

/** The go host of an environment's variant, or null while the variant has no host (OI-domain). */
export function resolveGoHostName(appEnv: ApiEnv['APP_ENV']): string | null {
  const variant = variantForAppEnv(appEnv);
  // goHost throws for a null host, so the check comes first.
  return brandVariant(variant).host === null ? null : goHost(variant);
}

export type UaTarget = 'ios' | 'android' | 'desktop';

/** L-ua-target: iPhone, iPad or iPod in the user agent is ios; Android is android; anything else, including an iPad that reports a desktop agent, is desktop. */
export function classifyUserAgent(userAgent: string | null | undefined): UaTarget {
  if (userAgent === null || userAgent === undefined) {
    return 'desktop';
  }
  if (userAgent.includes('iPhone') || userAgent.includes('iPad') || userAgent.includes('iPod')) {
    return 'ios';
  }
  return userAgent.includes('Android') ? 'android' : 'desktop';
}

/** E-WEB-23's Location for a path on the go host. */
export function goHostLocation(input: {
  target: UaTarget;
  path: string;
  publicUrl: string;
  appStoreUrl: string | null;
  playStoreUrl: string | null;
}): string {
  if (input.target === 'ios' && input.appStoreUrl !== null) {
    return input.appStoreUrl;
  }
  if (input.target === 'android' && input.playStoreUrl !== null) {
    return input.playStoreUrl;
  }
  // A phone without its store URL goes where a desktop visitor goes (9.8).
  const origin = input.publicUrl.endsWith('/') ? input.publicUrl.slice(0, -1) : input.publicUrl;
  const routeClass = routeClassOf(input.path);
  const known = routeClass === 'public' || routeClass === 'auth' || routeClass === 'session';
  return known ? `${origin}${input.path}` : `${origin}/`;
}

/** E-WEB-22: the go host's own association file, gzip-compressed when the client accepts it. */
async function goAssociationFile(
  c: Context<RouterEnv, string>,
  file: string | null,
  gzip: MiddlewareHandler<RouterEnv>,
): Promise<Response> {
  await gzip(c, () => {
    c.res = associationFileResponse(c, file);
    return Promise.resolve();
  });
  return c.res;
}

/**
 * Answers every request whose host is `goHostName` under the `web_wellknown` limiter, and passes
 * every other request on. No session is read and no click is counted (E-WEB-34 counts it).
 */
export function goHostDispatch(
  goHostName: string,
  files: WellKnownFiles,
  deps: Deps,
  env: ApiEnv,
): MiddlewareHandler<RouterEnv> {
  const host = goHostName.toLowerCase();
  const limiter = limit(deps, 'web_wellknown');
  const gzip = associationFileCompress();
  return async (c, next) => {
    // In production @hono/node-server builds the request URL from the Host header.
    const url = new URL(c.req.url);
    if (url.hostname.toLowerCase() !== host) {
      await next();
      return;
    }
    const limited = await limiter(c, async () => {});
    if (limited instanceof Response) {
      return limited;
    }
    const method = c.req.method;
    if (method !== 'GET' && method !== 'HEAD') {
      return wellKnownNotFound(c);
    }
    if (url.pathname === GO_ASSOCIATION_PATH) {
      return goAssociationFile(c, files.goApple, gzip);
    }
    // E-WEB-23: the query is never carried.
    const location = goHostLocation({
      target: classifyUserAgent(c.req.header('User-Agent')),
      path: url.pathname,
      publicUrl: env.PUBLIC_URL,
      appStoreUrl: env.APP_STORE_URL,
      playStoreUrl: env.PLAY_STORE_URL,
    });
    return c.body(null, 302, { Location: location, 'Cache-Control': 'no-store' });
  };
}
