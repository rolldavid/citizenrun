// E-WEB-24 and E-WEB-25: the sitemap index and its parts.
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
 * `GET /sitemap.xml` and `GET /sitemaps/:file`, mounted at the root in the route registry: level
 * `none`, no session read, the `web_seo` limiter in memory.
 */
export function sitemapRoutes(deps: Deps): Hono<RouterEnv> {
  const router = new Hono<RouterEnv>();
  router.get('/sitemap.xml', limit(deps, 'web_seo'), (c) => notFound(c));
  router.get('/sitemaps/:file', limit(deps, 'web_seo'), (c) => notFound(c));
  return router;
}
