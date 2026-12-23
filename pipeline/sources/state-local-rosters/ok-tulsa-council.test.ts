import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OK_TULSA_COUNCIL,
  OK_TULSA_COUNCIL_URL,
  parseTulsaCouncilHtml,
  readTulsaCouncil,
} from './ok-tulsa-council.ts';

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

describe('Tulsa City Council adapter', () => {
  it('parses paired name and district paragraphs including generational suffixes', () => {
    const html = `
      <div><p>Jordan Mercer-Quinn</p><p>District 1</p><p>Learn More</p></div>
      <div><p>Casey Vance, Jr.&nbsp;</p><p>District 8</p></div>
      <div><p>Morgan Ellis</p><p>District 9</p></div>
    `;
    const parsed = parseTulsaCouncilHtml(
      html,
      { sourceUrl: OK_TULSA_COUNCIL_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Jordan Mercer-Quinn'],
      ['District 8', 'Casey Vance, Jr.'],
      ['District 9', 'Morgan Ellis'],
    ]);
  });

  it('fails closed when fewer than all 9 Tulsa districts are present', async () => {
    const html = `<p>Jordan Mercer</p><p>District 1</p>`;
    const ctx = mockContext({ [OK_TULSA_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readTulsaCouncil(ctx)).toEqual({
      kind: 'format',
      directory: OK_TULSA_COUNCIL.key,
      url: OK_TULSA_COUNCIL_URL,
    });
  });
});
