import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NH_CONCORD_COUNCIL,
  NH_CONCORD_COUNCIL_URL,
  parseNhConcordCouncilHtml,
  readNhConcordCouncil,
} from './nh-concord-council.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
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

describe('Concord, NH Mayor and City Council adapter', () => {
  it('parses Mayor, Ward Councilors, and At-Large Councilors while skipping vacant rows', () => {
    const html = `
      <h2>Members</h2>
      <h3>Mayor</h3>
      <ul><li><a href="/directory.aspx?EID=1">Jordan K. Mercer</a></li></ul>
      <h3>Ward Councilors</h3>
      <ul>
        <li><a href="/directory.aspx?EID=2">Casey R. Vance</a>, Ward One</li>
        <li><a href="/directory.aspx?EID=3">Vacant</a>, Ward Two</li>
      </ul>
      <h3>At-Large Councilors</h3>
      <ul>
        <li><a href="/directory.aspx?EID=4">Morgan T. Ellis</a></li>
      </ul>
    `;
    const parsed = parseNhConcordCouncilHtml(
      html,
      { sourceUrl: NH_CONCORD_COUNCIL_URL, readOn: '2026-12-23' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['City Councilor', 'At-Large', 'Morgan T. Ellis'],
      ['City Councilor', 'Ward 1', 'Casey R. Vance'],
      ['Mayor', null, 'Jordan K. Mercer'],
    ]);
    expect(parsed?.unread).toEqual(['Ward 2 | Vacant, Ward Two']);
  });

  it('fails closed when fewer than the minimum expected officials are present', async () => {
    const html = `<h3>Mayor</h3><ul><li>Jordan K. Mercer</li></ul>`;
    const ctx = mockContext({ [NH_CONCORD_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readNhConcordCouncil(ctx)).toEqual({
      kind: 'format',
      directory: NH_CONCORD_COUNCIL.key,
      url: NH_CONCORD_COUNCIL_URL,
    });
  });
});
