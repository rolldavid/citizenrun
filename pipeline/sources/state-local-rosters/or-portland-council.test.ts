import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OR_PORTLAND_COUNCIL,
  OR_PORTLAND_COUNCIL_URL,
  parsePortlandCouncilHtml,
  readPortlandCouncil,
} from './or-portland-council.ts';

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

describe('Portland City Council adapter', () => {
  it('parses district councilors with hyphenated surnames while dropping staff and email lines', () => {
    const html = `
      <html><body><main>
        <p>General media questions: Staff Person, PIO staff@example.gov</p>
        <p>District 1</p>
        <p>Councilor Alex Mercer - Councilor.Mercer@example.gov<br>Riley Staff, Chief of Staff: riley@example.gov</p>
        <p>District 2</p>
        <p>Councilor Jordan Quinn-Reyes - Councilor.Quinn-Reyes@example.gov<br>Drew Staff, Policy Advisor: drew@example.gov</p>
      </main></body></html>
    `;
    const parsed = parsePortlandCouncilHtml(
      html,
      { sourceUrl: OR_PORTLAND_COUNCIL_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.seat, r.selection])).toEqual([
      ['Alex Mercer', 'District 1', 'elected'],
      ['Jordan Quinn-Reyes', 'District 2', 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Staff');
    }
  });

  it('fails closed when fewer than all 12 councilors are present', async () => {
    const html = '<main><p>District 1</p><p>Councilor Alex Mercer - mercer@example.gov</p></main>';
    expect(await readPortlandCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: OR_PORTLAND_COUNCIL.key,
      url: OR_PORTLAND_COUNCIL_URL,
    });
  });
});
