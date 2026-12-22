import { describe, expect, it } from 'vitest';
import { createTestApp } from '../testing/app.ts';
import type { TestResponse } from '../testing/request.ts';
import { resolveGoHostName } from './go-host.ts';

// The link files, the sitemap paths and the go host are answered by their own rows of the route
// registry, never by the shell's catch-all (D-163).

async function expectPlainNotFound(response: TestResponse, path: string): Promise<void> {
  expect(response.status, path).toBe(404);
  expect(response.headers.get('content-type') ?? '', path).toMatch(/^text\/plain/);
  expect(await response.text(), path).toBe('Not found');
}

describe('the route order of the web rows', () => {
  it('link files are not answered by the shell', async () => {
    const testApp = await createTestApp();
    for (const path of [
      '/.well-known/apple-app-site-association',
      '/.well-known/assetlinks.json',
      '/.well-known/unknown',
    ]) {
      await expectPlainNotFound(await testApp.request.get(path), path);
    }
  });

  it('sitemap paths are not answered by the shell', async () => {
    const testApp = await createTestApp();
    for (const path of ['/sitemap.xml', '/sitemaps/offices-0001.xml.gz']) {
      await expectPlainNotFound(await testApp.request.get(path), path);
    }
  });

  it('the go host is off while the variant host is null', async () => {
    expect(resolveGoHostName('ci')).toBeNull();
    expect(resolveGoHostName('local')).toBeNull();
    const testApp = await createTestApp();
    const main = await testApp.app.request(
      new URL('/office/fixture', testApp.deps.env.PUBLIC_URL).toString(),
    );
    const go = await testApp.app.request('https://go.app.example.test/office/fixture');
    expect(go.status).toBe(main.status);
    expect(go.headers.get('content-type')).toBe(main.headers.get('content-type'));
    expect(go.headers.get('content-type') ?? '').toMatch(/^text\/html/);
    expect(await go.text()).toBe(await main.text());
  });
});
