// E-WEB-34: the logged-out nudge click beacon.
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Deps } from '../deps.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';

const PLAIN_TEXT = 'text/plain; charset=utf-8';

function notFound(c: Context<RouterEnv>): Response {
  c.set('errorCode', 'not_found');
  return c.text('Not found', 404, { 'Content-Type': PLAIN_TEXT, 'Cache-Control': 'no-store' });
}

/**
 * `POST /r/:nudgeId`, mounted at the root in the route registry: level `none`, the session cookie
 * is never read, the `web_beacon` limiter in memory.
 */
export function beaconRoutes(deps: Deps): Hono<RouterEnv> {
  const router = new Hono<RouterEnv>();
  router.post('/r/:nudgeId', limit(deps, 'web_beacon'), (c) => notFound(c));
  return router;
}
