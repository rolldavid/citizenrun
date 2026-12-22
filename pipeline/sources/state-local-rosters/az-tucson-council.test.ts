import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AZ_TUCSON_COUNCIL,
  TUCSON_COUNCIL_URL,
  parseTucsonCouncil,
  readTucsonCouncil,
} from './az-tucson-council.ts';

const DAY = '2026-12-22';

function councilHtml(headings: readonly string[]): string {
  const articles = headings
    .map(
      (h) =>
        `<article><header><h2 class="list-item-title">${h}</h2></header><ul class="elected-official-details-stack"><li>555-0100</li><li>ward@example.gov</li></ul></article>`,
    )
    .join('');
  return `<!doctype html><html><body>${articles}</body></html>`;
}

describe('City of Tucson Mayor and Council adapter', () => {
  it('parses sitting Mayor and Ward council members while excluding the appointed City Manager', () => {
    const html = councilHtml([
      'Office of the Mayor - Elena Cruz',
      'Ward 1 Council Member - Avery Brooks',
      'Ward 4 Councilwoman - Maya Lin',
      'Ward 5 Council Member Sofia Ortiz',
      'Ward 6 Council Member - Vacant',
      'Office of the City Manager - Sam Director',
    ]);
    const result = parseTucsonCouncil(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(4);
    expect(result.counts.unread).toBe(1);
    expect(
      result.rows.map((r) => ({
        unit: r.unit.name,
        office: r.officeTitle,
        seat: r.seat,
        holder: r.holder?.full,
      })),
    ).toEqual([
      { unit: 'Tucson city', office: 'Mayor', seat: null, holder: 'Elena Cruz' },
      { unit: 'Tucson city', office: 'Council Member', seat: 'Ward 1', holder: 'Avery Brooks' },
      { unit: 'Tucson city', office: 'Council Member', seat: 'Ward 4', holder: 'Maya Lin' },
      { unit: 'Tucson city', office: 'Council Member', seat: 'Ward 5', holder: 'Sofia Ortiz' },
    ]);
    expect(JSON.stringify(result)).not.toContain('example.gov');
    expect(JSON.stringify(result)).not.toContain('Sam Director');
  });

  it('rejects duplicate wards or duplicate holders', () => {
    const dup = councilHtml([
      'Ward 1 Council Member - Avery Brooks',
      'Ward 1 Council Member - Maya Lin',
    ]);
    expect(parseTucsonCouncil(dup, DAY).kind).toBe('format');
  });

  it('streams the page without caching', async () => {
    const html = councilHtml([
      'Office of the Mayor - Elena Cruz',
      'Ward 1 Council Member - Avery Brooks',
    ]);
    const bucket = createMemoryBucket();
    const calls: FetchRequest[] = [];
    const bytes = Buffer.from(html);
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(request, consume) {
        calls.push(request);
        const outcome = await consume(Readable.from([bytes]), {
          contentType: 'text/html; charset=utf-8',
          status: 200,
          contentLength: bytes.length,
          contentRange: null,
          lastModified: null,
          etag: null,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: bytes.length,
          aborted: outcome === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readTucsonCouncil(ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(TUCSON_COUNCIL_URL);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(AZ_TUCSON_COUNCIL.key);
    expect(result.rows).toHaveLength(2);
  });
});
