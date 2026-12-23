import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NY_MONROE_LEGISLATURE,
  NY_MONROE_LEGISLATURE_URL,
  parseMonroeLegislature,
  readMonroeLegislature,
} from './ny-monroe-legislature.ts';

const DAY = '2026-12-22';

function legislatureHtml(items: ReadonlyArray<string>): string {
  const blocks = items
    .map(
      (heading, idx) =>
        `<div class="tbox"><h3 class="tbox-title"><a id="leg-${String(idx + 1)}"></a>${heading}</h3><div class="tbox-txt"><p>100 Civic Way<br>Phone: 555-0100</p></div></div>`,
    )
    .join('');
  return `<!doctype html><html><body>${blocks}</body></html>`;
}

describe('Monroe County Legislature adapter', () => {
  it('parses district legislators with party labels and drops contact bio panels', () => {
    const html = legislatureHtml([
      '1 – <i>North Town, West Town</i> - Hannah Cole (R)',
      '12 – <i>South Town</i> - Dr. Victor Alvarez (D)',
      '29 – <i>River City</i> - Vacant Seat (D)',
    ]);
    const result = parseMonroeLegislature(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(2);
    expect(
      result.rows.map((r) => ({
        seat: r.seat,
        holder: r.holder?.full,
        party: r.party,
      })),
    ).toEqual([
      { seat: 'District 1', holder: 'Hannah Cole', party: 'Republican' },
      { seat: 'District 12', holder: 'Victor Alvarez', party: 'Democratic' },
    ]);
  });

  it('rejects duplicate districts or empty HTML', () => {
    const dup = legislatureHtml([
      '1 – <i>North Town</i> - Hannah Cole (R)',
      '1 – <i>South Town</i> - Morgan Reed (D)',
    ]);
    expect(parseMonroeLegislature(dup, DAY).kind).toBe('format');
    expect(parseMonroeLegislature('<html><body>none</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(legislatureHtml(['1 – <i>North Town</i> - Hannah Cole (R)']));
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
    const result = await readMonroeLegislature(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(NY_MONROE_LEGISLATURE.key);
    expect(result.rows).toHaveLength(1);
    expect(NY_MONROE_LEGISLATURE_URL).toContain('monroecounty.gov');
  });
});
