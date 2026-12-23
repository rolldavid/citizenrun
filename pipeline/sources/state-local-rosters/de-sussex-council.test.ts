import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  DE_SUSSEX_COUNCIL,
  DE_SUSSEX_COUNCIL_URL,
  parseSussexCouncilHtml,
  readSussexCouncil,
} from './de-sussex-council.ts';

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

describe('Sussex County Council adapter', () => {
  it('parses all five district cards, leadership roles, and drops phone and clerk contact info', () => {
    const html = `
      <html><body>
        <div>
          <h4>Alex Mercer</h4>
          <strong>Council District:</strong> District 1<br>
          <strong>Contact:</strong> (302) 555-0101<br>
        </div>
        <div>
          <h4>Jordan B. Vance - Council President</h4>
          <strong>Council District:</strong> District 4<br>
          <strong>Contact:</strong> (302) 555-0104<br>
        </div>
        <div>
          <h4>Morgan L. Hayes - Council Vice President</h4>
          <strong>Council District:</strong> District 5<br>
          <strong>Contact:</strong> (302) 555-0105<br>
        </div>
        <table><tr><td>Clerk of the Council</td><td>Riley Staff</td></tr></table>
      </body></html>
    `;
    const parsed = parseSussexCouncilHtml(
      html,
      { sourceUrl: DE_SUSSEX_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.role])).toEqual([
      ['Sussex County', 'District 1', 'Alex Mercer', null],
      ['Sussex County', 'District 4', 'Jordan B. Vance', 'Council President'],
      ['Sussex County', 'District 5', 'Morgan L. Hayes', 'Council Vice President'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('Staff');
    }
  });

  it('fails closed when fewer than all 5 districts are present', async () => {
    const html = '<div><h4>Alex Mercer</h4><strong>Council District:</strong> District 1</div>';
    expect(await readSussexCouncil(mockContext(html))).toEqual({
      kind: 'format',
      directory: DE_SUSSEX_COUNCIL.key,
      url: DE_SUSSEX_COUNCIL_URL,
    });
  });
});
