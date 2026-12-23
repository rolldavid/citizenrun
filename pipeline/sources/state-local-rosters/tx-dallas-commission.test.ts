import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TX_DALLAS_COMMISSION,
  TX_DALLAS_COMMISSION_URL,
  parseDallasCommission,
  readDallasCommission,
} from './tx-dallas-commission.ts';

const DAY = '2026-12-22';

function dallasHtml(links: ReadonlyArray<{ href: string; label: string }>): string {
  const items = links.map((l) => `<li><a href="${l.href}">${l.label}</a></li>`).join('');
  return `<!doctype html><html><body><ul>${items}</ul></body></html>`;
}

describe('Dallas County Commissioners Court adapter', () => {
  it('parses county judge and district commissioners while ignoring generic nav and staff', () => {
    const html = dallasHtml([
      { href: '/government/comcrt/district1/', label: 'Commissioner District 1' },
      { href: '/government/comcrt/cole/', label: 'Judge Hannah Cole' },
      { href: '/government/comcrt/district1/', label: 'Dr. Clara Brooks' },
      { href: '/government/comcrt/district2/', label: 'Victor Alvarez' },
      { href: '/government/comcrt/district3/', label: 'Vacant Seat' },
      { href: '/government/county-administrator/', label: 'County Administrator' },
    ]);
    const result = parseDallasCommission(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(1);
    expect(result.rows).toHaveLength(3);
    expect(
      result.rows.map((r) => ({
        officeTitle: r.officeTitle,
        seat: r.seat,
        holder: r.holder?.full,
      })),
    ).toEqual([
      { officeTitle: 'County Judge', seat: null, holder: 'Hannah Cole' },
      { officeTitle: 'County Commissioner', seat: 'District 1', holder: 'Clara Brooks' },
      { officeTitle: 'County Commissioner', seat: 'District 2', holder: 'Victor Alvarez' },
    ]);
  });

  it('rejects duplicate names or empty HTML', () => {
    const dup = dallasHtml([
      { href: '/government/comcrt/district1/', label: 'Hannah Cole' },
      { href: '/government/comcrt/district2/', label: 'Hannah Cole' },
    ]);
    expect(parseDallasCommission(dup, DAY).kind).toBe('format');
    expect(parseDallasCommission('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('streams via fetcher without caching', async () => {
    const bucket = createMemoryBucket();
    const bytes = Buffer.from(
      dallasHtml([{ href: '/government/comcrt/cole/', label: 'Judge Hannah Cole' }]),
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
    const result = await readDallasCommission(ctx);
    expect(bucket.keys()).toEqual([]);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(TX_DALLAS_COMMISSION.key);
    expect(result.rows).toHaveLength(1);
    expect(TX_DALLAS_COMMISSION_URL).toContain('dallascounty.org');
  });
});
