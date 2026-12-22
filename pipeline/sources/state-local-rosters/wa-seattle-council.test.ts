import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_SEATTLE_COUNCIL,
  WA_SEATTLE_COUNCIL_URL,
  parseSeattleCouncilHtml,
  readSeattleCouncil,
} from './wa-seattle-council.ts';

function mockContext(body: string): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: { getBytes: (k: string) => Promise.resolve(bytesByKey.get(k) ?? null) },
    fetcher: {
      fetch: (req: { url: string }) => {
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(body));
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

describe('Seattle City Council adapter', () => {
  it('parses District 1-7 and Position 8-9 summary list items while ignoring contact cards', () => {
    const html = `
      <html><body>
        <ul>
          <li>District 1: Alex Mercer</li>
          <li>District 7: Jordan Vance</li>
          <li>Position 8: Morgan Quinn Reyes</li>
          <li>Position 9: Taylor Brooks</li>
          <li>(206) 555-0100</li>
          <li>office@example.gov</li>
        </ul>
      </body></html>
    `;
    const parsed = parseSeattleCouncilHtml(
      html,
      { sourceUrl: WA_SEATTLE_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.selection])).toEqual([
      ['District 1', 'Alex Mercer', 'elected'],
      ['District 7', 'Jordan Vance', 'elected'],
      ['Position 8', 'Morgan Quinn Reyes', 'elected'],
      ['Position 9', 'Taylor Brooks', 'elected'],
    ]);
  });

  it('fails closed when fewer than all 9 seats are present', async () => {
    const html = '<ul><li>District 1: Alex Mercer</li></ul>';
    expect(await readSeattleCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: WA_SEATTLE_COUNCIL.key,
      url: WA_SEATTLE_COUNCIL_URL,
    });
  });
});
