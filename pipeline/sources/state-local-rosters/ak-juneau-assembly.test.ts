import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AK_JUNEAU_ASSEMBLY,
  AK_JUNEAU_ASSEMBLY_URL,
  parseJuneauAssembly,
  readJuneauAssembly,
} from './ak-juneau-assembly.ts';

const DAY = '2026-12-22';

function juneauHtml(): string {
  return `<!doctype html><html><body>
    <h2>Mayor</h2>
    <div><h3>Hannah Cole</h3><p>155 Civic Way</p><h3><a href="/bio">Biography</a></h3><div>(907) 555-0100<br><b>Term: 10/2024 - 10/2027</b></div></div>
    <h2>Areawide Assembly Members</h2>
    <div><h3>Victor Alvarez</h3><h3>Biography</h3><div><b>Term: 10/2025 - 10/2028</b></div></div>
    <h2>District 1 Assembly Members</h2>
    <div><h3>Morgan Reed</h3><h3>Biography</h3><div><b>Term: 10/2026 - 10/2029</b></div></div>
    <div><h3>Vacant Seat</h3><h3>Biography</h3></div>
    <h2>District 2 Assembly Members</h2>
    <div><h3>Clara Brooks</h3><h3>Biography</h3><div><b>Term: 10/2024 - 10/2027</b></div></div>
    <h3>Printable Assemblymember Contact List (2026-2027)</h3>
    <h3>Assembly Committee &amp; Liaison List (2026-2027)</h3>
  </body></html>`;
}

describe('Juneau Assembly adapter', () => {
  it('parses mayor and assembly sections with term dates and drops contact lines', () => {
    const result = parseJuneauAssembly(juneauHtml(), DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(4);
    expect(
      result.rows.map((r) => ({
        officeTitle: r.officeTitle,
        seat: r.seat,
        holder: r.holder?.full,
        termStart: r.termStart,
        termEnd: r.termEnd,
      })),
    ).toEqual([
      {
        officeTitle: 'Mayor',
        seat: null,
        holder: 'Hannah Cole',
        termStart: '2024-10',
        termEnd: '2027-10',
      },
      {
        officeTitle: 'Assembly Member',
        seat: 'Areawide',
        holder: 'Victor Alvarez',
        termStart: '2025-10',
        termEnd: '2028-10',
      },
      {
        officeTitle: 'Assembly Member',
        seat: 'District 1',
        holder: 'Morgan Reed',
        termStart: '2026-10',
        termEnd: '2029-10',
      },
      {
        officeTitle: 'Assembly Member',
        seat: 'District 2',
        holder: 'Clara Brooks',
        termStart: '2024-10',
        termEnd: '2027-10',
      },
    ]);
  });

  it('rejects empty HTML', () => {
    expect(parseJuneauAssembly('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(juneauHtml());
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
    const result = await readJuneauAssembly(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(AK_JUNEAU_ASSEMBLY.key);
    expect(result.rows).toHaveLength(4);
    expect(AK_JUNEAU_ASSEMBLY_URL).toContain('juneau.org');
  });
});
