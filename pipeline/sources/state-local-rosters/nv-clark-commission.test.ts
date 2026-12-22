import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CLARK_COMMISSION_URL,
  NV_CLARK_COMMISSION,
  parseClarkCommission,
  readClarkCommission,
} from './nv-clark-commission.ts';

const DAY = '2026-12-22';

function commissionHtml(
  members: ReadonlyArray<{ name: string; district: string; role: string }>,
): string {
  const blocks = members
    .map(
      (m) =>
        `<div><div>photo.jpg</div><div>${m.name}</div><div>${m.district}</div><div>${m.role}</div><div><a href="mailto:dist@example.gov">email</a></div></div>`,
    )
    .join('');
  return `<!doctype html><html><body><main>${blocks}</main></body></html>`;
}

describe('Clark County Board of County Commissioners adapter', () => {
  it('parses sitting commissioners by District A-G and ignores contact divs', () => {
    const html = commissionHtml([
      { name: 'Liam Mercer', district: 'District A', role: 'Chairman' },
      { name: 'Nora Hayes', district: 'District B', role: 'County Commissioner' },
      { name: 'Vacant Seat', district: 'District C', role: 'County Commissioner' },
      { name: 'Carlos Vega Jr.', district: 'District G', role: 'Vice-Chairman' },
    ]);
    const result = parseClarkCommission(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(3);
    expect(result.counts.unread).toBe(1);
    expect(
      result.rows.map((r) => ({
        unit: r.unit.name,
        seat: r.seat,
        role: r.role,
        holder: r.holder?.full,
      })),
    ).toEqual([
      { unit: 'Clark County', seat: 'District A', role: 'Chairman', holder: 'Liam Mercer' },
      { unit: 'Clark County', seat: 'District B', role: null, holder: 'Nora Hayes' },
      {
        unit: 'Clark County',
        seat: 'District G',
        role: 'Vice-Chairman',
        holder: 'Carlos Vega Jr.',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('example.gov');
  });

  it('rejects duplicate districts', () => {
    const dup = commissionHtml([
      { name: 'Liam Mercer', district: 'District A', role: 'Chairman' },
      { name: 'Nora Hayes', district: 'District A', role: 'County Commissioner' },
    ]);
    expect(parseClarkCommission(dup, DAY).kind).toBe('format');
  });

  it('streams the page without caching', async () => {
    const html = commissionHtml([
      { name: 'Liam Mercer', district: 'District A', role: 'Chairman' },
      { name: 'Nora Hayes', district: 'District B', role: 'County Commissioner' },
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
    const result = await readClarkCommission(ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(CLARK_COMMISSION_URL);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(NV_CLARK_COMMISSION.key);
    expect(result.rows).toHaveLength(2);
  });
});
