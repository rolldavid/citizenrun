import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_JERSEYCITY_COUNCIL,
  NJ_JERSEYCITY_COUNCIL_URL,
  parseJerseyCityCouncil,
  readJerseyCityCouncil,
} from './nj-jerseycity-council.ts';

const DAY = '2026-12-22';

function councilHtml(labels: ReadonlyArray<string>): string {
  const items = labels
    .map(
      (label) =>
        `<li class="rmItem"><a class="rmLink" href="/cityhall/CityCouncil/member"><span class="rmText">${label}</span></a></li>`,
    )
    .join('');
  return `<!doctype html><html><body><ul class="rmLevel2">${items}</ul></body></html>`;
}

describe('Jersey City Council adapter', () => {
  it('parses ward and at-large council members with leadership roles', () => {
    const html = councilHtml([
      'Council Meeting Schedule',
      'Council President, Hannah Cole, Ward A',
      'Victor Alvarez Jr., Ward B',
      'Morgan Reed, Council At-Large',
      'Clara Brooks, City Council At-Large',
      'Vacant Seat, Ward C',
    ]);
    const result = parseJerseyCityCouncil(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(4);
    expect(
      result.rows.map((r) => ({ seat: r.seat, role: r.role, holder: r.holder?.full })),
    ).toEqual([
      { seat: 'Ward A', role: 'President', holder: 'Hannah Cole' },
      { seat: 'Ward B', role: null, holder: 'Victor Alvarez Jr.' },
      { seat: 'At-Large', role: null, holder: 'Morgan Reed' },
      { seat: 'At-Large', role: null, holder: 'Clara Brooks' },
    ]);
  });

  it('rejects duplicate wards or empty HTML', () => {
    const dup = councilHtml(['Hannah Cole, Ward A', 'Morgan Reed, Ward A']);
    expect(parseJerseyCityCouncil(dup, DAY).kind).toBe('format');
    expect(parseJerseyCityCouncil('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(councilHtml(['Council President, Hannah Cole, Ward A']));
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
    const result = await readJerseyCityCouncil(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(NJ_JERSEYCITY_COUNCIL.key);
    expect(result.rows).toHaveLength(1);
    expect(NJ_JERSEYCITY_COUNCIL_URL).toContain('jerseycitynj.gov');
  });
});
