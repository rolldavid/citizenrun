import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TN_MEMPHIS_COUNCIL,
  TN_MEMPHIS_COUNCIL_URL,
  parseMemphisCouncil,
  readMemphisCouncil,
} from './tn-memphis-council.ts';

const DAY = '2026-12-22';

function councilHtml(cards: ReadonlyArray<{ href: string; name: string }>): string {
  const items = cards
    .map(
      (c) =>
        `<div class="card"><a href="${c.href}"><img alt="photo"></a><a href="${c.href}">${c.name}</a><a href="mailto:member@example.gov">member@example.gov</a></div>`,
    )
    .join('');
  return `<!doctype html><html><body>${items}</body></html>`;
}

describe('Memphis City Council adapter', () => {
  it('parses single-member districts and super district positions', () => {
    const html = councilHtml([
      { href: '/city_council/district-1/', name: 'Hannah<br>Cole' },
      { href: '/super-district-8-1/', name: 'Morgan Reed, Jr.' },
      { href: '/city_council/district-9-1/', name: 'Victor Alvarez' },
      { href: '/city_council/super-district-9-3/', name: 'Dr. Clara Brooks' },
      { href: '/city_council/district-2/', name: 'Vacant Seat' },
    ]);
    const result = parseMemphisCouncil(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(4);
    expect(result.rows.map((r) => ({ seat: r.seat, holder: r.holder?.full }))).toEqual([
      { seat: 'District 1', holder: 'Hannah Cole' },
      { seat: 'Super District 8, Position 1', holder: 'Morgan Reed, Jr.' },
      { seat: 'Super District 9, Position 1', holder: 'Victor Alvarez' },
      { seat: 'Super District 9, Position 3', holder: 'Clara Brooks' },
    ]);
  });

  it('rejects duplicate names or empty HTML', () => {
    const dup = councilHtml([
      { href: '/city_council/district-1/', name: 'Hannah<br>Cole' },
      { href: '/city_council/district-2/', name: 'Hannah Cole' },
    ]);
    expect(parseMemphisCouncil(dup, DAY).kind).toBe('format');
    expect(parseMemphisCouncil('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(
      councilHtml([{ href: '/city_council/district-1/', name: 'Hannah Cole' }]),
    );
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(request, consume) {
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
    const result = await readMemphisCouncil(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(TN_MEMPHIS_COUNCIL.key);
    expect(result.rows).toHaveLength(1);
    expect(TN_MEMPHIS_COUNCIL_URL).toContain('memphistn.gov');
  });
});
