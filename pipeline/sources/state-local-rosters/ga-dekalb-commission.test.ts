import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  GA_DEKALB_COMMISSION,
  GA_DEKALB_COMMISSION_URL,
  parseDeKalbCommission,
  readDeKalbCommission,
} from './ga-dekalb-commission.ts';

const DAY = '2026-12-22';

function dekalbHtml(cards: ReadonlyArray<{ district: string; name: string }>): string {
  const items = cards
    .map(
      (c) =>
        `<div class="boc-card"><div class="boc-card-content-inner"><div class="field--name-field-district">${c.district}</div><strong class="subtitle">${c.name}</strong><a class="email" href="mailto:member@example.gov">member@example.gov</a><p><strong>Staff Contact</strong><br>Staff Helper</p></div></div>`,
    )
    .join('');
  return `<!doctype html><html><body>${items}</body></html>`;
}

describe('DeKalb County Board of Commissioners adapter', () => {
  it('parses district and super-district commissioners while dropping emails and staff', () => {
    const html = dekalbHtml([
      { district: 'District 1', name: 'Hannah Cole' },
      { district: 'Super District 7', name: 'Clara Brooks, PhD' },
      { district: 'District 2', name: 'Vacant Seat' },
    ]);
    const result = parseDeKalbCommission(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((r) => ({ seat: r.seat, holder: r.holder?.full }))).toEqual([
      { seat: 'District 1', holder: 'Hannah Cole' },
      { seat: 'District 7', holder: 'Clara Brooks' },
    ]);
  });

  it('rejects duplicate districts or empty HTML', () => {
    const dup = dekalbHtml([
      { district: 'District 1', name: 'Hannah Cole' },
      { district: 'District 1', name: 'Morgan Reed' },
    ]);
    expect(parseDeKalbCommission(dup, DAY).kind).toBe('format');
    expect(parseDeKalbCommission('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(dekalbHtml([{ district: 'District 1', name: 'Hannah Cole' }]));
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
    const result = await readDeKalbCommission(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(GA_DEKALB_COMMISSION.key);
    expect(result.rows).toHaveLength(1);
    expect(GA_DEKALB_COMMISSION_URL).toContain('dekalbcountyga.gov');
  });
});
