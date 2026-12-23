import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NV_LAS_VEGAS_COUNCIL,
  NV_LAS_VEGAS_COUNCIL_URL,
  parseLasVegasCouncilHtml,
  readLasVegasCouncil,
} from './nv-las-vegas-council.ts';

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

describe('Las Vegas Mayor & City Council adapter', () => {
  it('parses Mayor and Ward cards including Mayor Pro Tem role and skips vacant wards', () => {
    const html = `
      <html><body>
        <a href="/Government/Mayor-City-Council/Mayor">
          <div class="mayor-council-content"><h2>Jordan K. Mercer</h2><p>Mayor</p><div class="arrow-link">Learn more</div></div>
        </a>
        <a href="/Government/Mayor-City-Council/Ward-1">
          <div class="mayor-council-content"><h2>Casey R. Vance</h2><p>Councilman Ward 1</p></div>
        </a>
        <a href="/Government/Mayor-City-Council/Ward-3">
          <div class="mayor-council-content"><h2>Taylor A. Brooks</h2><p>Mayor Pro Tem Ward 3</p></div>
        </a>
        <a href="/Government/Mayor-City-Council/Ward-4">
          <div class="mayor-council-content"><h2>Vacant</h2><p>Councilwoman Ward 4</p></div>
        </a>
      </body></html>
    `;

    const parsed = parseLasVegasCouncilHtml(
      html,
      { sourceUrl: NV_LAS_VEGAS_COUNCIL_URL, readOn: '2026-12-22' },
      4,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.officeTitle, r.bodyName, r.seat, r.holder?.full, r.role]),
    ).toEqual([
      ['Mayor', null, null, 'Jordan K. Mercer', null],
      ['City Council Member', 'City Council', 'Ward 1', 'Casey R. Vance', null],
      ['City Council Member', 'City Council', 'Ward 3', 'Taylor A. Brooks', 'Mayor Pro Tem'],
    ]);
    expect(parsed?.unread).toEqual(['Councilwoman Ward 4 | Vacant']);
  });

  it('fails closed when the page does not contain all 7 seats', async () => {
    const html = `<div class="mayor-council-content"><h2>Jordan K. Mercer</h2><p>Mayor</p></div>`;
    const ctx = mockContext({ [NV_LAS_VEGAS_COUNCIL_URL]: { status: 200, body: html } });
    expect(await readLasVegasCouncil(ctx)).toEqual({
      kind: 'format',
      directory: NV_LAS_VEGAS_COUNCIL.key,
      url: NV_LAS_VEGAS_COUNCIL_URL,
    });
  });
});
