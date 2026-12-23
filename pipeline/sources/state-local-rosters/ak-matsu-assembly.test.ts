import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AK_MATSU_ASSEMBLY,
  AK_MATSU_ASSEMBLY_URL,
  parseMatsuAssembly,
  readMatsuAssembly,
} from './ak-matsu-assembly.ts';

const DAY = '2026-12-22';

function assemblyHtml(members: ReadonlyArray<{ district: number; name: string }>): string {
  const cards = members
    .map(
      (m) =>
        `<a href="/assembly-districts/district-${String(m.district)}"><p>${m.name}</p><p>District ${String(m.district)}</p></a>`,
    )
    .join('');
  return `<!doctype html><html><body>${cards}</body></html>`;
}

describe('Matanuska-Susitna Borough Assembly adapter', () => {
  it('parses sitting assembly members by district', () => {
    const html = assemblyHtml([
      { district: 1, name: 'Hannah Cole' },
      { district: 2, name: 'Victor Alvarez' },
      { district: 3, name: 'Vacant Seat' },
    ]);
    const result = parseMatsuAssembly(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((r) => ({ seat: r.seat, holder: r.holder?.full }))).toEqual([
      { seat: 'District 1', holder: 'Hannah Cole' },
      { seat: 'District 2', holder: 'Victor Alvarez' },
    ]);
  });

  it('rejects duplicate districts or empty HTML', () => {
    const dup = assemblyHtml([
      { district: 1, name: 'Hannah Cole' },
      { district: 1, name: 'Morgan Reed' },
    ]);
    expect(parseMatsuAssembly(dup, DAY).kind).toBe('format');
    expect(parseMatsuAssembly('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(assemblyHtml([{ district: 1, name: 'Hannah Cole' }]));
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
    const result = await readMatsuAssembly(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(AK_MATSU_ASSEMBLY.key);
    expect(result.rows).toHaveLength(1);
    expect(AK_MATSU_ASSEMBLY_URL).toContain('matsu.gov');
  });
});
