import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_LONGBEACH_OFFICIALS,
  CA_LONGBEACH_OFFICIALS_URL,
  caLongBeachOfficeTitle,
  parseLongBeachOfficialsHtml,
  readLongBeachOfficials,
} from './ca-longbeach-council.ts';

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

describe('Long Beach elected officials adapter', () => {
  it('parses Mayor, district council members, and citywide elected offices while skipping appointed roles', () => {
    const html = `
      <div class="official-details"><div class="official-title"><h3>Jordan Mercer</h3><h4>Mayor</h4></div></div>
      <div class="official-details"><div class="official-title"><h3>Casey Vance</h3><h4>1st District</h4></div></div>
      <div class="official-details"><div class="official-title"><h3>Dr. Morgan Quinn-Reyes</h3><h4>9th District</h4></div></div>
      <div class="official-details"><div class="official-title"><h3>Taylor Ellis</h3><h4>City Attorney</h4></div></div>
      <div class="official-details"><div class="official-title"><h3>Avery Parker</h3><h4>City Manager</h4></div></div>
      <div class="official-details"><div class="official-title"><h3>Riley Rowan</h3><h4>City Clerk</h4></div></div>
    `;
    const parsed = parseLongBeachOfficialsHtml(
      html,
      { sourceUrl: CA_LONGBEACH_OFFICIALS_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['City Attorney', null, 'Taylor Ellis'],
      ['City Council Member', 'District 1', 'Casey Vance'],
      ['City Council Member', 'District 9', 'Morgan Quinn-Reyes'],
      ['Mayor', null, 'Jordan Mercer'],
    ]);
  });

  it('maps citywide titles to canonical Long Beach template titles', () => {
    expect(caLongBeachOfficeTitle('Long Beach', 'Mayor')).toBe('Mayor of Long Beach');
    expect(caLongBeachOfficeTitle('Long Beach city', 'City Attorney')).toBe(
      'Long Beach City Attorney',
    );
    expect(caLongBeachOfficeTitle('Long Beach', 'City Prosecutor')).toBe(
      'Long Beach City Prosecutor',
    );
    expect(caLongBeachOfficeTitle('Long Beach', 'City Council Member')).toBeNull();
  });

  it('fails closed when fewer than all 13 Long Beach elected officials are present', async () => {
    const html = `<div class="official-details"><div class="official-title"><h3>Jordan Mercer</h3><h4>Mayor</h4></div></div>`;
    const ctx = mockContext({ [CA_LONGBEACH_OFFICIALS_URL]: { status: 200, body: html } });
    expect(await readLongBeachOfficials(ctx)).toEqual({
      kind: 'format',
      directory: CA_LONGBEACH_OFFICIALS.key,
      url: CA_LONGBEACH_OFFICIALS_URL,
    });
  });
});
