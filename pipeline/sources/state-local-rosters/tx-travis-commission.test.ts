import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TX_TRAVIS_COMMISSION,
  TX_TRAVIS_COMMISSION_URL,
  parseTravisCommission,
  readTravisCommission,
} from './tx-travis-commission.ts';

const DAY = '2026-12-22';

function travisHtml(links: ReadonlyArray<{ href: string; label: string }>): string {
  const items = links.map((l) => `<li><a href="${l.href}">${l.label}</a></li>`).join('');
  return `<!doctype html><html><body><ul class="menu">${items}</ul></body></html>`;
}

describe('Travis County Commissioners Court adapter', () => {
  it('parses county judge and precinct commissioners', () => {
    const html = travisHtml([
      { href: '/commissioners-court/county-judge', label: 'County Judge - Hannah Cole' },
      { href: '/commissioners-court/precinct-1', label: 'Precinct One - Victor Alvarez' },
      { href: '/commissioners-court/precinct-2', label: 'Precinct Two - Morgan Reed' },
      { href: '/commissioners-court/precinct-3', label: 'Precinct Three - Vacant Seat' },
    ]);
    const result = parseTravisCommission(html, DAY);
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
      { officeTitle: 'County Commissioner', seat: 'Precinct 1', holder: 'Victor Alvarez' },
      { officeTitle: 'County Commissioner', seat: 'Precinct 2', holder: 'Morgan Reed' },
    ]);
  });

  it('rejects duplicate names or empty HTML', () => {
    const dup = travisHtml([
      { href: '/commissioners-court/precinct-1', label: 'Precinct One - Hannah Cole' },
      { href: '/commissioners-court/precinct-2', label: 'Precinct Two - Hannah Cole' },
    ]);
    expect(parseTravisCommission(dup, DAY).kind).toBe('format');
    expect(parseTravisCommission('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('reads via fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [TX_TRAVIS_COMMISSION_URL]: {
        body: travisHtml([
          { href: '/commissioners-court/county-judge', label: 'County Judge - Hannah Cole' },
        ]),
        contentType: 'text/html; charset=utf-8',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readTravisCommission(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(TX_TRAVIS_COMMISSION.key);
    expect(result.rows).toHaveLength(1);
  });
});
