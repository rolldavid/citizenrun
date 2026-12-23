import { brandVariant } from '@citizenrun/shared';
import type { Handler } from 'hono';
import type { Deps } from '../deps.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';

/** The path the shell's `<link rel="manifest">` names. */
export const MANIFEST_PATH = '/manifest.webmanifest';

const CONTENT_TYPE = 'application/manifest+json; charset=utf-8';
const CACHE_CONTROL = 'public, max-age=3600'; // as every unhashed file of the export (E-WEB-04)

/**
 * The web manifest: the name and the icons a phone shows for a page saved to its home screen. The
 * page still opens in the browser: `display` asks for no window of its own. The icons are files of
 * the web export; the maskable one is a full field that any launcher's mask may cut.
 */
export function webManifest(appName: string): string {
  return JSON.stringify({
    name: appName,
    short_name: appName,
    start_url: '/',
    display: 'browser',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
}

/** `GET /manifest.webmanifest`: written here, because one web export serves every environment. */
export function manifestHandler(deps: Deps): Handler<RouterEnv> {
  return (c) =>
    c.body(webManifest(brandVariant(deps.env.variant).displayName), 200, {
      'Content-Type': CONTENT_TYPE,
      'Cache-Control': CACHE_CONTROL,
    });
}
