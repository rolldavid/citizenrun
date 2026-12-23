import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_SAN_ANTONIO_COUNCIL,
  TX_SAN_ANTONIO_COUNCIL_URL,
  parseSanAntonioCouncilHtml,
  readSanAntonioCouncil,
  txSanAntonioCouncilTitle,
} from './tx-san-antonio-council.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('San Antonio Mayor & City Council adapter', () => {
  it('maps Mayor and District 1-10 rows to canonical TX municipal titles', () => {
    expect(txSanAntonioCouncilTitle('San Antonio', 'Mayor', null)).toBe('Mayor of San Antonio');
    expect(txSanAntonioCouncilTitle('San Antonio', 'City Council Member', 'District 1')).toBe(
      'San Antonio City Council Member, District 1',
    );
    expect(txSanAntonioCouncilTitle('San Antonio', 'City Council Member', 'District 10')).toBe(
      'San Antonio City Council Member, District 10',
    );
    expect(
      txSanAntonioCouncilTitle('San Antonio', 'City Council Member', 'District 11'),
    ).toBeNull();
  });

  it('parses Mayor and District Biography links, deduplicates repeated nav menus, and skips vacant seats', () => {
    const html = `
      <html><body>
        <nav>
          <a href="https://www.sa.gov/Directory/Departments/Mayor-Council/Mayor/Biography">Jordan K. Mercer</a>
          <a href="https://www.sa.gov/Directory/Departments/Mayor-Council/Mayor/Staff">Staff Directory</a>
          <a href="https://www.sa.gov/Directory/Departments/Mayor-Council/City-Council/D1/Biography">Casey R. Vance</a>
          <a href="https://www.sa.gov/Directory/Departments/Mayor-Council/City-Council/D1/Biography">Casey R. Vance</a>
          <a href="https://www.sa.gov/Directory/Departments/Mayor-Council/City-Council/D2/Biography">Vacant</a>
        </nav>
      </body></html>
    `;

    const parsed = parseSanAntonioCouncilHtml(
      html,
      { sourceUrl: TX_SAN_ANTONIO_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.officeTitle, r.bodyName, r.seat, r.holder?.full, r.selection]),
    ).toEqual([
      ['Mayor', null, null, 'Jordan K. Mercer', 'elected'],
      ['City Council Member', 'City Council', 'District 1', 'Casey R. Vance', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['District 2 | Vacant']);
  });

  it('fails closed when the page does not contain all 11 seats', async () => {
    const html = `<a href="https://www.sa.gov/Directory/Departments/Mayor-Council/Mayor/Biography">Jordan K. Mercer</a>`;
    const ctx = mockContext({ [TX_SAN_ANTONIO_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readSanAntonioCouncil(ctx)).toEqual({
      kind: 'format',
      directory: TX_SAN_ANTONIO_COUNCIL.key,
      url: TX_SAN_ANTONIO_COUNCIL_URL,
    });
  });
});
