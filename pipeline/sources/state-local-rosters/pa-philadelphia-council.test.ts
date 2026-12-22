import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  PA_PHILADELPHIA_COUNCIL,
  PA_PHILADELPHIA_COUNCIL_URL,
  parsePhiladelphiaCouncilHtml,
  readPhiladelphiaCouncil,
} from './pa-philadelphia-council.ts';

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

describe('Philadelphia City Council adapter', () => {
  it('parses district and at-large front cards while ignoring back-face contact details', () => {
    const html = `
      <html><body>
        <div class="x-card-outer">
          <div class="x-face-outer front"><h4 class="x-face-title">Alex Mercer</h4><p class="x-face-text">DISTRICT 2COUNCIL PRESIDENT</p></div>
          <div class="x-face-outer back"><p>City Hall, Room 494, 215-555-0100</p></div>
        </div>
        <div class="x-card-outer">
          <div class="x-face-outer front"><h4 class="x-face-title">Jordan Vance, Jr.</h4><p class="x-face-text">DISTRICT 4</p></div>
          <div class="x-face-outer back"><p>City Hall, Room 404, 215-555-0101</p></div>
        </div>
        <div class="x-card-outer">
          <div class="x-face-outer front"><h4 class="x-face-title">Morgan Hayes</h4><p class="x-face-text">MAJORITY LEADER</p></div>
        </div>
        <div class="x-card-outer">
          <div class="x-face-outer front"><h4 class="x-face-title">Casey O'Neill</h4><p class="x-face-text"></p></div>
        </div>
      </body></html>
    `;
    const parsed = parsePhiladelphiaCouncilHtml(
      html,
      { sourceUrl: PA_PHILADELPHIA_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.role, r.selection])).toEqual([
      ["Casey O'Neill", 'At-Large', null, 'elected'],
      ['Morgan Hayes', 'At-Large', 'Majority Leader', 'elected'],
      ['Alex Mercer', 'District 2', 'Council President', 'elected'],
      ['Jordan Vance, Jr.', 'District 4', null, 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('Room');
    }
  });

  it('fails closed when fewer than all 17 seats are present', async () => {
    const html =
      '<div class="x-card-outer"><div class="x-face-outer front"><h4 class="x-face-title">Alex Mercer</h4><p class="x-face-text">DISTRICT 1</p></div></div>';
    expect(await readPhiladelphiaCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: PA_PHILADELPHIA_COUNCIL.key,
      url: PA_PHILADELPHIA_COUNCIL_URL,
    });
  });
});
