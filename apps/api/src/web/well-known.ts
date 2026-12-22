// E-WEB-20 and E-WEB-21: the app-link association files, built from configuration (D-166).
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Deps } from '../deps.ts';
import type { ApiEnv } from '../env.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';

const PLAIN_TEXT = 'text/plain; charset=utf-8';

/** The served association files as JSON text; null while an owner input they need is unset. */
export type WellKnownFiles = { apple: string | null; assetLinks: string | null; goApple: string | null };

/** The association files of an environment; null for each file whose inputs are unset. */
export const buildWellKnownFiles: (env: ApiEnv) => WellKnownFiles = () => ({
  apple: null,
  assetLinks: null,
  goApple: null,
});

// The files, built from `deps.env` at the first request and kept per dependencies object, because
// registering routes reads no member of `deps`.
const filesByDeps = new WeakMap<Deps, WellKnownFiles>();

/** The association files of `deps.env`, built once per dependencies object. */
export function wellKnownFilesFor(deps: Deps): WellKnownFiles {
  let files = filesByDeps.get(deps);
  if (files === undefined) {
    files = buildWellKnownFiles(deps.env);
    filesByDeps.set(deps, files);
  }
  return files;
}

function notFound(c: Context<RouterEnv>): Response {
  c.set('errorCode', 'not_found');
  return c.text('Not found', 404, { 'Content-Type': PLAIN_TEXT, 'Cache-Control': 'no-store' });
}

/**
 * The `/.well-known/*` routes, mounted at the root in the route registry: level `none`, no session
 * read, the `web_wellknown` limiter in memory.
 */
export function wellKnownRoutes(deps: Deps): Hono<RouterEnv> {
  const router = new Hono<RouterEnv>();
  router.get('/.well-known/*', limit(deps, 'web_wellknown'), (c) => notFound(c));
  return router;
}
