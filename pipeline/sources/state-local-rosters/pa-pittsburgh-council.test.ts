import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  PA_PITTSBURGH_COUNCIL,
  PA_PITTSBURGH_COUNCIL_URL,
  parsePittsburghCouncilHtml,
  readPittsburghCouncil,
} from './pa-pittsburgh-council.ts';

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

describe('Pittsburgh City Council adapter', () => {
  it('parses district councilmember cards cleanly while ignoring contact blocks', () => {
    const html = `
      <article>
        <header><a href="/d1"><h2 class="list-item-title">Jordan Mercer, District 1</h2></a></header>
        <ul class="elected-official-details-stack"><li>(555) 010-1001</li><li>d1@example.invalid</li></ul>
      </article>
      <article>
        <header><a href="/d6"><h2 class="list-item-title">C. Morgan Vance, District 6</h2></a></header>
      </article>
      <article>
        <header><a href="/d9"><h2 class="list-item-title">Taylor Quinn-Reyes, District 9</h2></a></header>
      </article>
    `;
    const parsed = parsePittsburghCouncilHtml(
      html,
      { sourceUrl: PA_PITTSBURGH_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Jordan Mercer'],
      ['District 6', 'C. Morgan Vance'],
      ['District 9', 'Taylor Quinn-Reyes'],
    ]);
  });

  it('fails closed when fewer than all 9 Pittsburgh council districts are present', async () => {
    const html = `<h2 class="list-item-title">Jordan Mercer, District 1</h2>`;
    const ctx = mockContext({ [PA_PITTSBURGH_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readPittsburghCouncil(ctx)).toEqual({
      kind: 'format',
      directory: PA_PITTSBURGH_COUNCIL.key,
      url: PA_PITTSBURGH_COUNCIL_URL,
    });
  });
});
