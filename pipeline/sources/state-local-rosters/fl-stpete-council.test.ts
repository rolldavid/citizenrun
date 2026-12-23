import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_STPETE_COUNCIL,
  FL_STPETE_COUNCIL_URL,
  parseStPeteCouncilHtml,
  readStPeteCouncil,
} from './fl-stpete-council.ts';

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

describe('St. Petersburg City Council adapter', () => {
  it('parses District 1-8 links, deduplicates repeated menu items, and skips vacant seats', () => {
    const html = `
      <html><body>
        <ul>
          <li><a href="https://www.stpete.org/government/mayor___city_council/city_council/district_1.php">District 1: Jordan K. Mercer</a></li>
          <li><a href="https://www.stpete.org/government/mayor___city_council/city_council/district_1.php">Learn More District 1 Jordan K. Mercer</a></li>
          <li><a href="https://www.stpete.org/government/mayor___city_council/city_council/district_7.php">District 7: Casey Vance Jr.</a></li>
          <li><a href="https://www.stpete.org/government/mayor___city_council/city_council/district_8.php">District 8: Vacant</a></li>
        </ul>
      </body></html>
    `;

    const parsed = parseStPeteCouncilHtml(
      html,
      { sourceUrl: FL_STPETE_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.selection])).toEqual([
      ['St. Petersburg', 'District 1', 'Jordan K. Mercer', 'elected'],
      ['St. Petersburg', 'District 7', 'Casey Vance Jr.', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['District 8 | Vacant']);
  });

  it('fails closed when the page does not contain all 8 districts', async () => {
    const html = `<a href="https://www.stpete.org/government/mayor___city_council/city_council/district_1.php">District 1: Jordan K. Mercer</a>`;
    const ctx = mockContext({ [FL_STPETE_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readStPeteCouncil(ctx)).toEqual({
      kind: 'format',
      directory: FL_STPETE_COUNCIL.key,
      url: FL_STPETE_COUNCIL_URL,
    });
  });
});
