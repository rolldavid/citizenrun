import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import {
  insertCandidacy,
  insertDeclaration,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertPost,
  insertRateCounter,
  insertUser,
  setUserDistricts,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import type { OfficeRow } from '@citizenrun/db';
import {
  ExploreItemPageSchema,
  IssuePageSchema,
  DOCUMENT_PAGE_CSS,
  LIST_HERO_CSS,
  listOwnerMark,
  OFFICE_HERO_CSS,
  PAGE_HERO_CSS,
  PROTECTED_CORE_FILES,
  PROTECTED_CORE_URL_BASE,
  PUBLIC_HERO_CSS,
  STATE_CODES,
  brandVariant,
  routeClassOf,
} from '@citizenrun/shared';
import { signToken } from '@citizenrun/shared/crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.ts';
import { sha256Source } from '../config/csp.ts';
import { defineRoute, registerRoute } from '../router.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { webAssetsFor } from './assets.ts';
import { escapeHtml } from './escape.ts';
import { GOOGLE_RETURN_JS } from './google-return.ts';
import { HERO_FIRST_JS } from './hero-first.ts';
import { pageContextOf } from './public-pages/context.ts';
import { listViewAt } from './public-pages/list-view.ts';
import type * as Summary from './public-pages/summary.ts';
import {
  BODY_MARKER,
  HEAD_MARKER,
  WebShellInvalidError,
  fillShell,
  parseShellTemplate,
} from './shell.ts';
import { UNSUBSCRIBE_PAGE_JS } from './unsubscribe.ts';

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__/dist');
const CHUNK = '/_expo/static/js/web/entry-0123456789abcdef.js';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const HOUR = 'public, max-age=3600';
const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(self), payment=(), usb=(), browsing-topics=()';
// The style sources of the enforced policy: inline styles allowed, no hash (D-232).
const STYLE_SOURCES = ["'self'", "'unsafe-inline'"];
// web_page allows 240 a minute and web_static 1,200, each held at half per replica (D-240).
const SHELL_PER_REPLICA = 120;
const STATIC_PER_REPLICA = 600;
// v1.unmatched allows 120 a minute, half per replica (D-854).
const UNMATCHED_V1_PER_REPLICA = 60;
// The session cookie's name on the test app's https PUBLIC_URL.
const COOKIE_NAME = '__Host-os_session';
const NOT_FOUND_TITLE = `Page not found | ${brandVariant('development').displayName}`;
const NOINDEX_META = '<meta name="robots" content="noindex">';
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// The app's route files, read from disk; nothing is imported from the app.
const MOBILE_APP_DIR = fileURLToPath(new URL('../../../mobile/app/', import.meta.url));

// The public pages' summary switch through its module seam: null reads it as committed.
const summary = vi.hoisted(() => ({ on: null as boolean | null }));

vi.mock('./public-pages/summary.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Summary>();
  return {
    get PUBLIC_HERO_SUMMARY_ON(): boolean {
      return summary.on ?? actual.PUBLIC_HERO_SUMMARY_ON;
    },
  };
});

let temporaryDirs: string[] = [];

afterEach(() => {
  summary.on = null;
  for (const dir of temporaryDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  temporaryDirs = [];
});

function temporaryDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'web-export-'));
  temporaryDirs.push(dir);
  return dir;
}

function fixtureText(path: string): string {
  return readFileSync(join(FIXTURE_DIR, path), 'utf8');
}

function fixtureBytes(path: string): Buffer {
  return readFileSync(join(FIXTURE_DIR, path));
}

function displayName(): string {
  return brandVariant('development').displayName;
}

// Every occurrence of `from` replaced by `to`, with no replacement patterns.
function swap(text: string, from: string, to: string): string {
  return text.split(from).join(to);
}

// The fixture's index.html as the shell must answer it: the template's own title and description
// removed, the head marker turned into the variant's title and the body marker into nothing.
function expectedShell(): string {
  let html = fixtureText('index.html');
  html = swap(html, '<title>Fixture shell</title>', '');
  html = swap(html, '<meta name="description" content="Fixture description" />', '');
  html = swap(html, HEAD_MARKER, `<title>${escapeHtml(displayName())}</title>`);
  return swap(html, BODY_MARKER, '');
}

// A request sent through the app as given, with any method and headers.
function send(
  testApp: TestApp,
  method: string,
  path: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  const url = new URL(path, testApp.deps.env.PUBLIC_URL).toString();
  return Promise.resolve(
    testApp.app.request(url, { method, headers: { 'x-real-ip': '203.0.113.10', ...headers } }),
  );
}

// A request whose path keeps its `..` segment: a URL parser would remove it, so the request's URL
// is replaced after it is built.
function sendRawPath(testApp: TestApp, rawPath: string): Promise<Response> {
  const origin = new URL(testApp.deps.env.PUBLIC_URL).origin;
  const request = new Request(`${origin}/`, { headers: { 'x-real-ip': '203.0.113.11' } });
  Object.defineProperty(request, 'url', { value: `${origin}${rawPath}` });
  return Promise.resolve(testApp.app.fetch(request));
}

function directives(policy: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const [name = '', ...sources] = part.trim().split(/\s+/);
    if (name !== '') {
      map.set(name, sources);
    }
  }
  return map;
}

function varyValues(response: Response): string[] {
  return (response.headers.get('vary') ?? '').split(',').map((value) => value.trim());
}

// The fixture's index.html as the not-found shell must answer it: the not-found title and noindex.
function expectedNotFoundShell(): string {
  let html = fixtureText('index.html');
  html = swap(html, '<title>Fixture shell</title>', '');
  html = swap(html, '<meta name="description" content="Fixture description" />', '');
  html = swap(html, HEAD_MARKER, `<title>${escapeHtml(NOT_FOUND_TITLE)}</title>${NOINDEX_META}`);
  return swap(html, BODY_MARKER, '');
}

async function expectNotFoundShell(response: Response): Promise<void> {
  expect(response.status).toBe(404);
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(response.headers.get('cache-control')).toBe('no-cache');
  expect(varyValues(response)).toContain('Cookie');
  expect(response.headers.get('x-robots-tag')).toBe('noindex');
  expect(response.headers.get('content-security-policy')).not.toBeNull();
  expect(response.headers.get('content-security-policy-report-only')).toBeNull();
  const body = await response.text();
  expect(body).toBe(expectedNotFoundShell());
  expect(body).toContain(`<title>${escapeHtml(NOT_FOUND_TITLE)}</title>`);
  expect(body).toContain(NOINDEX_META);
}

function expectRedirect(response: Response, location: string): void {
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe(location);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(varyValues(response)).toContain('Cookie');
  expect(response.headers.get('set-cookie')).toBeNull();
}

function cookieHeader(token: string): Record<string, string> {
  return { Cookie: `${COOKIE_NAME}=${token}` };
}

// Every route file under the app folder, as a URL path: groups, `index` and the extension dropped,
// each `[param]` segment read as `x`; layouts and `+` files are not routes.
function appRoutePaths(): string[] {
  const entries = readdirSync(MOBILE_APP_DIR, { recursive: true, withFileTypes: true });
  const paths: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('_layout') || entry.name.startsWith('+')) {
      continue;
    }
    const file = relative(MOBILE_APP_DIR, join(entry.parentPath, entry.name));
    const segments = file
      .replace(/\.[^./\\]+$/, '')
      .split(sep)
      .filter((segment) => !/^\(.+\)$/.test(segment) && segment !== 'index')
      .map((segment) => (/^\[.+\]$/.test(segment) ? 'x' : segment));
    paths.push(`/${segments.join('/')}`);
  }
  return paths.sort();
}

async function expectPlainNotFound(response: Response): Promise<void> {
  expect(response.status).toBe(404);
  expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  expect(await response.text()).toBe('Not found');
}

/** The plain shell; with `account` the one that says that a session came with the request. */
async function expectShell(response: Response, viewer: 'account' | null = null): Promise<void> {
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(response.headers.get('cache-control')).toBe('no-cache');
  expect(varyValues(response)).toContain('Cookie');
  expect(response.headers.get('content-encoding')).toBeNull();
  const body = await response.text();
  const plain = expectedShell();
  expect(body).toBe(
    viewer === null
      ? plain
      : plain.replace(
          '</head>',
          `<meta id="os-viewer" name="os-viewer" content="${viewer}"></head>`,
        ),
  );
  expect(body).toContain(`<title>${escapeHtml(displayName())}</title>`);
  expect(body).not.toContain(HEAD_MARKER);
  expect(body).not.toContain(BODY_MARKER);
  expect(body).not.toContain('Fixture shell');
  expect(body).not.toContain('Fixture description');
}

function errorCodes(testApp: TestApp): unknown[] {
  return testApp.logs
    .filter((line) => line.parsed['event'] === 'request.done')
    .map((line) => line.parsed['errorCode']);
}

describe('the web shell and static files', () => {
  it('serves the shell for an app route', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    await expectShell(await send(testApp, 'GET', '/profile', cookieHeader(auth.token)), 'account');
  });

  it('the shell policy is enforced with the template hashes', async () => {
    const testApp = await createTestApp();
    const response = await send(testApp, 'GET', '/welcome');
    expect(response.headers.get('content-security-policy-report-only')).toBeNull();
    const policy = response.headers.get('content-security-policy');
    expect(policy).not.toBeNull();
    const parsed = directives(policy ?? '');
    // Inline styles are allowed without hashes; scripts are allowed by their hashes.
    expect(parsed.get('style-src')).toEqual(STYLE_SOURCES);
    expect(parsed.get('script-src')).toContain(sha256Source('globalThis.fixtureShell = true;'));
    expect(parsed.get('script-src')).not.toContain(sha256Source('{}'));
    expect(parsed.get('script-src')).not.toContain("'unsafe-inline'");
    expect(parsed.get('frame-ancestors')).toEqual(["'none'"]);
    expect(parsed.get('base-uri')).toEqual(["'none'"]);
  });

  it('the shell carries the headers of the security header table', async () => {
    const testApp = await createTestApp();
    const response = await send(testApp, 'GET', '/welcome');
    expect(response.headers.get('permissions-policy')).toBe(PERMISSIONS_POLICY);
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(response.headers.get('referrer-policy')).not.toBe('no-referrer');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('/dev/gallery answers 404 unless ENABLE_DEV_ROUTES', async () => {
    const off = await createTestApp();
    await expectNotFoundShell(await send(off, 'GET', '/dev/gallery'));
    await expectNotFoundShell(await send(off, 'GET', '/dev'));
    expect(errorCodes(off)).toEqual(['not_found', 'not_found']);
    const on = await createTestApp({ env: { ENABLE_DEV_ROUTES: 'true' } });
    await expectShell(await send(on, 'GET', '/dev/gallery'));
    // Not a dev path: an unknown one.
    await expectNotFoundShell(await send(off, 'GET', '/developers'));
  });

  it('/v1 GET paths never get the shell', async () => {
    const testApp = await createTestApp();
    const response = await testApp.request.get('/v1/nope');
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await response.json()).toEqual({
      error: { code: 'not_found', message: 'Not found.', fields: {} },
    });
  });

  it('a hashed chunk is immutable and compressed', async () => {
    const testApp = await createTestApp();
    const file = fixtureBytes(CHUNK);

    const br = await send(testApp, 'GET', CHUNK, { 'Accept-Encoding': 'br, gzip' });
    expect(br.status).toBe(200);
    expect(br.headers.get('content-encoding')).toBe('br');
    expect(br.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(br.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(varyValues(br)).toContain('Accept-Encoding');
    const brBody = Buffer.from(await br.arrayBuffer());
    expect(brBody.length).toBeLessThan(file.length);
    expect(brotliDecompressSync(brBody).equals(file)).toBe(true);

    const gzip = await send(testApp, 'GET', CHUNK, { 'Accept-Encoding': 'gzip' });
    expect(gzip.headers.get('content-encoding')).toBe('gzip');
    expect(gzip.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(varyValues(gzip)).toContain('Accept-Encoding');
    expect(gunzipSync(Buffer.from(await gzip.arrayBuffer())).equals(file)).toBe(true);

    const refused = await send(testApp, 'GET', CHUNK, { 'Accept-Encoding': 'br;q=0, gzip;q=0' });
    expect(refused.headers.get('content-encoding')).toBeNull();

    const plain = await send(testApp, 'GET', CHUNK);
    expect(plain.status).toBe(200);
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(plain.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(Buffer.from(await plain.arrayBuffer()).equals(file)).toBe(true);
  });

  it('a hashed name outside the static folder is immutable', async () => {
    const testApp = await createTestApp();
    const response = await send(testApp, 'GET', '/vendor-0a1b2c3d.mjs');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(await response.text()).toBe(fixtureText('vendor-0a1b2c3d.mjs'));
  });

  it('fonts are immutable woff2', async () => {
    const testApp = await createTestApp();
    const response = await send(testApp, 'GET', '/fonts/1/SpecialGothic-Medium.woff2');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(response.headers.get('content-type')).toBe('font/woff2');
    expect(response.headers.get('content-security-policy')).toBeNull();
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.equals(fixtureBytes('fonts/1/SpecialGothic-Medium.woff2'))).toBe(true);
  });

  it('the files that encrypt private messages have a policy of their own, and no page has it', async () => {
    const dir = temporaryDir();
    cpSync(FIXTURE_DIR, dir, { recursive: true });
    const vendored = join(import.meta.dirname, '../../../../vendor/protected-core-web');
    cpSync(vendored, join(dir, PROTECTED_CORE_URL_BASE), { recursive: true });
    const testApp = await createTestApp({ env: { WEB_DIST_DIR: dir } });
    const policy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
    const types = ['text/javascript', 'text/javascript', 'application/wasm', 'text/javascript'];
    for (const [index, name] of PROTECTED_CORE_FILES.entries()) {
      for (const encoding of ['identity', 'br']) {
        const path = `${PROTECTED_CORE_URL_BASE}/${name}`;
        const response = await send(testApp, 'GET', path, { 'Accept-Encoding': encoding });
        expect(response.status, name).toBe(200);
        expect(response.headers.get('content-security-policy'), name).toBe(policy);
        expect(response.headers.get('cache-control'), name).toBe(IMMUTABLE);
        expect(response.headers.get('content-type'), name).toContain(types[index]);
        expect(response.headers.get('cross-origin-resource-policy'), name).toBe('same-origin');
      }
    }
    const module = await send(
      testApp,
      'GET',
      `${PROTECTED_CORE_URL_BASE}/protected_core_web_bg.wasm`,
      {
        'Accept-Encoding': 'br',
      },
    );
    expect((await module.arrayBuffer()).byteLength).toBeLessThan(800_000);
    // An old folder is gone, and nothing else gets that policy.
    const gone = await send(testApp, 'GET', '/protected-core/0000000000000000/worker.mjs');
    expect(gone.headers.get('content-security-policy')).not.toBe(policy);
    expect(gone.headers.get('content-type')).not.toContain('javascript');
    const page = await send(testApp, 'GET', '/explore');
    const scripts = /script-src[^;]*/.exec(page.headers.get('content-security-policy') ?? '')?.[0];
    expect(scripts).toContain("'self'");
    expect(scripts).not.toContain('unsafe-eval');
  });

  it('other public files are cached for an hour', async () => {
    const testApp = await createTestApp();
    for (const path of ['/favicon.ico', '/manifest.json', '/maplibre-gl-worker-6.18.0.mjs']) {
      const response = await send(testApp, 'GET', path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('cache-control'), path).toBe(HOUR);
      expect(response.headers.get('content-security-policy'), path).toBeNull();
      expect(response.headers.get('content-security-policy-report-only'), path).toBeNull();
    }
  });

  it('index.html redirects to the root', async () => {
    const testApp = await createTestApp();
    // Any case: on a case-insensitive disk another case would name the raw template.
    for (const path of ['/index.html', '/INDEX.HTML', '/Index.Html']) {
      const response = await send(testApp, 'GET', path);
      expect(response.status, path).toBe(301);
      expect(response.headers.get('location'), path).toBe('/');
    }
  });

  it('a missing chunk falls through to the shell', async () => {
    const testApp = await createTestApp();
    // An unknown path: the not-found shell (E-WEB-04).
    await expectNotFoundShell(await send(testApp, 'GET', '/_expo/static/js/web/missing.js'));
  });

  it('a parent segment is refused', async () => {
    const testApp = await createTestApp();
    await expectPlainNotFound(await sendRawPath(testApp, '/fonts/../index.html'));
    await expectPlainNotFound(await sendRawPath(testApp, '/fonts/1/..'));
    expect(errorCodes(testApp)).toEqual(['not_found', 'not_found']);
  });

  it('HEAD answers with headers and no body', async () => {
    const testApp = await createTestApp();
    for (const path of ['/explore', CHUNK]) {
      const get = await send(testApp, 'GET', path);
      const head = await send(testApp, 'HEAD', path);
      expect(head.status, path).toBe(get.status);
      for (const name of [
        'content-type',
        'content-length',
        'cache-control',
        'content-security-policy',
        'x-frame-options',
        'x-robots-tag',
      ]) {
        expect(head.headers.get(name), `${path} ${name}`).toBe(get.headers.get(name));
      }
      expect(head.headers.get('content-length'), path).not.toBeNull();
      expect(await head.text(), path).toBe('');
      expect((await get.text()).length, path).toBeGreaterThan(0);
    }
  });

  it('another method on an unclaimed path is a plain 404', async () => {
    const testApp = await createTestApp();
    await expectPlainNotFound(await send(testApp, 'POST', '/explore'));
    await expectPlainNotFound(await send(testApp, 'POST', CHUNK));
    expect(errorCodes(testApp)).toEqual(['not_found', 'not_found']);
  });

  it('the shell and static files are rate-limited', async () => {
    const testApp = await createTestApp();
    const shellIp = { 'x-real-ip': '203.0.113.120' };
    for (let n = 1; n <= SHELL_PER_REPLICA; n += 1) {
      const response = await send(testApp, 'GET', '/explore', shellIp);
      expect(response.status, `shell request ${String(n)}`).toBe(200);
    }
    const shellRefused = await send(testApp, 'GET', '/explore', shellIp);
    expect(shellRefused.status).toBe(429);
    expect(shellRefused.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(Number(shellRefused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(shellRefused.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    expect(await shellRefused.text()).toBe('Too many requests');

    // A file outside `/_expo/static/` counts against web_static (D-935).
    const staticIp = { 'x-real-ip': '203.0.113.121', 'Accept-Encoding': 'gzip' };
    for (let n = 1; n <= STATIC_PER_REPLICA; n += 1) {
      const response = await send(testApp, 'GET', '/manifest.json', staticIp);
      expect(response.status, `static request ${String(n)}`).toBe(200);
    }
    const staticRefused = await send(testApp, 'GET', '/manifest.json', staticIp);
    expect(staticRefused.status).toBe(429);
    expect(staticRefused.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(Number(staticRefused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await staticRefused.text()).toBe('Too many requests');
    expect(errorCodes(testApp).filter((code) => code === 'rate_limited')).toHaveLength(2);
  });

  it('thirty cold loads of one route from one address get no 429: hashed chunks are not counted', async () => {
    const testApp = await createTestApp();
    const ip = { 'x-real-ip': '203.0.113.124', 'Accept-Encoding': 'gzip' };
    // A cold load with granular chunking asks for the shell and 40 to 60 static files (D-935).
    const CHUNKS_PER_LOAD = 60;
    for (let load = 1; load <= 30; load += 1) {
      const shell = await send(testApp, 'GET', '/explore', ip);
      expect(shell.status, `shell of load ${String(load)}`).toBe(200);
      for (let n = 1; n <= CHUNKS_PER_LOAD; n += 1) {
        const chunk = await send(testApp, 'GET', CHUNK, ip);
        expect(chunk.status, `chunk ${String(n)} of load ${String(load)}`).toBe(200);
      }
      const manifest = await send(testApp, 'GET', '/manifest.json', ip);
      expect(manifest.status, `manifest of load ${String(load)}`).toBe(200);
    }
    expect(errorCodes(testApp).filter((code) => code === 'rate_limited')).toHaveLength(0);
  });

  it('an unclaimed /v1 GET never meets the shell limiter or compression', async () => {
    const testApp = await createTestApp();
    const ip = { 'x-real-ip': '203.0.113.122', 'Accept-Encoding': 'gzip' };
    // Past v1.unmatched the refusal is the /v1 envelope, never the shell's plain-text 429.
    for (let n = 1; n <= SHELL_PER_REPLICA + 1; n += 1) {
      const response = await send(testApp, 'GET', '/v1/nope', ip);
      const refused = n > UNMATCHED_V1_PER_REPLICA;
      expect(response.status, `unknown /v1 request ${String(n)}`).toBe(refused ? 429 : 404);
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(await response.json()).toEqual({
        error: refused
          ? { code: 'rate_limited', message: expect.any(String), fields: {} }
          : { code: 'not_found', message: 'Not found.', fields: {} },
      });
    }
    const routes = testApp.logs
      .filter((line) => line.parsed['event'] === 'request.done')
      .map((line) => line.parsed['route']);
    expect(new Set(routes)).toEqual(new Set(['/*']));
    // The same address still gets the shell: the /v1 requests took nothing from web_page.
    const page = await send(testApp, 'GET', '/welcome', { 'x-real-ip': '203.0.113.122' });
    expect([page.status, page.headers.get('content-type')]).toEqual([
      200,
      'text/html; charset=utf-8',
    ]);

    // A /v1 route mounted after the registry is not gzipped by the catch-all row. It declares a
    // policy above the shell's, so its 121 requests from one address all pass.
    const probeRoute = defineRoute({
      method: 'get',
      path: '/v1/__probe',
      hide: true,
      operationId: 'getProbe',
      responses: { 200: { description: 'Ok.' } },
      meta: { auth: 'none', rateLimit: 'web_static', clientHeader: 'exempt' },
      errors: [],
    });
    const app = createApp(testApp.deps, {
      extraRoutes: (probe) => {
        registerRoute(probe, probeRoute, (c) => c.text('x'.repeat(4_096)), {
          routeMiddleware: [],
          getOpenApiDocument: () => ({}),
        });
      },
    });
    const url = new URL('/v1/__probe', testApp.deps.env.PUBLIC_URL).toString();
    for (let n = 1; n <= SHELL_PER_REPLICA + 1; n += 1) {
      const response = await app.request(url, {
        headers: { 'x-real-ip': '203.0.113.123', 'Accept-Encoding': 'gzip' },
      });
      expect(response.status, `probe request ${String(n)}`).toBe(200);
      expect(response.headers.get('content-encoding')).toBeNull();
      expect(await response.text()).toBe('x'.repeat(4_096));
    }
  });

  it('the shell is gzip-compressed when accepted', async () => {
    const testApp = await createTestApp();
    const plain = await send(testApp, 'GET', '/explore');
    expect(plain.headers.get('content-encoding')).toBeNull();
    const plainBody = await plain.text();
    expect(Buffer.byteLength(plainBody)).toBeGreaterThan(1024);
    const gzipped = await send(testApp, 'GET', '/explore', { 'Accept-Encoding': 'gzip' });
    expect(gzipped.headers.get('content-encoding')).toBe('gzip');
    const body = gunzipSync(Buffer.from(await gzipped.arrayBuffer())).toString('utf8');
    expect(body).toBe(plainBody);
  });

  it('no export: the API still runs', async () => {
    const testApp = await createTestApp({ env: { WEB_DIST_DIR: temporaryDir() } });
    await expectPlainNotFound(await send(testApp, 'GET', '/'));
    await expectPlainNotFound(await send(testApp, 'GET', '/explore'));
    const health = await send(testApp, 'GET', '/healthz');
    expect(health.status).toBe(200);
    const missing = testApp.logs.filter((line) => line.parsed['event'] === 'web.export_missing');
    expect(missing).toHaveLength(1);
    expect(missing[0]?.parsed['level']).toBe('warn');
  });

  it('a template without a marker is refused', async () => {
    const dir = temporaryDir();
    writeFileSync(join(dir, 'index.html'), swap(fixtureText('index.html'), BODY_MARKER, ''));
    const testApp = await createTestApp({ env: { WEB_DIST_DIR: dir } });
    const error: unknown = await webAssetsFor(testApp.deps).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WebShellInvalidError);
    expect(error instanceof WebShellInvalidError ? error.marker : null).toBe(BODY_MARKER);
  });

  it('the export is read once per app', async () => {
    const testApp = await createTestApp();
    const first = await webAssetsFor(testApp.deps);
    await send(testApp, 'GET', '/explore');
    await send(testApp, 'GET', CHUNK, { 'Accept-Encoding': 'br' });
    expect(await webAssetsFor(testApp.deps)).toBe(first);
    // The start reads it, and the app has an object of its own with the same settings.
    expect(await webAssetsFor({ ...testApp.deps })).toBe(first);
    expect(first?.compressed.has(CHUNK)).toBe(true);
    expect(first?.compressed.has('/manifest.json')).toBe(true);
    expect(first?.compressed.has('/vendor-0a1b2c3d.mjs')).toBe(false);
    expect(first?.compressed.has('/index.html')).toBe(false);
  });
});

describe('logged-out redirects and route classes', () => {
  it('/explore answers every visitor the same, at one indexed address, and an account the same but for its list', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    const bodies: string[] = [];
    const requests: [string, Record<string, string>][] = [
      ['/explore', {}],
      ['/explore?view=map&office=fixture-office', {}],
      ['/explore/', {}],
      ['/explore', cookieHeader(auth.token)],
      ['/explore', cookieHeader('A'.repeat(43))],
      // An address from when the list still held posts.
      ['/explore?show=post', {}],
    ];
    for (const [path, headers] of requests) {
      const response = await send(testApp, 'GET', path, headers);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('cache-control'), path).toBe(
        headers['Cookie'] === cookieHeader(auth.token)['Cookie'] ? 'private, no-store' : 'no-cache',
      );
      expect(response.headers.get('vary'), path).toContain('Cookie');
      expect(await response.clone().text(), path).toContain(
        '<link rel="canonical" href="https://app.example.test/explore">',
      );
      bodies.push(await response.text());
    }
    // One word tells two answers apart: whether the request came with a session (`withViewer`).
    const said = bodies.map((body) => /<meta id="os-viewer"[^>]* content="(\w+)">/.exec(body)?.[1]);
    expect(said).toEqual(['visitor', 'visitor', 'visitor', 'account', 'visitor', 'visitor']);
    // An address that opens the map has no first view, so nothing is drawn that the app takes away.
    const [visitor, map, slash, account, unknown, old] = bodies;
    expect(slash).toBe(visitor);
    expect(unknown).toBe(visitor);
    expect(old).toBe(visitor);
    expect(map).not.toContain('id="os-hero"');
    expect(visitor).toContain('<meta name="robots" content="index">');
    // Two accounts with the same list get the same page: only the mark says whose it is.
    const second = await insertUser(testApp.deps.db);
    const other = await signIn(testApp.deps.db, second, 'cookie');
    const theirs = await (await send(testApp, 'GET', '/explore', cookieHeader(other.token))).text();
    const [mark, otherMark] = [listOwnerMark(user.id), listOwnerMark(second.id)];
    expect(account).toContain(`"owner":"${mark}"`);
    expect(theirs).toBe(account?.replace(`"owner":"${mark}"`, `"owner":"${otherMark}"`));
    await expectNotFoundShell(await send(testApp, 'GET', '/explore/offices'));
  });

  it('a shell says whether its request came with a session, and names nobody', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    const office = await closingOffice(testApp, 'TX', 40, {});
    const viewerIn = async (path: string, headers: Record<string, string>): Promise<string[]> => {
      const html = await (await send(testApp, 'GET', path, headers)).text();
      const head = html.slice(0, html.indexOf('</head>'));
      expect(html, path).not.toContain(user.id);
      expect(head.includes('os-viewer'), path).toBe(html.includes('os-viewer'));
      return [...head.matchAll(/<meta id="os-viewer" name="os-viewer" content="(\w+)">/g)].map(
        (match) => match[1] ?? '',
      );
    };
    for (const path of ['/create', `/office/${office.slug}`, '/explore']) {
      expect(await viewerIn(path, {}), path).toEqual(['visitor']);
      expect(await viewerIn(path, cookieHeader('A'.repeat(43))), path).toEqual(['visitor']);
      expect(await viewerIn(path, cookieHeader(auth.token)), path).toEqual(['account']);
    }
    expect(await viewerIn('/activity', cookieHeader(auth.token))).toEqual(['account']);
    // The shell of a page that is not there says nothing of who asked.
    expect(await viewerIn('/no-such-page', cookieHeader(auth.token))).toEqual([]);
  });

  it("/explore holds a visitor's first offices, and an account's own", async () => {
    const testApp = await createTestApp();
    const office = await closingOffice(testApp, 'TX', 40, {});
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    const read = async (headers: Record<string, string>): Promise<string> =>
      (await send(testApp, 'GET', '/explore', headers)).text();
    const dataOf = (html: string): unknown => {
      const block = /<script type="application\/json" id="os-page-data">(.*?)<\/script>/.exec(html);
      return block?.[1] === undefined ? null : JSON.parse(block[1]);
    };

    const visitor = await read({});
    expect(visitor).toContain(`href="/office/${office.slug}"`);
    // The app starts from the very list it would ask for.
    const asked = await testApp.request.get('/v1/explore', { auth: null });
    const { items } = ExploreItemPageSchema.parse(await asked.json());
    expect(items).toHaveLength(1);
    const topics = IssuePageSchema.parse(
      await (await testApp.request.get('/v1/issues', { auth: null })).json(),
    );
    expect(dataOf(visitor)).toMatchObject({
      v: 1,
      route: 'explore',
      data: { items },
      issues: topics.items,
    });
    const [first] = topics.items;
    expect(visitor).toContain(`data-os-control="explore.issue-chip-${first?.id ?? ''}"`);

    // A person's own first page is the answer they get to the app's first question.
    const account = await read(cookieHeader(auth.token));
    const own = await testApp.request.get('/v1/explore', { auth, query: { allIssues: 'true' } });
    const page = ExploreItemPageSchema.parse(await own.json());
    expect(page.items).toHaveLength(1);
    expect(dataOf(account)).toMatchObject({
      route: 'explore',
      data: { items: page.items, nextCursor: page.nextCursor },
      issues: topics.items,
      owner: listOwnerMark(user.id),
    });
    expect(account).toContain(`href="/office/${office.slug}"`);
    for (const personal of [user.id, user.email ?? '', user.handle, auth.token]) {
      expect(personal).not.toBe('');
      expect(account).not.toContain(personal);
    }
  });

  it("nothing keeps a person's own page, and each gets theirs", async () => {
    const testApp = await createTestApp();
    const db = testApp.deps.db;
    const office = await closingOffice(testApp, 'TX', 40, {});
    const other = await closingOffice(testApp, 'OH', 50, {});
    const people = [];
    for (const { districtId } of [office, other]) {
      const user = await insertUser(db);
      await setUserDistricts(db, user.id, [districtId]);
      people.push(await signIn(db, user, 'cookie'));
    }
    const read = (headers: Record<string, string>): Promise<Response> =>
      send(testApp, 'GET', '/explore', headers);
    const firstOf = async (response: Response): Promise<string | undefined> => {
      const html = await response.text();
      return /<ul class="os-explore__grid">[\s\S]*?href="\/office\/([^"]+)"/.exec(html)?.[1];
    };
    const [one, two] = people;
    for (const [person, slug] of [
      [one, office.slug],
      [two, other.slug],
      [one, office.slug],
    ] as const) {
      const response = await read(cookieHeader(person?.token ?? ''));
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(varyValues(response)).toContain('Cookie');
      expect(await firstOf(response)).toBe(slug);
    }
    // The page that opens the map holds no list, and is not kept either.
    const map = await send(testApp, 'GET', '/explore?view=map', cookieHeader(one?.token ?? ''));
    expect(map.headers.get('cache-control')).toBe('private, no-store');
    expect(await map.text()).not.toContain('os-page-data');
    // A visitor's page, before and after, holds nothing of theirs.
    const visitor = await read({});
    expect(visitor.headers.get('cache-control')).toBe('no-cache');
    expect(await visitor.text()).not.toContain('"owner"');
  });

  it('an account that Explore is not shown to gets the frame alone', async () => {
    const testApp = await createTestApp();
    const db = testApp.deps.db;
    const office = await closingOffice(testApp, 'TX', 40, {});
    for (const columns of [
      { status: 'suspended', suspendedAt: testApp.deps.clock.now() },
      { onboardingStep: 'location', onboardedAt: null },
    ] as const) {
      const auth = await signIn(db, await insertUser(db, columns), 'cookie');
      const response = await send(testApp, 'GET', '/explore', cookieHeader(auth.token));
      const html = await response.text();
      expect(html).toContain('id="os-hero"');
      expect(html).not.toContain(office.slug);
      expect(html).not.toContain('os-page-data');
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    }
  });

  it('a page past the limits of the list holds none', async () => {
    const testApp = await createTestApp();
    const db = testApp.deps.db;
    const office = await closingOffice(testApp, 'TX', 40, {});
    const user = await insertUser(db);
    const auth = await signIn(db, user, 'cookie');
    await insertRateCounter(db, {
      key: `u:${user.id}:explore:1m`,
      windowStart: new Date(Math.floor(testApp.deps.clock.now().getTime() / 60_000) * 60_000),
      count: 120,
    });
    const html = await (await send(testApp, 'GET', '/explore', cookieHeader(auth.token))).text();
    expect(html).toContain('id="os-hero"');
    expect(html).not.toContain(office.slug);
  });

  it("a person with a session never waits for the visitors' list on /explore", async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    await (await send(testApp, 'GET', '/explore', cookieHeader(auth.token))).text();
    // Had it read the list, the visitor would now get that one, which holds no office.
    const office = await closingOffice(testApp, 'TX', 40, {});
    const visitor = await (await send(testApp, 'GET', '/explore')).text();
    expect(visitor).toContain(`href="/office/${office.slug}"`);
  });

  it('/campaigns and /chats have the frame of their list, the same for everybody', async () => {
    const testApp = await createTestApp();
    const [first, second] = [await insertUser(testApp.deps.db), await insertUser(testApp.deps.db)];
    const [one, other] = [
      await signIn(testApp.deps.db, first, 'cookie'),
      await signIn(testApp.deps.db, second, 'cookie'),
    ];
    for (const path of ['/campaigns', '/chats']) {
      const response = await send(testApp, 'GET', path, cookieHeader(one.token));
      expect(response.status, path).toBe(200);
      expect(response.headers.get('cache-control'), path).toBe('no-cache');
      expect(varyValues(response), path).toContain('Cookie');
      const html = await response.text();
      expect(html, path).toContain(`<title>${escapeHtml(displayName())}</title>`);
      expect(html, path).toContain(`<style>${LIST_HERO_CSS}</style>`);
      // The announcement bar may stand over the view, inside its first tag.
      const view = listViewAt(path, pageContextOf(testApp.deps.env)) ?? '';
      expect(html, path).toContain(view.slice(view.indexOf('<div class="os-list__page">')));
      expect(html, path).toContain('<meta id="os-viewer" name="os-viewer" content="account">');
      expect(html, path).not.toContain('id="os-page-data"');
      expect(await (await send(testApp, 'GET', path, cookieHeader(other.token))).text()).toBe(html);
    }
    // What asks the app for something of its own, and every page under them, is the plain app.
    for (const path of ['/chats?share=1', '/chats/requests', '/chats/dm/m1']) {
      await expectShell(await send(testApp, 'GET', path, cookieHeader(one.token)), 'account');
    }
  });

  it("no page has its own code fetched beside the app's first file", async () => {
    const dir = temporaryDir();
    cpSync(FIXTURE_DIR, dir, { recursive: true });
    mkdirSync(join(dir, '_expo/static/js/first'));
    const scriptOf = (name: string): string =>
      `/_expo/static/js/first/${name}-${'0a'.repeat(16)}.js`;
    const pages = ['explore', 'campaigns', 'chats', 'activity', 'office'].map((name) => ({
      paths: [name === 'office' ? '/office/:slug' : `/${name}`],
      script: scriptOf(name),
    }));
    const map = { paths: ['/explore'], query: ['view'], script: scriptOf('explore-map') };
    writeFileSync(
      join(dir, '_expo/static/js/first/pages.json'),
      JSON.stringify({ version: 1, pages: [map, ...pages] }),
    );
    const testApp = await createTestApp({ env: { WEB_DIST_DIR: dir } });
    const office = await closingOffice(testApp, 'TX', 40, {});
    const auth = await signIn(testApp.deps.db, await insertUser(testApp.deps.db), 'cookie');
    const fetchedBy = async (
      path: string,
      headers = cookieHeader(auth.token),
    ): Promise<string[]> => {
      const html = await (await send(testApp, 'GET', path, headers)).text();
      return [...html.matchAll(/<link rel="preload" as="script" href="([^"]+)"/g)].map(
        (match) => match[1] ?? '',
      );
    };
    // On a slow line the two would come together, and the app's first file, which everything waits for, late.
    for (const path of [
      '/explore',
      '/campaigns',
      '/chats',
      '/activity',
      `/office/${office.slug}`,
    ]) {
      expect(await fetchedBy(path), path).toEqual([]);
    }
    expect(await fetchedBy('/explore', {})).toEqual([]);
  });

  it('/activity logged out redirects to /sign-in?next=%2Factivity with no-store', async () => {
    const testApp = await createTestApp();
    const response = await send(testApp, 'GET', '/activity');
    expectRedirect(response, '/sign-in?next=%2Factivity');
    expect(await response.text()).toBe('');
  });

  it('/settings/delete-account logged out redirects with the whole path in next', async () => {
    const testApp = await createTestApp();
    expectRedirect(
      await send(testApp, 'GET', '/settings/delete-account'),
      '/sign-in?next=%2Fsettings%2Fdelete-account',
    );
    expectRedirect(await send(testApp, 'GET', '/campaigns'), '/sign-in?next=%2Fcampaigns');
    expectRedirect(await send(testApp, 'GET', '/chats/dm/m1'), '/sign-in?next=%2Fchats%2Fdm%2Fm1');
    expectRedirect(
      await send(testApp, 'GET', '/office/x/run'),
      '/sign-in?next=%2Foffice%2Fx%2Frun',
    );
  });

  it('the query string never reaches next', async () => {
    const testApp = await createTestApp();
    expectRedirect(await send(testApp, 'GET', '/activity?tab=1'), '/sign-in?next=%2Factivity');
    expectRedirect(
      await send(testApp, 'HEAD', '/activity?next=//evil'),
      '/sign-in?next=%2Factivity',
    );
  });

  it('/activity with a valid session cookie answers the shell', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    for (const path of ['/activity', '/onboarding/handle']) {
      await expectShell(await send(testApp, 'GET', path, cookieHeader(auth.token)), 'account');
    }
  });

  it('/activity with an expired session cookie redirects', async () => {
    const testApp = await createTestApp();
    const now = testApp.deps.clock.now();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie', {
      authenticatedAt: new Date(now.getTime() - 100 * DAY_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    expectRedirect(
      await send(testApp, 'GET', '/activity', cookieHeader(auth.token)),
      '/sign-in?next=%2Factivity',
    );
  });

  it('a session cookie under the unprefixed name is no session on an https origin', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    expectRedirect(
      await send(testApp, 'GET', '/activity', { Cookie: `os_session=${auth.token}` }),
      '/sign-in?next=%2Factivity',
    );
  });

  it('/onboarding/handle logged out redirects to /welcome', async () => {
    const testApp = await createTestApp();
    expectRedirect(await send(testApp, 'GET', '/onboarding/handle'), '/welcome');
    expectRedirect(await send(testApp, 'GET', '/onboarding/photo?x=1'), '/welcome');
  });

  it('/sign-in/google takes the answer out of the address before anything else in the page', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    for (const headers of [{}, cookieHeader(auth.token)]) {
      const response = await send(testApp, 'GET', '/sign-in/google', headers);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
      expect(response.headers.get('content-security-policy')).toContain(
        sha256Source(GOOGLE_RETURN_JS),
      );
      const html = await response.text();
      expect(html).toMatch(/<head[^>]*><script>/);
      const first = /<script[^>]*>([^<]*)<\/script>/.exec(html);
      expect(first?.[1]).toBe(GOOGLE_RETURN_JS);
    }
  });

  it('/welcome and /sign-in have their ways in for a visitor, and the plain shell for an account', async () => {
    const testApp = await createTestApp();
    const page = async (path: string): Promise<string> => {
      const response = await send(testApp, 'GET', path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-cache');
      expect(varyValues(response)).toContain('Cookie');
      expect(response.headers.get('set-cookie')).toBeNull();
      const body = await response.text();
      expect(body).toContain(`<title>${escapeHtml(displayName())}</title>`);
      expect(body).toContain('content="visitor"');
      return body;
    };
    for (const path of ['/welcome', '/welcome?x=1', '/sign-in']) {
      const body = await page(path);
      expect(body).toContain('data-os-control="auth.passkey-button"');
      expect(body).toContain('data-os-control="auth.email-open"');
      expect(body).toContain('class="os-sign-in__back" hidden');
    }
    const sent = await page('/sign-in?next=%2Fchats%2Fdiscussion%2Fprivate-room');
    expect(sent).toContain('<h1>Sign in to chat</h1>');
    expect(sent).not.toContain('private-room');
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    await expectShell(await send(testApp, 'GET', '/sign-in', cookieHeader(auth.token)), 'account');
  });

  it('/ is the landing for a visitor, leads an account to /explore, and an old link to its page', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    const starts = [
      '/',
      '/?utm_source=mail',
      '/?next=%2Fwelcome',
      '/?next=%2F%2Fevil.example',
      '/?next=https%3A%2F%2Fevil.example',
      '/?next=%2F%3Fnext%3D%2F',
    ];
    const pages = new Set<string>();
    for (const start of starts) {
      expectRedirect(await send(testApp, 'GET', start, cookieHeader(auth.token)), '/explore');
      const page = await send(testApp, 'GET', start);
      expect(page.status, start).toBe(200);
      expect(page.headers.get('vary')).toContain('Cookie');
      pages.add(await page.text());
    }
    expect(pages.size).toBe(1);
    const [page = ''] = pages;
    expect(page).toContain('<link rel="canonical" href="https://app.example.test/">');
    expect(page).toContain('<h1>See who represents you.</h1>');
    expect(page).toContain('<meta id="os-viewer" name="os-viewer" content="visitor">');
    expect(page).not.toContain('evil.example');
    for (const headers of [{}, cookieHeader(auth.token)]) {
      expectRedirect(await send(testApp, 'GET', '/?next=%2Factivity', headers), '/activity');
      expectRedirect(
        await send(testApp, 'GET', '/?next=%2Fmessages%2Fm1', headers),
        '/chats/dm/m1',
      );
    }
    // A public path other than those is its page: no such office is the not-found shell.
    await expectNotFoundShell(await send(testApp, 'GET', '/office/fixture-office'));
  });

  it('the old addresses of the chats and of the followed list lead to the new ones', async () => {
    const testApp = await createTestApp();
    for (const [from, to] of [
      ['/messages', '/chats'],
      ['/messages/', '/chats'],
      ['/messages/requests', '/chats/requests'],
      ['/messages/m1', '/chats/dm/m1'],
      ['/messages/new?user=u1', '/chats/dm/new?user=u1'],
      ['/profile?list=following', '/campaigns'],
    ] as const) {
      expectRedirect(await send(testApp, 'GET', from), to);
      expectRedirect(await send(testApp, 'HEAD', from), to);
    }
    // Any other list is the profile's own, which asks for an account.
    expectRedirect(await send(testApp, 'GET', '/profile?list=saved'), '/sign-in?next=%2Fprofile');
  });

  it('/create is the plain app for everyone, never indexed', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    for (const headers of [{}, cookieHeader(auth.token)]) {
      const response = await send(testApp, 'GET', '/create', headers);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
      const body = await response.text();
      expect(body).toContain(NOINDEX_META);
      expect(body).not.toContain('id="os-page-data"');
    }
  });

  it('/nope answers 404 with noindex and the not-found title', async () => {
    const testApp = await createTestApp();
    await expectNotFoundShell(await send(testApp, 'GET', '/nope'));
    expect(errorCodes(testApp)).toEqual(['not_found']);
    const head = await send(testApp, 'HEAD', '/nope');
    expect(head.status).toBe(404);
    expect(await head.text()).toBe('');
  });

  it('/admin and the paths under it are unknown, logged out and signed in', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db, { role: 'admin', email: 'admin@example.test' });
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    for (const path of ['/admin', '/admin/queue']) {
      await expectNotFoundShell(await send(testApp, 'GET', path));
      await expectNotFoundShell(await send(testApp, 'GET', path, cookieHeader(auth.token)));
    }
  });

  it('a bearer header is ignored', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'bearer');
    expectRedirect(
      await send(testApp, 'GET', '/activity', { Authorization: `Bearer ${auth.token}` }),
      '/sign-in?next=%2Factivity',
    );
  });

  it('a malformed cookie is no session', async () => {
    const testApp = await createTestApp();
    for (const value of ['garbage', 'A'.repeat(42), `${'A'.repeat(43)}!`, 'A'.repeat(43)]) {
      expectRedirect(
        await send(testApp, 'GET', '/activity', cookieHeader(value)),
        '/sign-in?next=%2Factivity',
      );
    }
    const errors = testApp.logs.filter((line) => line.parsed['level'] === 'error');
    expect(errors).toEqual([]);
  });

  it('the shell sets no cookie', async () => {
    const testApp = await createTestApp();
    const user = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, user, 'cookie');
    const responses = [
      await send(testApp, 'GET', '/'),
      await send(testApp, 'GET', '/create'),
      await send(testApp, 'GET', '/explore'),
      await send(testApp, 'GET', '/explore', cookieHeader(auth.token)),
      await send(testApp, 'GET', '/explore', cookieHeader('A'.repeat(43))),
      await send(testApp, 'GET', '/nope'),
    ];
    for (const response of responses) {
      expect(response.headers.get('set-cookie')).toBeNull();
    }
  });

  it('every route file under apps/mobile/app has a class', () => {
    const paths = appRoutePaths();
    expect(paths).toContain('/');
    for (const path of paths) {
      expect(routeClassOf(path), path).not.toBe('unknown');
    }
  });
});

describe('the shell template', () => {
  it('a marker that occurs twice is refused', () => {
    const html = fixtureText('index.html');
    expect(() => parseShellTemplate(swap(html, HEAD_MARKER, HEAD_MARKER + HEAD_MARKER))).toThrow(
      WebShellInvalidError,
    );
    expect(() => parseShellTemplate(swap(html, HEAD_MARKER, ''))).toThrow(
      expect.objectContaining({
        marker: HEAD_MARKER,
        message: expect.not.stringContaining('<html'),
      }),
    );
  });

  it('the title is escaped and nothing else changes', () => {
    const template = parseShellTemplate(
      `<head><title>Old</title>${HEAD_MARKER}</head><body>${BODY_MARKER}<p>$& kept</p></body>`,
    );
    expect(fillShell(template, { title: `</title><script>"'&$&` })).toBe(
      '<head><title>&lt;/title&gt;&lt;script&gt;&quot;&#39;&amp;$&amp;</title></head><body><p>$& kept</p></body>',
    );
  });

  it('the noindex meta follows the title only when asked', () => {
    const template = parseShellTemplate(`<head>${HEAD_MARKER}</head><body>${BODY_MARKER}</body>`);
    expect(fillShell(template, { title: 'T' })).toBe('<head><title>T</title></head><body></body>');
    expect(fillShell(template, { title: '<T>', noindex: true })).toBe(
      `<head><title>&lt;T&gt;</title>${NOINDEX_META}</head><body></body>`,
    );
  });

  it('hashes inline styles and executable scripts only', () => {
    const template = parseShellTemplate(
      [
        `<head><style>a{}</style><script>one()</script><script type="module">two()</script>`,
        `<script type="text/javascript">three()</script><script src="/x.js"></script>`,
        `<script type="application/json">{"a":1}</script>${HEAD_MARKER}</head>`,
        `<body>${BODY_MARKER}</body>`,
      ].join(''),
    );
    expect(template.styleHashes).toEqual([sha256Source('a{}')]);
    expect(template.scriptHashes).toEqual([
      sha256Source('one()'),
      sha256Source('two()'),
      sha256Source('three()'),
    ]);
  });
});

// The head of the first page and the dispatch to the public pages.
const DATA_BLOCK = /<script type="application\/json" id="os-page-data">([\s\S]*?)<\/script>/;

/** A scored office of a fixture jurisdiction in the given state. */
async function scoredOffice(
  testApp: TestApp,
  state: string,
  rankBase: string | null,
  overrides: Parameters<typeof insertOffice>[1] = {},
): Promise<OfficeRow> {
  const jurisdiction = await insertJurisdiction(testApp.deps.db, {
    state,
    name: `Fixture County ${state}`,
  });
  return insertOffice(testApp.deps.db, {
    jurisdictionId: jurisdiction.id,
    state,
    rankBase,
    ...overrides,
  });
}

/** The kinds of office of `closingSoon`: seats a voter can hold with no licence. */
const ROW_TYPES = [
  'mayor',
  'school-board',
  'city-council',
  'county-commission',
  'township-board',
  'transit-board',
  'water-district-board',
] as const;

/** An office with its pay on record whose next election's filing closes `days` days from now. */
async function closingOffice(
  testApp: TestApp,
  state: string,
  days: number,
  overrides: Parameters<typeof insertOffice>[1] = {},
): Promise<OfficeRow> {
  const dayAfter = (count: number) =>
    new Date(testApp.deps.clock.now().getTime() + count * DAY_MS).toISOString().slice(0, 10);
  const deadline = dayAfter(days);
  const office = await scoredOffice(testApp, state, '10', {
    payAnnualCents: 5_290_000,
    payAmountCents: 5_290_000,
    payKind: 'salary',
    payPeriod: 'year',
    nextFilingDeadline: deadline,
    ...overrides,
  });
  await insertElection(
    testApp.deps.db,
    { officeId: office.id, filingDeadline: deadline, electionDate: dayAfter(days + 30) },
    { now: testApp.deps.clock.now() },
  );
  return office;
}

/** Seven kinds of office in seven states. The last closes first; only the fifth has its hours known. */
async function closingSoon(testApp: TestApp): Promise<OfficeRow[]> {
  const made: OfficeRow[] = [];
  for (const [index, officeTypeId] of ROW_TYPES.entries()) {
    const state = STATE_CODES[index];
    if (state === undefined) {
      throw new Error('there are more states than kinds');
    }
    made.push(
      await closingOffice(testApp, state, 60 - index, {
        officeTypeId,
        rankBase: String(100 - index),
        hoursPerWeek: index === 4 ? '12' : null,
      }),
    );
  }
  return made;
}

describe('the first page and the public pages', () => {
  it('the first page has the words of the site and names no account', async () => {
    const testApp = await createTestApp();
    const made = await closingSoon(testApp);
    const marker = await insertUser(testApp.deps.db, { handle: 'test_marker_handle' });
    await insertPost(testApp.deps.db, { authorId: marker.id });
    await insertDeclaration(testApp.deps.db, {
      userId: marker.id,
      officeId: made[0]?.id ?? '',
      public: true,
    });

    const response = await send(testApp, 'GET', '/explore');
    expect(response.status).toBe(200);
    const html = await response.text();
    const appName = displayName();
    expect(html).toContain(`<title>${escapeHtml(`${appName}: explore public offices`)}</title>`);
    expect(html).toContain('<link rel="canonical" href="https://app.example.test/explore">');
    expect(html).toContain('<meta name="robots" content="index">');
    expect(html).toMatch(
      /<meta property="og:image" content="https:\/\/app\.example\.test\/og\/default\/site\.png\?v=[0-9a-f]{16}">/,
    );
    expect(html).toContain('<meta property="og:image:alt" content="See who represents you.">');
    expect(html).not.toContain('test_marker_handle');
  });

  it('a failed first read opens the page with no office', async () => {
    const testApp = await createTestApp();
    await closingOffice(testApp, 'CA', 60, { officeTypeId: 'mayor' });
    const execute = vi
      .spyOn(testApp.deps.db, 'execute')
      .mockRejectedValue(new Error('canceling statement due to statement timeout'));
    const response = await send(testApp, 'GET', '/explore');
    execute.mockRestore();
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<link rel="canonical" href="https://app.example.test/explore">');
  });

  it('with no office that has its pay and a deadline ahead, the page opens with none', async () => {
    const testApp = await createTestApp();
    await scoredOffice(testApp, 'CA', '30');
    expect((await send(testApp, 'GET', '/explore')).status).toBe(200);
  });

  itWithFeedOpen('public paths reach their pages', async () => {
    const testApp = await createTestApp();
    const { db } = testApp.deps;
    const office = await scoredOffice(testApp, 'ZZ', '10');
    const election = await insertElection(db, { officeId: office.id });
    const person = await insertPerson(db);
    await insertCandidacy(db, { personId: person.id, electionId: election.id });
    const author = await insertUser(db);
    const post = await insertPost(db, { authorId: author.id });
    const paths = [
      `/office/${office.slug}`,
      `/c/${person.slug}`,
      `/u/${author.handle ?? ''}`,
      `/p/${post.id}`,
    ];
    // With the summary switched off, it is held back and the page data is still written.
    summary.on = false;
    for (const path of paths) {
      const response = await send(testApp, 'GET', path);
      expect(response.status, path).toBe(200);
      const html = await response.text();
      expect(html, path).not.toContain('id="os-hero"');
      expect(html, path).not.toContain(PUBLIC_HERO_CSS);
      expect(html, path).toContain('id="os-page-data"');
    }
    // As committed, the summary is written with the page data.
    summary.on = null;
    for (const path of paths) {
      const response = await send(testApp, 'GET', path);
      expect(response.status, path).toBe(200);
      const html = await response.text();
      expect(html, path).toContain('id="os-hero"');
      const css = path.startsWith('/c/')
        ? PAGE_HERO_CSS
        : path.startsWith('/office/')
          ? OFFICE_HERO_CSS
          : PUBLIC_HERO_CSS;
      expect(html, path).toContain(`<style>${css}</style>`);
      expect(html, path).toContain('id="os-page-data"');
    }
    expectRedirect(await send(testApp, 'GET', '/activity'), '/sign-in?next=%2Factivity');
  });

  it('the app starts after the image of a hero, and at once without one', async () => {
    const testApp = await createTestApp();
    const { db } = testApp.deps;
    const user = await insertUser(db, { avatarKey: 'avatars/fixture-avatar/320.jpg' });
    const path = `/u/${user.handle ?? ''}`;
    const office = await scoredOffice(testApp, 'ZZ', '10');
    const person = await insertPerson(db);
    const running = `<script src="${CHUNK}" defer></script>`;
    const held = `<link rel="preload" as="script" href="${CHUNK}" fetchpriority="low" data-os-app>`;

    const withImage = await send(testApp, 'GET', path);
    const image = await withImage.text();
    expect(image).toMatch(/<div id="os-hero"[\s\S]*<img /);
    expect(image).toContain(held);
    expect(image).toContain(`<script>${HERO_FIRST_JS}</script>`);
    expect(image).not.toContain(running);
    const policy = directives(withImage.headers.get('content-security-policy') ?? '');
    expect(policy.get('script-src')).toContain(sha256Source(HERO_FIRST_JS));

    // A person with no photo: the hero holds no image to wait for.
    const text = await (await send(testApp, 'GET', `/c/${person.slug}`)).text();
    expect(text).toContain('id="os-hero"');
    expect(text).not.toMatch(/<div id="os-hero"[\s\S]*<img /);
    // The first screen of an office's page stands before any image of its summary.
    const first = await (await send(testApp, 'GET', `/office/${office.slug}`)).text();
    for (const html of [text, first, await (await send(testApp, 'GET', '/explore')).text()]) {
      expect(html).toContain(running);
      expect(html).not.toContain('data-os-app');
    }

    // With the summary switched off no hero is written, so nothing is waited for.
    summary.on = false;
    const off = await (await send(testApp, 'GET', path)).text();
    summary.on = null;
    expect(off).toContain(running);
    expect(off).not.toContain('data-os-app');
  });

  it('the app starts after the image of a hero, and at once without one', async () => {
    const testApp = await createTestApp();
    const { db } = testApp.deps;
    const user = await insertUser(db, { avatarKey: 'avatars/fixture-avatar/320.jpg' });
    const path = `/u/${user.handle ?? ''}`;
    const office = await scoredOffice(testApp, 'ZZ', '10');
    const person = await insertPerson(db);
    const running = `<script src="${CHUNK}" defer></script>`;
    const held = `<link rel="preload" as="script" href="${CHUNK}" fetchpriority="low" data-os-app>`;

    const withImage = await send(testApp, 'GET', path);
    const image = await withImage.text();
    expect(image).toMatch(/<div id="os-hero"[\s\S]*<img /);
    expect(image).toContain(held);
    expect(image).toContain(`<script>${HERO_FIRST_JS}</script>`);
    expect(image).not.toContain(running);
    const policy = directives(withImage.headers.get('content-security-policy') ?? '');
    expect(policy.get('script-src')).toContain(sha256Source(HERO_FIRST_JS));

    // A person with no photo: the hero holds no image to wait for.
    const text = await (await send(testApp, 'GET', `/c/${person.slug}`)).text();
    expect(text).toContain('id="os-hero"');
    expect(text).not.toMatch(/<div id="os-hero"[\s\S]*<img /);
    // The first screen of an office's page stands before any image of its summary.
    const first = await (await send(testApp, 'GET', `/office/${office.slug}`)).text();
    for (const html of [text, first, await (await send(testApp, 'GET', '/explore')).text()]) {
      expect(html).toContain(running);
      expect(html).not.toContain('data-os-app');
    }

    // With the summary switched off no hero is written, so nothing is waited for.
    summary.on = false;
    const off = await (await send(testApp, 'GET', path)).text();
    summary.on = null;
    expect(off).toContain(running);
    expect(off).not.toContain('data-os-app');
  });

  it("the app starts after the photo of a person's page, and the first picture there is that photo", async () => {
    const testApp = await createTestApp();
    const person = await insertPerson(testApp.deps.db, {
      photoKey: 'people/fixture-photo.jpg',
      photoWidth: 320,
      photoHeight: 480,
      photoCredit: 'Fixture Office',
      photoLicense: 'CC-BY-4.0',
    });
    const html = await (await send(testApp, 'GET', `/c/${person.slug}`)).text();
    const photo = '/m/people/fixture-photo.jpg';
    expect(html).toContain(`<link rel="preload" as="image" href="${photo}" fetchpriority="high">`);
    // The start waits for the first picture of the hero: the one on the first screen.
    expect(/<img [^>]*src="([^"]+)"/.exec(html)?.[1]).toBe(photo);
    expect(html).toMatch(new RegExp(`class="os-page__plate"[^>]*><img src="${photo}"`));
    expect(html).toContain(
      `<link rel="preload" as="script" href="${CHUNK}" fetchpriority="low" data-os-app>`,
    );
    expect(html).toContain(`<script>${HERO_FIRST_JS}</script>`);
    expect(html).not.toContain(`<script src="${CHUNK}" defer></script>`);
  });

  it('the hero stylesheet is allowed by the policy', async () => {
    const testApp = await createTestApp();
    const response = await send(testApp, 'GET', '/welcome');
    const policy = directives(response.headers.get('content-security-policy') ?? '');
    expect(policy.get('style-src')).toEqual(STYLE_SOURCES);
    expect(policy.get('style-src')).not.toContain(sha256Source(PUBLIC_HERO_CSS));
    expect(response.headers.get('content-security-policy-report-only')).toBeNull();
  });
});

// The enforced policy on every kind of HTML page, and the inline blocks it must allow.
const YEAR_SECONDS = 31_536_000;
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const TYPE_ATTRIBUTE = /\btype\s*=\s*["']?([^"'\s>]*)/i;
const SRC_ATTRIBUTE = /\bsrc\s*=/i;
const EXECUTABLE_SCRIPT_TYPES: ReadonlySet<string> = new Set(['', 'text/javascript', 'module']);

/** The text of every inline `<style>` and every inline executable `<script>` of a page. */
function inlineBlocks(html: string): { styles: string[]; scripts: string[] } {
  const styles = [...html.matchAll(STYLE_BLOCK)].map((match) => match[1] ?? '');
  const scripts = [...html.matchAll(SCRIPT_BLOCK)]
    .filter((match) => {
      const attributes = match[1] ?? '';
      const type = (TYPE_ATTRIBUTE.exec(attributes)?.[1] ?? '').trim().toLowerCase();
      return !SRC_ATTRIBUTE.test(attributes) && EXECUTABLE_SCRIPT_TYPES.has(type);
    })
    .map((match) => match[2] ?? '');
  return { styles, scripts };
}

/** A public office page, a signed-in session and a valid unsubscribe link on one test app. */
async function enforcedPages(testApp: TestApp): Promise<{
  officePath: string;
  unsubscribePath: string;
  cookie: Record<string, string>;
}> {
  const office = await scoredOffice(testApp, 'ZZ', '10');
  const user = await insertUser(testApp.deps.db);
  const auth = await signIn(testApp.deps.db, user, 'cookie');
  const token = signToken(
    testApp.deps.keyRing,
    'unsubscribe',
    { u: user.id, t: 'deadline_reminder' },
    YEAR_SECONDS,
    testApp.deps.clock.now(),
  );
  return {
    officePath: `/office/${office.slug}`,
    unsubscribePath: `/unsubscribe?token=${encodeURIComponent(token)}`,
    cookie: cookieHeader(auth.token),
  };
}

describe('the enforced content security policy', () => {
  it('the shell is enforced', async () => {
    const testApp = await createTestApp();
    const pages = await enforcedPages(testApp);
    const requests: [string, Record<string, string>][] = [
      ['/explore', {}],
      ['/explore', pages.cookie],
      ['/create', {}],
      [pages.officePath, {}],
      ['/privacy', {}],
      ['/support', {}],
      [pages.unsubscribePath, {}],
      ['/no-such-page', {}],
    ];
    for (const [path, headers] of requests) {
      const response = await send(testApp, 'GET', path, headers);
      const name = path.startsWith('/unsubscribe') ? '/unsubscribe' : path;
      expect(response.headers.get('content-type'), name).toBe('text/html; charset=utf-8');
      expect(response.headers.get('content-security-policy-report-only'), name).toBeNull();
      const policy = response.headers.get('content-security-policy') ?? '';
      expect(policy, name).toContain("frame-ancestors 'none'");
      expect(policy, name).toContain("base-uri 'none'");
      expect(directives(policy).get('default-src'), name).toEqual(["'self'"]);
    }
  });

  it('the hashes cover the inline blocks', async () => {
    const testApp = await createTestApp();
    const pages = await enforcedPages(testApp);
    const cases: { name: string; path: string; headers: Record<string, string>; holds: string }[] =
      [
        { name: 'shell', path: '/explore', headers: pages.cookie, holds: 'body{margin:0}' },
        { name: 'public page', path: pages.officePath, headers: {}, holds: OFFICE_HERO_CSS },
        { name: 'document page', path: '/privacy', headers: {}, holds: DOCUMENT_PAGE_CSS },
        {
          name: 'unsubscribe page',
          path: pages.unsubscribePath,
          headers: {},
          holds: UNSUBSCRIBE_PAGE_JS,
        },
      ];
    for (const { name, path, headers, holds } of cases) {
      const response = await send(testApp, 'GET', path, headers);
      expect(response.status, name).toBe(200);
      const policy = directives(response.headers.get('content-security-policy') ?? '');
      const { styles, scripts } = inlineBlocks(await response.text());
      // Each page holds the block it is known by, so an empty match cannot pass.
      expect([...styles, ...scripts], name).toContain(holds);
      // Inline styles are allowed by 'unsafe-inline', which a hash beside it would switch off.
      expect(policy.get('style-src'), `${name} style`).toEqual(STYLE_SOURCES);
      for (const style of styles) {
        expect(policy.get('style-src'), `${name} style`).not.toContain(sha256Source(style));
      }
      for (const script of scripts) {
        expect(policy.get('script-src'), `${name} script`).toContain(sha256Source(script));
      }
      expect(policy.get('script-src'), name).not.toContain("'unsafe-inline'");
    }
  });

  it('the data block needs no hash', async () => {
    const testApp = await createTestApp();
    const pages = await enforcedPages(testApp);
    const response = await send(testApp, 'GET', pages.officePath);
    expect(response.status).toBe(200);
    const block = DATA_BLOCK.exec(await response.text())?.[1];
    expect(block).toBeDefined();
    const policy = directives(response.headers.get('content-security-policy') ?? '');
    expect(policy.get('script-src')).not.toContain(sha256Source(block ?? ''));
    expect(policy.get('style-src')).not.toContain(sha256Source(block ?? ''));
  });
});
