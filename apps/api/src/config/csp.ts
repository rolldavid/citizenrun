import { createHash } from 'node:crypto';
import {
  DOCUMENT_PAGE_CSS,
  EXPLORE_HERO_CSS,
  LANDING_HERO_CSS,
  LIST_HERO_CSS,
  OFFICE_HERO_CSS,
  PAGE_HERO_CSS,
  PUBLIC_HERO_CSS,
  SIGN_IN_HERO_CSS,
} from '@citizenrun/shared';
import type { ApiEnv } from '../env.ts';
import { APP_BAR_JS } from '../web/app-bar.ts';
import { EARLY_PRESS_JS } from '../web/early-press.ts';
import { KEPT_PRESS_JS } from '../web/kept-press.ts';
import { HERO_FIRST_JS } from '../web/hero-first.ts';
import { SIGNED_OUT_JS } from '../web/signed-out.ts';
import { UNSUBSCRIBE_PAGE_JS } from '../web/unsubscribe.ts';

/** Whether the shell's policy is enforced (D-232). */
export const CSP_ENFORCED: boolean = true; // D-232

/** The policy of every `/v1` response (L-security-headers, D-446). */
export const V1_CSP = "default-src 'none'; frame-ancestors 'none'"; // L-security-headers, D-446

/**
 * The policy of the files that encrypt private messages, which run in a worker of their own: they may
 * compile their module and ask this address alone. No page may do the former.
 */
export const PROTECTED_CORE_CSP =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";

/** A CSP hash source: `'sha256-` + base64 of the SHA-256 of the UTF-8 text + `'`. */
export function sha256Source(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

/**
 * Hashes of the server's own page stylesheets and scripts, computed once at start (L-csp): the
 * public pages', Explore's, the landing's and sign-in's hero stylesheets, the document stylesheet, the
 * unsubscribe page's script, the script that starts the app after a hero's image, the one that notes
 * what is pressed before the app is there, the one that holds sign-in's room for a kept press, the
 * one that takes a closed announcement bar away and the one that hides a list of somebody who logged out.
 */
export const pageHashes: {
  readonly styles: readonly string[];
  readonly scripts: readonly string[];
} = Object.freeze({
  styles: Object.freeze([
    sha256Source(PUBLIC_HERO_CSS),
    sha256Source(EXPLORE_HERO_CSS),
    sha256Source(LANDING_HERO_CSS),
    sha256Source(LIST_HERO_CSS),
    sha256Source(OFFICE_HERO_CSS),
    sha256Source(PAGE_HERO_CSS),
    sha256Source(SIGN_IN_HERO_CSS),
    sha256Source(DOCUMENT_PAGE_CSS),
  ]),
  scripts: Object.freeze([
    sha256Source(UNSUBSCRIBE_PAGE_JS),
    sha256Source(HERO_FIRST_JS),
    sha256Source(EARLY_PRESS_JS),
    sha256Source(KEPT_PRESS_JS),
    sha256Source(APP_BAR_JS),
    sha256Source(SIGNED_OUT_JS),
  ]),
});

/** What the shell's policy is built from, computed once at start (L-csp). */
export type CspInputs = {
  mediaOrigin: string;
  wsOrigin: string;
  tilesOrigin: string | null;
  glyphsOrigin: string | null;
  scriptHashes: readonly string[];
  styleHashes: readonly string[];
  upgradeInsecureRequests: boolean;
};

const GOOGLE_GSI = 'https://accounts.google.com/gsi/';
const GOOGLE_GSI_CLIENT = 'https://accounts.google.com/gsi/client';
const GOOGLE_GSI_STYLE = 'https://accounts.google.com/gsi/style';
const APPLE_JS = 'https://appleid.cdn-apple.com';

/**
 * The style sources. React Native Web adds a style element at run time and fills it through the
 * object model, which no hash can name, so style-src allows inline styles and lists no hash: a
 * browser ignores 'unsafe-inline' beside a hash. script-src keeps every hash (D-232).
 */
const STYLE_SOURCES: readonly string[] = ["'self'", "'unsafe-inline'", GOOGLE_GSI_STYLE]; // D-232

/** The media bucket's origin: virtual-hosted unless path style is forced (D-248). */
export function mediaOrigin(env: ApiEnv): string {
  const endpoint = new URL(env.MEDIA_ENDPOINT);
  return env.S3_FORCE_PATH_STYLE ? endpoint.origin : `https://${env.MEDIA_BUCKET}.${endpoint.host}`;
}

/** `PUBLIC_URL` with its scheme swapped for the socket's. */
export function wsOrigin(publicUrl: string): string {
  if (publicUrl.startsWith('https:')) {
    return `wss:${publicUrl.slice('https:'.length)}`;
  }
  if (publicUrl.startsWith('http:')) {
    return `ws:${publicUrl.slice('http:'.length)}`;
  }
  return publicUrl;
}

/** The origin of the base map's TileJSON URL (L-csp). */
export function tilesOrigin(env: Pick<ApiEnv, 'MAP_TILES_URL'>): string {
  return new URL(env.MAP_TILES_URL).origin;
}

/** The origin of the base map's glyph template, read with its two fields filled (L-csp). */
export function glyphsOrigin(env: Pick<ApiEnv, 'MAP_GLYPHS_URL'>): string {
  return new URL(env.MAP_GLYPHS_URL.replace('{fontstack}', 'x').replace('{range}', '0-255')).origin;
}

/** The inputs of the shell's policy, from the environment and the shell's inline hashes. */
export function cspInputs(
  env: ApiEnv,
  shell: { scriptHashes: readonly string[]; styleHashes: readonly string[] },
): CspInputs {
  return {
    mediaOrigin: mediaOrigin(env),
    wsOrigin: wsOrigin(env.PUBLIC_URL),
    tilesOrigin: tilesOrigin(env),
    glyphsOrigin: glyphsOrigin(env),
    scriptHashes: [...shell.scriptHashes],
    styleHashes: [...shell.styleHashes],
    upgradeInsecureRequests: new URL(env.PUBLIC_URL).protocol === 'https:',
  };
}

/** The shell's policy, its directives in the table's order (L-csp). */
export function buildShellCsp(inputs: CspInputs): string {
  // blob: is the prepared photo, which the uploader reads back with fetch (D-1076).
  const connect = ["'self'", 'blob:', inputs.wsOrigin, inputs.mediaOrigin];
  if (inputs.tilesOrigin !== null) {
    connect.push(inputs.tilesOrigin);
  }
  // One entry when the two hosts share an origin, as OpenFreeMap's do.
  if (inputs.glyphsOrigin !== null && inputs.glyphsOrigin !== inputs.tilesOrigin) {
    connect.push(inputs.glyphsOrigin);
  }
  connect.push(GOOGLE_GSI);
  const directives: (readonly string[])[] = [
    ['default-src', "'self'"],
    [
      'script-src',
      "'self'",
      APPLE_JS,
      GOOGLE_GSI_CLIENT,
      ...inputs.scriptHashes,
      ...pageHashes.scripts,
    ],
    ['style-src', ...STYLE_SOURCES],
    ['img-src', "'self'", 'data:', 'blob:', inputs.mediaOrigin],
    ['media-src', "'self'", 'blob:', inputs.mediaOrigin],
    ['font-src', "'self'", 'data:'],
    ['connect-src', ...connect],
    ['frame-src', GOOGLE_GSI],
    ['worker-src', "'self'", 'blob:'],
    ['child-src', "'self'", 'blob:'],
    ['manifest-src', "'self'"],
    ['object-src', "'none'"],
    ['base-uri', "'none'"],
    ['form-action', "'self'"],
    ['frame-ancestors', "'none'"],
  ];
  if (inputs.upgradeInsecureRequests) {
    directives.push(['upgrade-insecure-requests']);
  }
  return directives.map((parts) => parts.join(' ')).join('; ');
}

/** The header the shell's policy is sent in: enforced, or report-only while it is not. */
export function shellCspHeaderName():
  'Content-Security-Policy' | 'Content-Security-Policy-Report-Only' {
  return CSP_ENFORCED ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
}
