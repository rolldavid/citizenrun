import { gzipSync } from 'node:zlib';
import { putTestObject, resetStorage } from '@citizenrun/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../testing/app.ts';

// E-WEB-25: a part of each kind J-sitemap.build writes.

const URLSET =
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n';

describe('the parts of the sitemap', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  // The bucket is shared by the files of this test worker; no part outlives this file.
  afterEach(async () => {
    await resetStorage();
  });

  it('a part of every kind is served, and a name of no kind is not', async () => {
    const testApp = await createTestApp();
    const part = gzipSync(URLSET);
    const statusOf = async (name: string): Promise<number> => {
      await putTestObject('media', `sitemaps/${name}`, part, 'application/gzip');
      const response = await testApp.request.get(`/sitemaps/${name}`, {
        client: null,
        ip: '203.0.113.47',
      });
      return response.status;
    };
    for (const kind of ['offices', 'people', 'records']) {
      expect(await statusOf(`${kind}-0001.xml.gz`), kind).toBe(200);
    }
    for (const name of ['posts-0001.xml.gz', 'records-1.xml.gz', 'records-0001.xml']) {
      expect(await statusOf(name), name).toBe(404);
    }
  });
});
