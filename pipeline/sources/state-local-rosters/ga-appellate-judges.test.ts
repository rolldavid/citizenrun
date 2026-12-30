import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  GA_APPEALS_URL,
  GA_APPELLATE_JUDGES,
  GA_SUPREME_URL,
  parseGaAppealsHtml,
  parseGaSupremeHtml,
  readGaAppellateJudges,
} from './ga-appellate-judges.ts';

describe('ga-appellate-judges', () => {
  it('parses Georgia Supreme Court all-caps links into normalized names', () => {
    const html = `
      <html><body>
        <a href="/court-information/biographies/justice-avery-s-d-mercer/">AVERY S.D. MERCER</a>
        <a href="/court-information/biographies/justice-claire-mcmillan/">CLAIRE MCMILLAN</a>
      </body></html>
    `;
    const result = parseGaSupremeHtml(html, { sourceUrl: GA_SUPREME_URL, readOn: '2026-12-22' });
    expect(result?.rows).toHaveLength(2);
    expect(result?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Justice of the Supreme Court of Georgia', 'Avery S. D. Mercer'],
      ['Justice of the Supreme Court of Georgia', 'Claire McMillan'],
    ]);
  });

  it('parses Georgia Court of Appeals figure captions', () => {
    const html = `
      <html><body>
        <figure class="wp-block-image">
          <a href="https://www.gaappeals.gov/jordan-hale/"><img alt="Jordan Hale" /></a>
          <figcaption class="wp-element-caption">Jordan Hale</figcaption>
        </figure>
        <figure class="wp-block-image">
          <a href="https://www.gaappeals.gov/robin-kessler-iii/"><img alt="Robin Kessler III" /></a>
          <figcaption class="wp-element-caption">Robin Kessler III</figcaption>
        </figure>
      </body></html>
    `;
    const result = parseGaAppealsHtml(html, { sourceUrl: GA_APPEALS_URL, readOn: '2026-12-22' });
    expect(result?.rows).toHaveLength(2);
    expect(result?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Judge of the Court of Appeals of Georgia', 'Jordan Hale'],
      ['Judge of the Court of Appeals of Georgia', 'Robin Kessler III'],
    ]);
  });

  it('returns the nine Supreme Court justices with a fresh date and marks appeals refused when gaappeals refuses', async () => {
    const names = [
      'AVERY MERCER',
      'CLAIRE MCMILLAN',
      'JORDAN HALE',
      'ROBIN KESSLER',
      'MORGAN ELLIS',
      'RILEY CARTER',
      'TAYLOR BENNETT',
      'CASEY PARKER',
      'DEVON QUINN',
    ];
    const scHtml = `<html><body>${names
      .map(
        (n, i) =>
          `<a href="/court-information/biographies/justice-sample-${String(i + 1)}/">${n}</a>`,
      )
      .join('')}</body></html>`;
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      download: () => Promise.reject(new Error('unexpected download')),
      stream: () => Promise.reject(new Error('unexpected stream')),
      async fetch(req) {
        if (req.url === GA_SUPREME_URL) {
          const bytes = new TextEncoder().encode(scHtml);
          await bucket.putBytes('cache/ga-sc', bytes, 'text/html');
          return {
            kind: 'ok',
            status: 200,
            finalUrl: GA_SUPREME_URL,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: '0'.repeat(64),
            bytes: bytes.byteLength,
            cacheKey: 'cache/ga-sc',
          };
        }
        return { kind: 'challenge', status: 403, marker: 'cloudflare' };
      },
    };

    const read = await readGaAppellateJudges(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-28T12:00:00.000Z') }),
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(GA_APPELLATE_JUDGES.key);
    expect(read.rows).toHaveLength(9);
    expect(read.rows.every((r) => r.readOn === '2026-12-28')).toBe(true);
    expect(read.refused).toEqual([GA_APPEALS_URL]);
    expect(read.failed).toEqual([]);
  });
});
