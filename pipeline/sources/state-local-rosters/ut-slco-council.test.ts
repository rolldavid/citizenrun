import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  UT_SLCO_COUNCIL,
  UT_SLCO_COUNCIL_URL,
  parseSlcoCouncil,
  readSlcoCouncil,
} from './ut-slco-council.ts';

const DAY = '2026-12-22';

function councilHtml(cards: ReadonlyArray<{ office: string; name: string }>): string {
  const items = cards
    .map(
      (c) =>
        `<a class="card" href="/council/member"><p class="Office">${c.office}</p><h3 class="Name">${c.name}</h3><p class="Desc">member@example.gov</p></a>`,
    )
    .join('');
  return `<!doctype html><html><body>${items}</body></html>`;
}

describe('Salt Lake County Council adapter', () => {
  it('parses at-large and district seats with leadership roles while dropping emails', () => {
    const html = councilHtml([
      { office: 'Council - At-Large A', name: 'Hannah Cole' },
      { office: 'Council - District 3, CHAIR', name: 'Victor Alvarez' },
      { office: 'Council - District 4', name: 'Vacant Seat' },
    ]);
    const result = parseSlcoCouncil(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(2);
    expect(
      result.rows.map((r) => ({ seat: r.seat, role: r.role, holder: r.holder?.full })),
    ).toEqual([
      { seat: 'At-Large A', role: null, holder: 'Hannah Cole' },
      { seat: 'District 3', role: 'Chair', holder: 'Victor Alvarez' },
    ]);
  });

  it('rejects duplicate seats or empty HTML', () => {
    const dup = councilHtml([
      { office: 'Council - District 1', name: 'Hannah Cole' },
      { office: 'Council - District 1', name: 'Morgan Reed' },
    ]);
    expect(parseSlcoCouncil(dup, DAY).kind).toBe('format');
    expect(parseSlcoCouncil('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(
      councilHtml([{ office: 'Council - At-Large A', name: 'Hannah Cole' }]),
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
    const result = await readSlcoCouncil(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(UT_SLCO_COUNCIL.key);
    expect(result.rows).toHaveLength(1);
    expect(UT_SLCO_COUNCIL_URL).toContain('saltlakecounty.gov');
  });
});
