import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  SITEMAP_PART_NAME,
  SITEMAP_PART_URLS,
  escapeXml,
  partName,
  sitemapIndexXml,
  urlsetXml,
  writeParts,
} from './sitemap-xml.ts';
import type { SitemapEntry } from './sitemap-xml.ts';

const ORIGIN = 'https://app.example.test';

async function* synthetic(count: number): AsyncIterable<SitemapEntry> {
  for (let n = 1; n <= count; n += 1) {
    const entry: SitemapEntry = {
      loc: `${ORIGIN}/office/fixture-office-${String(n)}`,
      lastmod: '2027-03-01',
    };
    yield await Promise.resolve(entry);
  }
}

function recorder(): {
  puts: { key: string; body: Uint8Array; contentType: string }[];
  touches: { count: number };
  put: (key: string, body: Uint8Array, contentType: string) => Promise<void>;
  touch: () => Promise<void>;
} {
  const puts: { key: string; body: Uint8Array; contentType: string }[] = [];
  const touches = { count: 0 };
  return {
    puts,
    touches,
    put: (key, body, contentType) => {
      puts.push({ key, body, contentType });
      return Promise.resolve();
    },
    touch: () => {
      touches.count += 1;
      return Promise.resolve();
    },
  };
}

describe('the sitemap writers', () => {
  it('a urlset holds each entry', () => {
    expect(
      urlsetXml([
        { loc: `${ORIGIN}/office/fixture-a`, lastmod: '2027-01-02' },
        { loc: `${ORIGIN}/c/fixture-b`, lastmod: '2027-02-03' },
      ]),
    ).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        '<url><loc>https://app.example.test/office/fixture-a</loc><lastmod>2027-01-02</lastmod></url>\n' +
        '<url><loc>https://app.example.test/c/fixture-b</loc><lastmod>2027-02-03</lastmod></url>\n' +
        '</urlset>\n',
    );
  });

  it('an entry with no known date has no lastmod', () => {
    expect(urlsetXml([{ loc: `${ORIGIN}/corrections`, lastmod: null }])).toContain(
      '<url><loc>https://app.example.test/corrections</loc></url>\n',
    );
  });

  it('values are escaped', () => {
    const xml = urlsetXml([{ loc: `${ORIGIN}/office/a&b`, lastmod: '2027-01-02' }]);
    expect(xml).toContain('<loc>https://app.example.test/office/a&amp;b</loc>');
    expect(escapeXml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&apos;');
  });

  it('the index lists each part', () => {
    const xml = sitemapIndexXml(
      [
        { name: 'offices-0001.xml.gz', lastmod: '2027-03-01' },
        { name: 'people-0001.xml.gz', lastmod: '2027-03-01' },
      ],
      ORIGIN,
    );
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        '<sitemap><loc>https://app.example.test/sitemaps/offices-0001.xml.gz</loc><lastmod>2027-03-01</lastmod></sitemap>\n' +
        '<sitemap><loc>https://app.example.test/sitemaps/people-0001.xml.gz</loc><lastmod>2027-03-01</lastmod></sitemap>\n' +
        '</sitemapindex>\n',
    );
  });

  it('part names have four digits', () => {
    expect(partName('offices', 1)).toBe('offices-0001.xml.gz');
    expect(partName('people', 12)).toBe('people-0012.xml.gz');
    expect(partName('records', 1)).toBe('records-0001.xml.gz');
    expect(partName('pages', 1)).toBe('pages-0001.xml.gz');
    for (const name of [
      partName('pages', 1),
      partName('offices', 1),
      partName('people', 2),
      partName('records', 3),
    ]) {
      expect(SITEMAP_PART_NAME.test(name), name).toBe(true);
    }
    expect(SITEMAP_PART_NAME.test('users-0001.xml.gz')).toBe(false);
  });

  it('120,001 office urls give three parts', async () => {
    const recording = recorder();
    const names = await writeParts(
      'offices',
      synthetic(2 * SITEMAP_PART_URLS + 1),
      recording.put,
      recording.touch,
    );
    expect(names).toEqual(['offices-0001.xml.gz', 'offices-0002.xml.gz', 'offices-0003.xml.gz']);
    expect(recording.puts.map((put) => put.key)).toEqual(names.map((name) => `sitemaps/${name}`));
    expect(recording.puts.map((put) => put.contentType)).toEqual([
      'application/gzip',
      'application/gzip',
      'application/gzip',
    ]);
    const counts = recording.puts.map(
      (put) => gunzipSync(put.body).toString('utf8').split('<url>').length - 1,
    );
    expect(counts).toEqual([50_000, 50_000, 1]);
    expect(recording.touches.count).toBe(3);
  });

  it('no entries write no part', async () => {
    const recording = recorder();
    expect(await writeParts('people', synthetic(0), recording.put, recording.touch)).toEqual([]);
    expect(recording.puts).toEqual([]);
    expect(recording.touches.count).toBe(0);
  });
});
