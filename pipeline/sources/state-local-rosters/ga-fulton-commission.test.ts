import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  FULTON_COMMISSION_URL,
  GA_FULTON_COMMISSION,
  fultonCommissionOfficeTitle,
  parseFultonCommission,
  readFultonCommission,
} from './ga-fulton-commission.ts';

const DAY = '2026-12-22';

function cardsHtml(cards: ReadonlyArray<{ name: string; position: string }>): string {
  const body = cards
    .map(
      (c) =>
        `<div class="bio-card"><h4 class="bio-card__name">${c.name}</h4><div class="bio-card__position">${c.position}</div></div>`,
    )
    .join('');
  return `<!doctype html><html><body>${body}</body></html>`;
}

describe('Fulton County Board of Commissioners adapter', () => {
  it('parses Chairman and District 1-6 commissioners and strips leading title prefixes', () => {
    const html = cardsHtml([
      { name: 'Arthur Grant', position: 'Chairman' },
      { name: 'Denise Porter', position: 'District 1' },
      { name: 'Vacant Seat', position: 'District 4' },
      { name: 'Vice Chair Camille Brooks', position: 'District 6' },
    ]);
    const result = parseFultonCommission(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(3);
    expect(result.counts.unread).toBe(1);
    expect(
      result.rows.map((r) => ({
        office: r.officeTitle,
        seat: r.seat,
        role: r.role,
        holder: r.holder?.full,
        exact: fultonCommissionOfficeTitle(r.unit.name, r.officeTitle ?? '', r.seat),
      })),
    ).toEqual([
      {
        office: 'Chairman',
        seat: null,
        role: 'Chairman',
        holder: 'Arthur Grant',
        exact: 'Fulton County Board of Commissioners, Chairman',
      },
      {
        office: 'Commissioner',
        seat: 'District 1',
        role: null,
        holder: 'Denise Porter',
        exact: 'Fulton County Board of Commissioners, District 1',
      },
      {
        office: 'Commissioner',
        seat: 'District 6',
        role: 'Vice Chair',
        holder: 'Camille Brooks',
        exact: 'Fulton County Board of Commissioners, District 6',
      },
    ]);
  });

  it('rejects duplicate seats', () => {
    const dup = cardsHtml([
      { name: 'Denise Porter', position: 'District 1' },
      { name: 'Arthur Grant', position: 'District 1' },
    ]);
    expect(parseFultonCommission(dup, DAY).kind).toBe('format');
  });

  it('fetches via fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [FULTON_COMMISSION_URL]: {
        body: cardsHtml([{ name: 'Arthur Grant', position: 'Chairman' }]),
        contentType: 'text/html; charset=utf-8',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readFultonCommission(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(GA_FULTON_COMMISSION.key);
    expect(result.rows).toHaveLength(1);
  });
});
