import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  HI_KAUAI_COUNCIL,
  HI_KAUAI_COUNCIL_URL,
  parseKauaiCouncil,
  readKauaiCouncil,
} from './hi-kauai-council.ts';

const DAY = '2026-12-22';

function kauaiHtml(cards: ReadonlyArray<{ name: string; role: string }>): string {
  const items = cards
    .map(
      (c) =>
        `<article><header><a href="/member"><h2 class="list-item-title">${c.name}</h2></a> ${c.role}</header><ul class="elected-official-details-stack"><li>(808) 555-0100</li><li>member@example.gov</li></ul></article>`,
    )
    .join('');
  return `<!doctype html><html><body><div class="list-container elected-official-list-container">${items}</div><p>Clerk Staff, County Clerk</p></body></html>`;
}

describe('Kauai County Council adapter', () => {
  it('parses sitting councilmembers and roles while dropping contacts and clerks', () => {
    const html = kauaiHtml([
      { name: 'Hannah Cole', role: 'Council Chair' },
      { name: 'Victor Alvarez', role: 'Council Vice Chair' },
      { name: 'Morgan Reed', role: 'Councilmember' },
      { name: 'Clara Brooks', role: 'County Clerk' },
      { name: 'Vacant Seat', role: 'Councilmember' },
    ]);
    const result = parseKauaiCouncil(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(3);
    expect(
      result.rows.map((r) => ({ seat: r.seat, role: r.role, holder: r.holder?.full })),
    ).toEqual([
      { seat: 'At-Large', role: 'Chair', holder: 'Hannah Cole' },
      { seat: 'At-Large', role: 'Vice Chair', holder: 'Victor Alvarez' },
      { seat: 'At-Large', role: null, holder: 'Morgan Reed' },
    ]);
  });

  it('rejects duplicate names or empty HTML', () => {
    const dup = kauaiHtml([
      { name: 'Hannah Cole', role: 'Council Chair' },
      { name: 'Hannah Cole', role: 'Councilmember' },
    ]);
    expect(parseKauaiCouncil(dup, DAY).kind).toBe('format');
    expect(parseKauaiCouncil('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(kauaiHtml([{ name: 'Hannah Cole', role: 'Council Chair' }]));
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
    const result = await readKauaiCouncil(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(HI_KAUAI_COUNCIL.key);
    expect(result.rows).toHaveLength(1);
    expect(HI_KAUAI_COUNCIL_URL).toContain('kauai.gov');
  });
});
