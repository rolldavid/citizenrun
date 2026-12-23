import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_KING_COUNCIL,
  WA_KING_COUNCIL_URL,
  parseWaKingCouncilHtml,
  readWaKingCouncil,
} from './wa-king-council.ts';

function mockContext(body: string): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: 'mock:wa-king',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('King County Washington Council adapter', () => {
  it('parses district blocks with exact ISO term dates and strips phones and emails', () => {
    const html = `
      <div>
        <p><a class="btn-rte" href="/d1">Jordan Mercer</a></p>
        <h3>District 1</h3>
        <p><a href="tel:206-555-0101">206-555-0101</a><br/><a href="mailto:mercer@example.gov">mercer@example.gov</a></p>
        <p>Current term:<br/>Jan. 1, 2025 through Dec. 31, 2028</p>
        <p><a class="btn-rte" href="/d2">Taylor Brooks</a></p>
        <h3>District 2</h3>
        <p>Current term: January 1, 2024 through December 31, 2027</p>
      </div>
    `;
    const parsed = parseWaKingCouncilHtml(
      html,
      { sourceUrl: WA_KING_COUNCIL_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.termStart, r.termEnd]),
    ).toEqual([
      ['King County', 'District 1', 'Jordan Mercer', '2025-01-01', '2028-12-31'],
      ['King County', 'District 2', 'Taylor Brooks', '2024-01-01', '2027-12-31'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
    }
  });

  it('fails closed when fewer than minimum expected districts are returned', async () => {
    const html = `<p><a href="/d1">Jordan Mercer</a></p><h3>District 1</h3>`;
    const res = await readWaKingCouncil(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: WA_KING_COUNCIL.key,
      url: WA_KING_COUNCIL_URL,
    });
  });
});
