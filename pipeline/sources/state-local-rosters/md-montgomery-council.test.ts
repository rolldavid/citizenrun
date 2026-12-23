import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MD_MONTGOMERY_COUNCIL,
  MD_MONTGOMERY_COUNCIL_URL,
  parseMontgomeryCouncilHtml,
  readMontgomeryCouncil,
} from './md-montgomery-council.ts';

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

describe('Montgomery County Council adapter', () => {
  it('parses district, leadership, and at-large councilmember cards cleanly', () => {
    const html = `
      <div><h2>Jordan Mercer, President</h2><h3>District 2</h3><p>Email | 555-0100</p></div>
      <div><h2>Casey Vance, Vice President</h2><h3>District 7</h3></div>
      <div><h2>Morgan Fani- González</h2><h3>District 6</h3></div>
      <div><h2>Taylor Quinn-Reyes</h2><h3>At - Large</h3></div>
    `;
    const parsed = parseMontgomeryCouncilHtml(
      html,
      { sourceUrl: MD_MONTGOMERY_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.seat, r.role, r.holder?.full])).toEqual([
      ['At-Large', null, 'Taylor Quinn-Reyes'],
      ['District 2', 'President', 'Jordan Mercer'],
      ['District 6', null, 'Morgan Fani-González'],
      ['District 7', 'Vice President', 'Casey Vance'],
    ]);
  });

  it('fails closed when fewer than all 11 council seats are present', async () => {
    const html = `<h2>Jordan Mercer</h2><h3>District 1</h3>`;
    const ctx = mockContext({ [MD_MONTGOMERY_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readMontgomeryCouncil(ctx)).toEqual({
      kind: 'format',
      directory: MD_MONTGOMERY_COUNCIL.key,
      url: MD_MONTGOMERY_COUNCIL_URL,
    });
  });
});
