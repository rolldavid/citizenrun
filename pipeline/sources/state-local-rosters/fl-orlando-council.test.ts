import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  FL_ORLANDO_COUNCIL,
  FL_ORLANDO_COUNCIL_URL,
  parseOrlandoCouncil,
  readOrlandoCouncil,
} from './fl-orlando-council.ts';

const DAY = '2026-12-22';

function orlandoHtml(cards: ReadonlyArray<{ title: string; role: string }>): string {
  const items = cards
    .map(
      (c) =>
        `<article><header><a href="/member"><h2 class="list-item-title">${c.title}</h2></a> ${c.role}</header><ul class="content-details-stack"><li>member@example.gov</li></ul></article>`,
    )
    .join('');
  return `<!doctype html><html><body>${items}</body></html>`;
}

describe('Orlando Mayor and City Council adapter', () => {
  it('parses mayor and district commissioners while dropping emails', () => {
    const html = orlandoHtml([
      { title: 'Hannah Cole', role: 'Mayor' },
      { title: 'Victor Alvarez - District 1', role: 'Commissioner, District 1' },
      { title: 'Vacant Seat - District 2', role: 'Commissioner, District 2' },
    ]);
    const result = parseOrlandoCouncil(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(2);
    expect(
      result.rows.map((r) => ({
        officeTitle: r.officeTitle,
        seat: r.seat,
        holder: r.holder?.full,
      })),
    ).toEqual([
      { officeTitle: 'Mayor', seat: null, holder: 'Hannah Cole' },
      { officeTitle: 'City Commissioner', seat: 'District 1', holder: 'Victor Alvarez' },
    ]);
  });

  it('rejects duplicate districts or empty HTML', () => {
    const dup = orlandoHtml([
      { title: 'Hannah Cole - District 1', role: 'Commissioner, District 1' },
      { title: 'Morgan Reed - District 1', role: 'Commissioner, District 1' },
    ]);
    expect(parseOrlandoCouncil(dup, DAY).kind).toBe('format');
    expect(parseOrlandoCouncil('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(orlandoHtml([{ title: 'Hannah Cole', role: 'Mayor' }]));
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
    const result = await readOrlandoCouncil(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(FL_ORLANDO_COUNCIL.key);
    expect(result.rows).toHaveLength(1);
    expect(FL_ORLANDO_COUNCIL_URL).toContain('orlando.gov');
  });
});
