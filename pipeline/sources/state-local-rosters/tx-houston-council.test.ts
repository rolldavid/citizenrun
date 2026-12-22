import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_HOUSTON_COUNCIL,
  TX_HOUSTON_COUNCIL_URL,
  parseHoustonCouncilHtml,
  readHoustonCouncil,
  titleCaseHoustonName,
  txHoustonCouncilTitle,
} from './tx-houston-council.ts';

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

describe('Houston City Council adapter', () => {
  it('maps seats to exact canonical Houston municipal template titles', () => {
    expect(txHoustonCouncilTitle('Houston', 'City Council Member', 'District A')).toBe(
      'Houston City Council Member, District A',
    );
    expect(txHoustonCouncilTitle('Houston', 'City Council Member', 'At-Large Position 3')).toBe(
      'Houston City Council Member, At-Large Position 3',
    );
    expect(txHoustonCouncilTitle('Dallas', 'City Council Member', 'District A')).toBeNull();
    expect(txHoustonCouncilTitle('Houston', 'City Council Member', 'District Z')).toBeNull();
  });

  it('title-cases ALL-CAPS names while preserving hyphenated surnames and initials', () => {
    expect(titleCaseHoustonName('JORDAN D. MERCER-VANCE')).toBe('Jordan D. Mercer-Vance');
    expect(titleCaseHoustonName('CASEY QUINN III')).toBe('Casey Quinn III');
  });

  it('parses district and at-large seats, term dates, and leadership roles while dropping contact PII', () => {
    const html = `
      <html><body><main>
        <p>Sixteen Council Members, along with the Mayor and City Controller, are elected every four years.
        Below are your Council Members for January 2, 2024 to January 2, 2028.
        Mayor Pro-Tem is Casey Quinn-Reyes. Vice Mayor Pro-Tem is Jordan Mercer.</p>
        <div class="coh-wysiwyg">
          <h2>District A</h2>
          <p><strong>JORDAN MERCER</strong></p>
          <p>832.555.0101<br><a href="mailto:districta@example.gov">districta@example.gov</a></p>
        </div>
        <div class="coh-wysiwyg">
          <h2>District K</h2>
          <p><strong>CASEY QUINN-REYES</strong></p>
          <p>832.555.0102<br><a href="mailto:districtk@example.gov">districtk@example.gov</a></p>
        </div>
        <div class="coh-wysiwyg">
          <h2>At-Large Position 1</h2>
          <p><strong>MORGAN T. VANCE</strong></p>
          <p>832.555.0103<br><a href="mailto:atlarge1@example.gov">atlarge1@example.gov</a></p>
        </div>
        <div class="coh-wysiwyg">
          <h2>At-Large Position 2</h2>
          <p><strong>VACANT</strong></p>
          <p>832.555.0104</p>
        </div>
      </main></body></html>
    `;
    const parsed = parseHoustonCouncilHtml(
      html,
      { sourceUrl: TX_HOUSTON_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual(['At-Large Position 2 | VACANT']);
    expect(
      parsed?.rows.map((r) => [
        r.seat,
        r.holder?.full,
        r.role,
        r.termStart,
        r.termEnd,
        r.termYears,
      ]),
    ).toEqual([
      ['At-Large Position 1', 'Morgan T. Vance', null, '2024-01-02', '2028-01-02', 4],
      ['District A', 'Jordan Mercer', 'Vice Mayor Pro-Tem', '2024-01-02', '2028-01-02', 4],
      ['District K', 'Casey Quinn-Reyes', 'Mayor Pro-Tem', '2024-01-02', '2028-01-02', 4],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('@');
    }
  });

  it('fails closed when fewer than all 16 seats are present', async () => {
    const html = `<main><div class="coh-wysiwyg"><h2>District A</h2><p><strong>JORDAN MERCER</strong></p></div></main>`;
    const ctx = mockContext({ [TX_HOUSTON_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readHoustonCouncil(ctx)).toEqual({
      kind: 'format',
      directory: TX_HOUSTON_COUNCIL.key,
      url: TX_HOUSTON_COUNCIL_URL,
    });
  });
});
