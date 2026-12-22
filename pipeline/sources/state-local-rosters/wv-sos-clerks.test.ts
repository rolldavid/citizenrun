import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WV_CLERKS_URL,
  WV_SOS_CLERKS,
  parseWvCountyClerksHtml,
  readWvCountyClerks,
  wvSosClerkTitle,
} from './wv-sos-clerks.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-21',
    now: new Date('2026-12-21T12:00:00.000Z'),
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

describe('West Virginia Secretary of State county clerks adapter', () => {
  it('maps county clerk titles to the canonical West Virginia county template title', () => {
    expect(wvSosClerkTitle('Barbour County', 'County Clerk')).toBe('Barbour County Clerk');
    expect(wvSosClerkTitle('McDowell County', 'County Clerk')).toBe('McDowell County Clerk');
    expect(wvSosClerkTitle('Barbour County', 'Sheriff')).toBeNull();
  });

  it('parses County and Clerk columns, excludes appointed Elections Clerk entries, and drops PII', () => {
    const html = `
      <html><body>
        <table>
          <tr><th>County</th><th>Clerk</th><th>Address</th><th>Phone</th><th>Fax</th><th>Email</th></tr>
          <tr><td>Barbour</td><td>Alex Mercer</td><td>100 Main St, Philippi, WV 26416</td><td>(304) 555-0100</td><td>(304) 555-0101</td><td>barbour@example.gov</td></tr>
          <tr><td>Berkeley</td><td>Jordan J. "Jay" Vance</td><td>200 Court St, Martinsburg, WV 25401</td><td>(304) 555-0102</td><td>(304) 555-0103</td><td>berkeley@example.gov</td></tr>
          <tr><td>Braxton</td><td>Morgan (Ellis) Reyes</td><td>300 Main St, Sutton, WV 26601</td><td>(304) 555-0104</td><td>(304) 555-0105</td><td>braxton@example.gov</td></tr>
          <tr><td>Ohio</td><td>Taylor Quinn, Elections Clerk</td><td>400 Main St, Wheeling, WV 26003</td><td>(304) 555-0106</td><td>(304) 555-0107</td><td>ohio@example.gov</td></tr>
        </table>
      </body></html>
    `;
    const parsed = parseWvCountyClerksHtml(
      html,
      { sourceUrl: WV_CLERKS_URL, readOn: '2026-12-21' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Barbour County', 'County Clerk', 'Alex Mercer', 'elected'],
      ['Berkeley County', 'County Clerk', 'Jordan J. "Jay" Vance', 'elected'],
      ['Braxton County', 'County Clerk', 'Morgan (Ellis) Reyes', 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Main St');
    }
  });

  it('fails closed when the directory table does not have all 55 counties', async () => {
    const html = `
      <table>
        <tr><th>County</th><th>Clerk</th></tr>
        <tr><td>Barbour</td><td>Alex Mercer</td></tr>
      </table>
    `;
    const ctx = mockContext({ [WV_CLERKS_URL]: { status: 200, body: html } });
    expect(await readWvCountyClerks(ctx)).toEqual({
      kind: 'format',
      directory: WV_SOS_CLERKS.key,
      url: WV_CLERKS_URL,
    });
  });
});
