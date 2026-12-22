import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_TAMPA_COUNCIL,
  FL_TAMPA_COUNCIL_URL,
  parseTampaCouncilHtml,
  readTampaCouncil,
} from './fl-tampa-council.ts';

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

describe('Tampa City Council adapter', () => {
  it('parses At-Large (Districts 1-3) and single-member (Districts 4-7) cards with Chairman role', () => {
    const html = `
      <html><body>
        <div class="card-text">
          <p>Jordan K. Mercer<br>City Council Chairman<br><strong>District 1 At-Large</strong><br><a href="/bio">Biography</a></p>
        </div>
        <div class="card-text">
          <p>Casey R. Vance<br><strong>District 4</strong><br><a href="/bio">Biography</a></p>
        </div>
        <div class="card-text">
          <p>Vacant<br><strong>District 5</strong><br><a href="/bio">Biography</a></p>
        </div>
      </body></html>
    `;

    const parsed = parseTampaCouncilHtml(
      html,
      { sourceUrl: FL_TAMPA_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role, r.quote])).toEqual([
      [
        'At-Large',
        'Jordan K. Mercer',
        'City Council Chairman',
        'Jordan K. Mercer | City Council Chairman | District 1 At-Large',
      ],
      ['District 4', 'Casey R. Vance', null, 'Casey R. Vance | District 4'],
    ]);
    expect(parsed?.unread).toEqual(['District 5 | Vacant']);
  });

  it('fails closed when the page does not contain all 7 districts', async () => {
    const html = `<div class="card-text"><p>Jordan K. Mercer<br><strong>District 1 At-Large</strong></p></div>`;
    const ctx = mockContext({ [FL_TAMPA_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readTampaCouncil(ctx)).toEqual({
      kind: 'format',
      directory: FL_TAMPA_COUNCIL.key,
      url: FL_TAMPA_COUNCIL_URL,
    });
  });
});
