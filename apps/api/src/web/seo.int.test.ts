import { gzipSync } from 'node:zlib';
import { insertMoneySurfaceFixture, putTestObject, resetStorage } from '@citizenrun/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetRecordContextCache } from '../services/records/context.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestResponse } from '../testing/request.ts';

// Owner values of a deployed environment, all fixtures (never real).
const DEPLOYED_FIXTURE_VALUES = {
  RESEND_API_KEY: 're_fixture_0000000000',
  EMAIL_FROM: 'Fixture <alerts@mail.example.test>',
  ADMIN_EMAILS: 'admin@example.test',
};
const PRODUCTION_DISALLOWS = [
  'User-agent: *',
  'Disallow: /v1/',
  'Disallow: /admin',
  'Disallow: /settings',
  'Disallow: /campaigns',
  'Disallow: /chats',
  'Disallow: /messages',
  'Disallow: /dev/',
  'Disallow: /r/',
  'Disallow: /unsubscribe',
  'Disallow: /not-me',
  'Disallow: /m/',
  'Disallow: /tiles/',
  'Disallow: /map/',
]
  .map((line) => `${line}\n`)
  .join('');
// The production text ends with the sitemap of the environment's own origin.
function productionRobots(publicUrl: string): string {
  return `${PRODUCTION_DISALLOWS}\nSitemap: ${publicUrl}/sitemap.xml\n`;
}
const DISALLOW_ALL = 'User-agent: *\nDisallow: /\n';
// web_seo allows 120 a minute, held at half per replica (D-240).
const ROBOTS_PER_REPLICA = 60;
const STATIC_FILE = '/favicon.ico';

function deployedApp(appEnv: 'staging' | 'production'): Promise<TestApp> {
  return createTestApp({ env: { APP_ENV: appEnv, ...DEPLOYED_FIXTURE_VALUES } });
}

// One response of each route class: the shell, robots, health, a /v1 document and a static file.
async function routeClassResponses(testApp: TestApp): Promise<Map<string, Response>> {
  const responses = new Map<string, Response>();
  for (const path of ['/explore', '/robots.txt', '/healthz', '/v1/openapi.json', STATIC_FILE]) {
    const url = new URL(path, testApp.deps.env.PUBLIC_URL).toString();
    const response = await testApp.app.request(url, { headers: { 'x-real-ip': '203.0.113.30' } });
    responses.set(path, response);
  }
  return responses;
}

async function robots(testApp: TestApp, ip = '203.0.113.31'): Promise<TestResponse> {
  return testApp.request.get('/robots.txt', { client: null, ip });
}

describe('robots and indexing', () => {
  it('production serves the thirteen Disallow lines', async () => {
    const testApp = await deployedApp('production');
    const response = await robots(testApp);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
    const text = await response.text();
    expect(text).toBe(productionRobots(testApp.deps.env.PUBLIC_URL));
    expect(text.split('\n').filter((line) => line.startsWith('Disallow: '))).toHaveLength(13);
    expect(text).not.toContain('Disallow: /\n');
    expect(response.headers.get('x-robots-tag')).toBeNull();
    for (const [path, each] of await routeClassResponses(testApp)) {
      expect(each.status, path).toBe(200);
      expect(each.headers.get('x-robots-tag'), path).toBeNull();
    }
  });

  it('staging and ci disallow everything', async () => {
    for (const testApp of [await deployedApp('staging'), await createTestApp()]) {
      const response = await robots(testApp);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
      expect(await response.text()).toBe(DISALLOW_ALL);
    }
  });

  it('staging refuses known robots, has no sitemap and says noindex in its pages', async () => {
    await resetStorage();
    await putTestObject('media', 'sitemaps/sitemap.xml', Buffer.from('<x/>'), 'application/xml');
    await putTestObject('media', 'sitemaps/offices-0001.xml.gz', gzipSync('<x/>'), 'text/plain');
    const testApp = await deployedApp('staging');
    const get = async (path: string, agent: string): Promise<Response> =>
      testApp.app.request(new URL(path, testApp.deps.env.PUBLIC_URL).toString(), {
        headers: { 'x-real-ip': '203.0.113.32', 'User-Agent': agent },
      });
    const browser = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15';
    for (const path of ['/', '/explore', '/v1/openapi.json', STATIC_FILE]) {
      expect((await get(path, 'GPTBot/1.2')).status, path).toBe(403);
      expect((await get(path, browser)).status, path).toBe(200);
    }
    expect(await (await get('/robots.txt', 'GPTBot/1.2')).text()).toBe(DISALLOW_ALL);
    for (const path of ['/sitemap.xml', '/sitemaps/offices-0001.xml.gz']) {
      expect((await get(path, browser)).status, path).toBe(404);
    }
    for (const path of ['/', '/explore']) {
      const html = await (await get(path, browser)).text();
      expect(html, path).toContain('<meta name="robots" content="noindex">');
      expect(html, path).not.toContain('<meta name="robots" content="index">');
    }
    await resetStorage();
  });

  it('every non-production response carries noindex', async () => {
    const testApp = await deployedApp('staging');
    for (const [path, response] of await routeClassResponses(testApp)) {
      expect(response.status, path).toBe(200);
      expect(response.headers.get('x-robots-tag'), path).toBe('noindex');
    }
  });

  it('robots is rate-limited', async () => {
    const testApp = await createTestApp();
    for (let n = 1; n <= ROBOTS_PER_REPLICA; n += 1) {
      const response = await robots(testApp, '203.0.113.32');
      expect(response.status, `request ${String(n)}`).toBe(200);
    }
    const refused = await robots(testApp, '203.0.113.32');
    expect(refused.status).toBe(429);
    expect(refused.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await refused.text()).toBe('Too many requests');
    const other = await robots(testApp, '203.0.113.33');
    expect(other.status).toBe(200);
  });
});

describe('the record pages and indexing', () => {
  it('no record page sends noindex', async () => {
    // Production indexes the record pages (D-949): no robots meta and no robots header.
    const testApp = await deployedApp('production');
    const fixture = await insertMoneySurfaceFixture(testApp.deps.db);
    resetRecordContextCache();
    testApp.deps.clock.advance(30_000);
    const pages = [
      `/c/${fixture.personSlugs[0] ?? ''}/funding`,
      `/c/${fixture.personSlugs[1] ?? ''}/funding`,
      `/committees/${fixture.fecId}`,
      '/how-we-count',
      '/corrections',
    ];
    for (const path of pages) {
      const response = await testApp.request.get(path, { client: null, ip: '203.0.113.34' });
      const html = await response.text();
      expect(response.status, path).toBe(200);
      expect(response.headers.get('x-robots-tag'), path).toBeNull();
      expect(html, path).not.toContain('noindex');
      expect(html, path).toContain('<link rel="canonical"');
    }
  });
});

describe('the robots sitemap line', () => {
  it('the production robots text names the sitemap', async () => {
    const testApp = await deployedApp('production');
    const text = await (await robots(testApp, '203.0.113.35')).text();
    const lines = text.split('\n');
    expect(lines.slice(0, 14)).toEqual(PRODUCTION_DISALLOWS.split('\n').slice(0, 14));
    expect(lines.slice(14)).toEqual([
      '',
      `Sitemap: ${testApp.deps.env.PUBLIC_URL}/sitemap.xml`,
      '',
    ]);
    expect(text.endsWith('/sitemap.xml\n')).toBe(true);
    expect(text).not.toContain('Disallow: /u/');
    expect(text).not.toContain('Disallow: /p/');
  });

  it('staging is never indexable', async () => {
    const testApp = await createTestApp();
    const response = await robots(testApp, '203.0.113.36');
    const text = await response.text();
    expect(text).toBe(DISALLOW_ALL);
    expect(text).not.toContain('Sitemap');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });
});

// A sitemap index over two parts, long enough for the compressor to take it.
function storedIndex(publicUrl: string): Uint8Array {
  const parts = Array.from(
    { length: 40 },
    (_, n) =>
      `<sitemap><loc>${publicUrl}/sitemaps/offices-${String(n + 1).padStart(4, '0')}.xml.gz</loc><lastmod>2027-03-01</lastmod></sitemap>\n`,
  );
  return new TextEncoder().encode(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      parts.join('') +
      '</sitemapindex>\n',
  );
}

async function bytesOf(response: TestResponse | Response): Promise<Uint8Array> {
  if (response instanceof Response) {
    return new Uint8Array(await response.arrayBuffer());
  }
  return new TextEncoder().encode(await response.text());
}

describe('the sitemap routes', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  // The bucket is shared by the files of this test worker; no index outlives this file.
  afterEach(async () => {
    await resetStorage();
  });

  it('the stored index is served unchanged', async () => {
    const testApp = await createTestApp();
    const stored = storedIndex(testApp.deps.env.PUBLIC_URL);
    await putTestObject('media', 'sitemaps/sitemap.xml', stored, 'application/xml');

    const plain = await testApp.request.get('/sitemap.xml', { client: null, ip: '203.0.113.40' });
    expect(plain.status).toBe(200);
    expect(plain.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    expect(plain.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(await bytesOf(plain)).toEqual(stored);

    const zipped = await testApp.request.get('/sitemap.xml', {
      client: null,
      ip: '203.0.113.40',
      headers: { 'Accept-Encoding': 'gzip' },
    });
    expect(zipped.status).toBe(200);
    expect(zipped.headers.get('content-encoding')).toBe('gzip');
    expect(zipped.headers.get('content-type')).toBe('application/xml; charset=utf-8');
  });

  it('404 before the first build', async () => {
    const testApp = await createTestApp();
    const response = await testApp.request.get('/sitemap.xml', {
      client: null,
      ip: '203.0.113.41',
    });
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('Not found');
  });

  it('the index is kept 600 seconds', async () => {
    const testApp = await createTestApp();
    const stored = storedIndex(testApp.deps.env.PUBLIC_URL);
    await putTestObject('media', 'sitemaps/sitemap.xml', stored, 'application/xml');
    const get = (): Promise<TestResponse> =>
      testApp.request.get('/sitemap.xml', { client: null, ip: '203.0.113.42' });

    expect((await get()).status).toBe(200);
    await resetStorage();
    testApp.deps.clock.advance(599_000);
    const kept = await get();
    expect(kept.status).toBe(200);
    expect(await bytesOf(kept)).toEqual(stored);
    testApp.deps.clock.advance(2_000);
    expect((await get()).status).toBe(404);
  });

  it('a part is streamed', async () => {
    const testApp = await createTestApp();
    const part = gzipSync(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n',
    );
    await putTestObject('media', 'sitemaps/offices-0001.xml.gz', part, 'application/gzip');

    const response = await testApp.app.request(
      new URL('/sitemaps/offices-0001.xml.gz', testApp.deps.env.PUBLIC_URL).toString(),
      { headers: { 'x-real-ip': '203.0.113.43', 'Accept-Encoding': 'gzip' } },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/gzip');
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(await bytesOf(response)).toEqual(new Uint8Array(part));
  });

  it('only part names are served', async () => {
    const testApp = await createTestApp();
    const bytes = gzipSync('fixture');
    await putTestObject('media', 'sitemaps/users-0001.xml.gz', bytes, 'application/gzip');
    await putTestObject('media', 'og/x', bytes, 'application/gzip');
    for (const path of [
      '/sitemaps/users-0001.xml.gz',
      '/sitemaps/offices-1.xml.gz',
      '/sitemaps/../og/x',
      '/sitemaps/%2E%2E%2Fog%2Fx',
      '/sitemaps/people-0009.xml.gz',
    ]) {
      const response = await testApp.request.get(path, { client: null, ip: '203.0.113.44' });
      expect(response.status, path).toBe(404);
      expect(response.headers.get('content-type') ?? '', path).toMatch(/^text\/plain/);
    }
  });

  it('head works', async () => {
    const testApp = await createTestApp();
    const stored = storedIndex(testApp.deps.env.PUBLIC_URL);
    await putTestObject('media', 'sitemaps/sitemap.xml', stored, 'application/xml');
    const response = await testApp.app.request(
      new URL('/sitemap.xml', testApp.deps.env.PUBLIC_URL).toString(),
      { method: 'HEAD', headers: { 'x-real-ip': '203.0.113.45' } },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    expect((await response.arrayBuffer()).byteLength).toBe(0);
  });

  it('rate-limited', async () => {
    const testApp = await createTestApp();
    for (let n = 1; n <= ROBOTS_PER_REPLICA; n += 1) {
      const response = await testApp.request.get('/sitemap.xml', {
        client: null,
        ip: '203.0.113.46',
      });
      expect(response.status, `request ${String(n)}`).toBe(404);
    }
    const refused = await testApp.request.get('/sitemaps/offices-0001.xml.gz', {
      client: null,
      ip: '203.0.113.46',
    });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
