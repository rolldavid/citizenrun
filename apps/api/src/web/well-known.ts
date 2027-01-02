// E-WEB-20 and E-WEB-21: the app-link association files, built from configuration (D-166).
import { APPLE_APP_LINK_COMPONENTS, brandVariant, variantForAppEnv } from '@citizenrun/shared';
import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { compress } from 'hono/compress';
import type { Deps } from '../deps.ts';
import type { ApiEnv } from '../env.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';

const PLAIN_TEXT = 'text/plain; charset=utf-8';
const JSON_TYPE = 'application/json';
const FILE_CACHE_CONTROL = 'public, max-age=3600';

/** The served association files as JSON text; null while an owner input they need is unset. */
export type WellKnownFiles = {
  apple: string | null;
  assetLinks: string | null;
  goApple: string | null;
};

/** The one `appIDs` entry, or null while the team id or the bundle id is unset (9.8). */
function appleAppId(env: ApiEnv): string | null {
  if (env.APPLE_TEAM_ID === null || env.APPLE_BUNDLE_ID === null) {
    return null;
  }
  return `${env.APPLE_TEAM_ID}.${env.APPLE_BUNDLE_ID}`;
}

/** An Apple association file with one detail; the key order is the contract's. */
function appleFile(appId: string, components: readonly unknown[], others: object = {}): string {
  return JSON.stringify({ applinks: { details: [{ appIDs: [appId], components }] }, ...others });
}

/** The association files of an environment; null for each file whose inputs are unset. */
export const buildWellKnownFiles: (env: ApiEnv) => WellKnownFiles = (env) => {
  const appId = appleAppId(env);
  const fingerprints = env.ANDROID_CERT_FINGERPRINTS;
  return {
    // Copied in order: excludes come first, because the first matching component wins.
    // `webcredentials` lets the app use the passkeys of this address.
    apple:
      appId === null
        ? null
        : appleFile(appId, APPLE_APP_LINK_COMPONENTS, { webcredentials: { apps: [appId] } }),
    assetLinks:
      fingerprints === null || fingerprints.length === 0
        ? null
        : JSON.stringify([
            {
              relation: [
                'delegate_permission/common.handle_all_urls',
                // The app uses the passkeys of this address.
                'delegate_permission/common.get_login_creds',
              ],
              target: {
                namespace: 'android_app',
                package_name: brandVariant(variantForAppEnv(env.APP_ENV)).androidPackage,
                sha256_cert_fingerprints: [...fingerprints],
              },
            },
          ]),
    goApple: appId === null ? null : appleFile(appId, [{ '/': '/*' }]),
  };
};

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

/** The plain-text 404 of a link file whose input is unset, and of any other well-known path. */
export function wellKnownNotFound(c: Context<RouterEnv>): Response {
  c.set('errorCode', 'not_found');
  return c.text('Not found', 404, { 'Content-Type': PLAIN_TEXT, 'Cache-Control': 'no-store' });
}

/** A stored association file: 200 `application/json`, cached an hour, never a redirect; 404 while null. */
export function associationFileResponse(c: Context<RouterEnv>, file: string | null): Response {
  if (file === null) {
    return wellKnownNotFound(c);
  }
  return c.body(file, 200, { 'Content-Type': JSON_TYPE, 'Cache-Control': FILE_CACHE_CONTROL });
}

/** The gzip step the association files go through when the client accepts it (9.1). */
export function associationFileCompress(): MiddlewareHandler<RouterEnv> {
  return compress({ encoding: 'gzip' });
}

/**
 * The `/.well-known/*` routes, mounted at the root in the route registry: level `none`, no session
 * read, the `web_wellknown` limiter in memory. Each `GET` route also answers `HEAD`.
 */
export function wellKnownRoutes(deps: Deps): Hono<RouterEnv> {
  const router = new Hono<RouterEnv>();
  const limiter = limit(deps, 'web_wellknown');
  router.get('/.well-known/apple-app-site-association', limiter, associationFileCompress(), (c) =>
    associationFileResponse(c, wellKnownFilesFor(deps).apple),
  );
  router.get('/.well-known/assetlinks.json', limiter, associationFileCompress(), (c) =>
    associationFileResponse(c, wellKnownFilesFor(deps).assetLinks),
  );
  router.get('/.well-known/*', limiter, (c) => wellKnownNotFound(c));
  return router;
}
