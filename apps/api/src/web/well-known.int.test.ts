import { gunzipSync } from 'node:zlib';
import { appEvents } from '@citizenrun/db';
import { brandVariant } from '@citizenrun/shared';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { ApiEnv as RouterEnv } from '../router.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { testApiEnv } from '../testing/env.ts';
import { goHostDispatch } from './go-host.ts';
import { buildWellKnownFiles, wellKnownFilesFor } from './well-known.ts';

// E-WEB-20 to E-WEB-23 (TEST-link-files): the association files and the go host, with visibly fake
// values and with each value unset.

const TEAM_ID = 'FIXTURE123';
const BUNDLE_ID = 'fixture.bundle.id';
const FINGERPRINT_A = `${'AB:'.repeat(31)}AB`;
const FINGERPRINT_B = `${'CD:'.repeat(31)}CD`;
const CONFIGURED = {
  APPLE_TEAM_ID: TEAM_ID,
  APPLE_BUNDLE_ID: BUNDLE_ID,
  ANDROID_CERT_FINGERPRINTS: `${FINGERPRINT_A},${FINGERPRINT_B}`,
};
const APP_STORE_URL = 'https://apps.apple.example.test/app/id1234567890';
const PLAY_STORE_URL = 'https://play.example.test/store/apps/details?id=fixture.package';
const GO_HOST = 'go.app.example.test';
// Fixture values a deployed environment requires; never a real key.
const DEPLOYED_FIXTURE = {
  RESEND_API_KEY: 're_fixture_0000000000',
  EMAIL_FROM: 'Fixture <alerts@mail.example.test>',
};
const MINUTE_MS = 60_000;

const APPLE_PATH = '/.well-known/apple-app-site-association';
const ASSET_LINKS_PATH = '/.well-known/assetlinks.json';

// The contract's file with the test values, the record and measure paths after `/activity`.
const EXPECTED_APPLE = JSON.stringify({
  applinks: {
    details: [
      {
        appIDs: [`${TEAM_ID}.${BUNDLE_ID}`],
        components: [
          { '/': '/v1/*', exclude: true },
          { '/': '/og/*', exclude: true },
          { '/': '/m/*', exclude: true },
          { '/': '/admin', exclude: true },
          { '/': '/admin/*', exclude: true },
          { '/': '/tiles/*', exclude: true },
          { '/': '/map/*', exclude: true },
          { '/': '/sitemap*', exclude: true },
          { '/': '/sitemaps/*', exclude: true },
          { '/': '/robots.txt', exclude: true },
          { '/': '/privacy', exclude: true },
          { '/': '/terms', exclude: true },
          { '/': '/content-policy', exclude: true },
          { '/': '/child-safety', exclude: true },
          { '/': '/delete-account', exclude: true },
          { '/': '/dmca', exclude: true },
          { '/': '/report-intimate-image', exclude: true },
          { '/': '/support', exclude: true },
          { '/': '/credits', exclude: true },
          { '/': '/unsubscribe', exclude: true },
          { '/': '/not-me', exclude: true },
          { '/': '/r/*', exclude: true },
          { '/': '/' },
          { '/': '/explore' },
          { '/': '/office/*' },
          { '/': '/c/*' },
          { '/': '/u/*' },
          { '/': '/p/*' },
          { '/': '/campaigns' },
          { '/': '/chats' },
          { '/': '/chats/*' },
          { '/': '/messages' },
          { '/': '/messages/*' },
          { '/': '/settings' },
          { '/': '/settings/*' },
          { '/': '/activity' },
          { '/': '/committees/*' },
          { '/': '/measures/*' },
          { '/': '/how-we-count' },
          { '/': '/corrections' },
        ],
      },
    ],
  },
  webcredentials: { apps: [`${TEAM_ID}.${BUNDLE_ID}`] },
});

const EXPECTED_GO_APPLE = JSON.stringify({
  applinks: { details: [{ appIDs: [`${TEAM_ID}.${BUNDLE_ID}`], components: [{ '/': '/*' }] }] },
});

function expectedAssetLinks(packageName: string): string {
  return JSON.stringify([
    {
      relation: [
        'delegate_permission/common.handle_all_urls',
        'delegate_permission/common.get_login_creds',
      ],
      target: {
        namespace: 'android_app',
        package_name: packageName,
        sha256_cert_fingerprints: [FINGERPRINT_A, FINGERPRINT_B],
      },
    },
  ]);
}

// Real-format user agents; none names a real person or device owner.
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPAD =
  'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPOD =
  'Mozilla/5.0 (iPod touch; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
// Also what an iPad in desktop mode sends.
const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

async function app(env: Record<string, string | undefined> = {}): Promise<TestApp> {
  const testApp = await createTestApp({ env });
  // Early in a minute, so a run of requests shares one rate-limit window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.ceil(now.getTime() / MINUTE_MS) * MINUTE_MS + 5_000));
  return testApp;
}

function get(
  testApp: TestApp,
  path: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  const url = new URL(path, testApp.deps.env.PUBLIC_URL).toString();
  return Promise.resolve(
    testApp.app.request(url, { headers: { 'x-real-ip': '198.51.100.7', ...headers } }),
  );
}

async function expectPlainNotFound(response: Response): Promise<void> {
  expect(response.status).toBe(404);
  expect(response.headers.get('content-type') ?? '').toMatch(/^text\/plain/);
  expect(await response.text()).toBe('Not found');
}

/** The test app behind the go host's dispatcher, as row 0 of the route registry mounts it. */
function withGoHost(testApp: TestApp): Hono<RouterEnv> {
  const { deps } = testApp;
  const wrapped = new Hono<RouterEnv>();
  wrapped.use('*', goHostDispatch(GO_HOST, wellKnownFilesFor(deps), deps, deps.env));
  wrapped.route('/', testApp.app);
  return wrapped;
}

function onGoHost(
  wrapped: Hono<RouterEnv>,
  path: string,
  userAgent: string,
  method: 'GET' | 'HEAD' | 'POST' = 'GET',
): Promise<Response> {
  return Promise.resolve(
    wrapped.request(`https://${GO_HOST}${path}`, { method, headers: { 'User-Agent': userAgent } }),
  );
}

describe('the Apple association file', () => {
  it('the association file matches byte for byte', async () => {
    const testApp = await app(CONFIGURED);
    const response = await get(testApp, APPLE_PATH);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type') ?? '').toMatch(/^application\/json/);
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(response.headers.get('location')).toBeNull();
    expect(await response.text()).toBe(EXPECTED_APPLE);
  });

  it('excludes come first', async () => {
    const testApp = await app(CONFIGURED);
    const parsed = (await (await get(testApp, APPLE_PATH)).json()) as {
      applinks: { details: { components: { '/': string; exclude?: boolean }[] }[] };
    };
    const components = parsed.applinks.details[0]?.components ?? [];
    const firstInclude = components.findIndex((component) => component.exclude !== true);
    expect(firstInclude).toBeGreaterThan(0);
    expect(components.slice(firstInclude).every((component) => component.exclude !== true)).toBe(
      true,
    );
    const excluded = components.slice(0, firstInclude).map((component) => component['/']);
    expect(excluded).toEqual(
      expect.arrayContaining([
        '/v1/*',
        '/og/*',
        '/m/*',
        '/admin',
        '/admin/*',
        '/tiles/*',
        '/map/*',
        '/sitemap*',
        '/sitemaps/*',
        '/robots.txt',
        '/privacy',
        '/terms',
        '/content-policy',
        '/child-safety',
        '/delete-account',
        '/dmca',
        '/report-intimate-image',
        '/support',
        '/credits',
        '/unsubscribe',
        '/not-me',
        '/r/*',
      ]),
    );
  });

  it('no redirect on http', async () => {
    const testApp = await app(CONFIGURED);
    const response = await testApp.app.request(`http://localhost${APPLE_PATH}`, {
      headers: { 'x-real-ip': '198.51.100.8' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(await response.text()).toBe(EXPECTED_APPLE);
  });

  it('compressed when asked', async () => {
    const testApp = await app(CONFIGURED);
    const response = await get(testApp, APPLE_PATH, { 'Accept-Encoding': 'gzip' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-encoding')).toBe('gzip');
    const body = gunzipSync(Buffer.from(await response.arrayBuffer())).toString('utf8');
    expect(body).toBe(EXPECTED_APPLE);
  });

  it('the association file is absent without a team id', async () => {
    const testApp = await app();
    expect(testApp.deps.env.APPLE_TEAM_ID).toBeNull();
    await expectPlainNotFound(await get(testApp, APPLE_PATH));
  });

  it('the association file is absent without a bundle id', async () => {
    const testApp = await app({ APPLE_TEAM_ID: TEAM_ID });
    expect(testApp.deps.env.APPLE_BUNDLE_ID).toBeNull();
    await expectPlainNotFound(await get(testApp, APPLE_PATH));
  });
});

describe('the Android asset links', () => {
  it('asset links list the fingerprints in order', async () => {
    const testApp = await app(CONFIGURED);
    const response = await get(testApp, ASSET_LINKS_PATH);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type') ?? '').toMatch(/^application\/json/);
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(await response.text()).toBe(
      expectedAssetLinks(brandVariant('development').androidPackage),
    );
  });

  it("the staging variant's package on staging", () => {
    const files = buildWellKnownFiles(
      testApiEnv({ APP_ENV: 'staging', ...DEPLOYED_FIXTURE, ...CONFIGURED }),
    );
    expect(files.assetLinks).toBe(expectedAssetLinks(brandVariant('staging').androidPackage));
  });

  it('asset links are absent without fingerprints', async () => {
    for (const value of [undefined, '']) {
      const testApp = await app({
        APPLE_TEAM_ID: TEAM_ID,
        APPLE_BUNDLE_ID: BUNDLE_ID,
        ANDROID_CERT_FINGERPRINTS: value,
      });
      expect(testApp.deps.env.ANDROID_CERT_FINGERPRINTS).toBeNull();
      await expectPlainNotFound(await get(testApp, ASSET_LINKS_PATH));
    }
  });

  it('other well-known paths are not the shell', async () => {
    const testApp = await app(CONFIGURED);
    await expectPlainNotFound(await get(testApp, '/.well-known/security.txt'));
  });

  it('rate-limited', async () => {
    const testApp = await app(CONFIGURED);
    // web_wellknown allows 120 a minute per address, held in memory at half per replica.
    for (let i = 0; i < 60; i += 1) {
      expect((await get(testApp, ASSET_LINKS_PATH)).status).toBe(200);
    }
    const refused = await get(testApp, ASSET_LINKS_PATH);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('the go host', () => {
  it('the go host serves its own file', async () => {
    const testApp = await app(CONFIGURED);
    const wrapped = withGoHost(testApp);
    const go = await onGoHost(wrapped, APPLE_PATH, IPHONE);
    expect(go.status).toBe(200);
    expect(go.headers.get('content-type') ?? '').toMatch(/^application\/json/);
    expect(go.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(await go.text()).toBe(EXPECTED_GO_APPLE);
    const main = await wrapped.request(`https://app.example.test${APPLE_PATH}`);
    expect(main.status).toBe(200);
    expect(await main.text()).toBe(EXPECTED_APPLE);
  });

  it('the go host file is absent without a team id', async () => {
    for (const env of [{ APPLE_BUNDLE_ID: BUNDLE_ID }, { APPLE_TEAM_ID: TEAM_ID }]) {
      const testApp = await app(env);
      await expectPlainNotFound(await onGoHost(withGoHost(testApp), APPLE_PATH, IPHONE));
    }
  });

  it('the go host sends each device where the table says', async () => {
    const testApp = await app({ ...CONFIGURED, APP_STORE_URL, PLAY_STORE_URL });
    const wrapped = withGoHost(testApp);
    const cases: [string, string][] = [
      [IPHONE, APP_STORE_URL],
      [IPAD, APP_STORE_URL],
      [IPOD, APP_STORE_URL],
      [ANDROID, PLAY_STORE_URL],
      [MAC_SAFARI, 'https://app.example.test/office/fixture-clerk'],
    ];
    for (const [userAgent, location] of cases) {
      const response = await onGoHost(wrapped, '/office/fixture-clerk', userAgent);
      expect(response.status, userAgent).toBe(302);
      expect(response.headers.get('location'), userAgent).toBe(location);
      expect(response.headers.get('cache-control'), userAgent).toBe('no-store');
    }
  });

  it('desktop paths outside the app go home', async () => {
    const testApp = await app({ ...CONFIGURED, APP_STORE_URL, PLAY_STORE_URL });
    const wrapped = withGoHost(testApp);
    const origin = testApp.deps.env.PUBLIC_URL;
    const cases: [string, string][] = [
      ['/welcome', `${origin}/welcome`],
      ['/onboarding/handle', `${origin}/`],
      ['/admin', `${origin}/`],
      ['/nope/x', `${origin}/`],
      ['/office/fixture-clerk?utm=1', `${origin}/office/fixture-clerk`],
      // Every other well-known path on the go host is a redirect too.
      ['/.well-known/assetlinks.json', `${origin}/`],
    ];
    for (const [path, location] of cases) {
      const response = await onGoHost(wrapped, path, MAC_SAFARI);
      expect(response.status, path).toBe(302);
      expect(response.headers.get('location'), path).toBe(location);
      expect(response.headers.get('cache-control'), path).toBe('no-store');
    }
  });

  it('phones without a store url go where desktop goes', async () => {
    const testApp = await app(CONFIGURED);
    const wrapped = withGoHost(testApp);
    for (const userAgent of [IPHONE, ANDROID]) {
      const response = await onGoHost(wrapped, '/office/fixture-clerk', userAgent);
      expect(response.status, userAgent).toBe(302);
      expect(response.headers.get('location'), userAgent).toBe(
        'https://app.example.test/office/fixture-clerk',
      );
    }
  });

  it('the go host writes nothing', async () => {
    const testApp = await app({ ...CONFIGURED, APP_STORE_URL, PLAY_STORE_URL });
    const wrapped = withGoHost(testApp);
    const before = (await testApp.deps.db.select().from(appEvents)).length;
    for (const userAgent of [IPHONE, IPAD, IPOD, ANDROID, MAC_SAFARI]) {
      await onGoHost(wrapped, '/office/fixture-clerk', userAgent);
      await onGoHost(wrapped, '/nope/x', userAgent);
      await onGoHost(wrapped, APPLE_PATH, userAgent);
      await onGoHost(wrapped, '/office/fixture-clerk', userAgent, 'HEAD');
    }
    expect((await testApp.deps.db.select().from(appEvents)).length).toBe(before);
  });

  it('other methods on the go host', async () => {
    const testApp = await app(CONFIGURED);
    await expectPlainNotFound(await onGoHost(withGoHost(testApp), '/office/x', MAC_SAFARI, 'POST'));
  });
});
