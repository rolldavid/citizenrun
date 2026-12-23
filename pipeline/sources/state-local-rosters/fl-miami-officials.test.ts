import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_MIAMI_OFFICIALS,
  FL_MIAMI_OFFICIALS_URL,
  parseMiamiOfficialsHtml,
  readMiamiOfficials,
} from './fl-miami-officials.ts';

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

describe('Miami elected city officials adapter', () => {
  it('parses Mayor and District 1-5 Commissioners including nicknames while skipping City Attorney', () => {
    const html = `
      <a href="/mayor">Mayor Jordan Mercer</a>
      <a href="/d1">District 1 Commissioner Casey Angel Vance</a>
      <a href="/d4">District 4 Commissioner Morgan "Rafa" Ellis</a>
      <a href="/attorney">City Attorney Taylor Quinn</a>
    `;
    const parsed = parseMiamiOfficialsHtml(
      html,
      { sourceUrl: FL_MIAMI_OFFICIALS_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['City Commissioner', 'District 1', 'Casey Angel Vance'],
      ['City Commissioner', 'District 4', 'Morgan "Rafa" Ellis'],
      ['Mayor', null, 'Jordan Mercer'],
    ]);
  });

  it('fails closed when fewer than all 6 Miami elected seats are present', async () => {
    const html = `<a href="/mayor">Mayor Jordan Mercer</a>`;
    const ctx = mockContext({ [FL_MIAMI_OFFICIALS_URL]: { status: 200, body: html } });
    expect(await readMiamiOfficials(ctx)).toEqual({
      kind: 'format',
      directory: FL_MIAMI_OFFICIALS.key,
      url: FL_MIAMI_OFFICIALS_URL,
    });
  });
});
