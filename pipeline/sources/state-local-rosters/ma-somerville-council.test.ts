import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MA_SOMERVILLE_COUNCIL,
  MA_SOMERVILLE_COUNCIL_URL,
  parseMaSomervilleCouncilHtml,
  readMaSomervilleCouncil,
} from './ma-somerville-council.ts';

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

describe('Somerville, MA City Council adapter', () => {
  it('parses At-Large and Ward Councilors with leadership roles and skips vacant entries', () => {
    const html = `
      <table class="table">
        <tbody>
          <tr><td><h4>Councilor</h4></td><td><h4>Position</h4></td></tr>
          <tr><td><a href="/c1">Jordan K. Mercer</a>, <em>Vice President</em></td><td>City Councilor At Large</td></tr>
          <tr><td><a href="/w1">Casey R. Vance</a>, <em>President</em></td><td>Ward One City Councilor</td></tr>
          <tr><td>Vacant</td><td>Ward Two City Councilor</td></tr>
        </tbody>
      </table>
    `;
    const parsed = parseMaSomervilleCouncilHtml(
      html,
      { sourceUrl: MA_SOMERVILLE_COUNCIL_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role, r.selection])).toEqual([
      ['At-Large', 'Jordan K. Mercer', 'Vice President', 'elected'],
      ['Ward 1', 'Casey R. Vance', 'President', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Ward 2 | Vacant']);
  });

  it('fails closed when fewer than the minimum expected seats parse', async () => {
    const html = `<table><tr><td>Jordan K. Mercer</td><td>City Councilor At Large</td></tr></table>`;
    const ctx = mockContext({ [MA_SOMERVILLE_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readMaSomervilleCouncil(ctx)).toEqual({
      kind: 'format',
      directory: MA_SOMERVILLE_COUNCIL.key,
      url: MA_SOMERVILLE_COUNCIL_URL,
    });
  });
});
