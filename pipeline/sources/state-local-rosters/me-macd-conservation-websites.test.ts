import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  ME_MACD_CONSERVATION_WEBSITES,
  ME_MACD_LOCATIONS_URL,
  parseMeMacdConservationHtml,
  readMeMacdConservationWebsites,
} from './me-macd-conservation-websites.ts';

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

describe('Maine MACD conservation district websites adapter', () => {
  it('extracts SWCD names and official websites while ignoring street addresses and phones', () => {
    const html = `
      <div class="sqs-html-content">
        <h4>Androscoggin Valley</h4>
        <p>100 Civic Way<br>Lewiston, ME 04240<br>(207) 555-0100<br><a href="http://www.androscogginswcd.org/">www.androscogginswcd.org</a></p>
      </div>
      <div class="sqs-html-content">
        <h4>Cumberland County</h4>
        <p><a href="https://www.cumberlandswcd.org/">www.cumberlandswcd.org</a></p>
      </div>
    `;
    const parsed = parseMeMacdConservationHtml(
      html,
      { sourceUrl: ME_MACD_LOCATIONS_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.unitSite])).toEqual([
      [
        'Androscoggin Valley Soil and Water Conservation District',
        'special_district',
        'https://www.androscogginswcd.org/',
      ],
      [
        'Cumberland County Soil and Water Conservation District',
        'special_district',
        'https://www.cumberlandswcd.org/',
      ],
    ]);
  });

  it('fails closed when fewer than the minimum expected districts are found', async () => {
    const html = `<div class="sqs-html-content"><h4>York County</h4><p><a href="https://www.yorkswcd.org/">yorkswcd</a></p></div>`;
    const ctx = mockContext({ [ME_MACD_LOCATIONS_URL]: { status: 200, body: html } });
    expect(await readMeMacdConservationWebsites(ctx)).toEqual({
      kind: 'format',
      directory: ME_MACD_CONSERVATION_WEBSITES.key,
      url: ME_MACD_LOCATIONS_URL,
    });
  });
});
