import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MA_MACD_CONSERVATION_WEBSITES,
  MA_MACD_DISTRICTS_URL,
  parseMaMacdWebsitesHtml,
  readMaMacdConservationWebsites,
} from './ma-macd-conservation-websites.ts';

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

describe('Massachusetts MACD conservation district websites adapter', () => {
  it('parses active conservation district websites while ignoring addresses, phones, and inactive districts', () => {
    const html = `
      <div>
        <p><strong>Berkshire Conservation District</strong><br />78 Center St. Pittsfield, MA 01201<br />(555) 010-1000 <a href="http://www.berkshireconservation.org/">berkshireconservation.org</a></p>
        <p><strong>Bristol Conservation District</strong><br />(Reactivation in progress)</p>
        <p><b>Dukes Soil Conservation District<br /></b>PO Box 1010<br /><a href="https://www.dukescounty.gov/departments/dukes-conservation-district">dukescounty.org</a></p>
      </div>
    `;
    const parsed = parseMaMacdWebsitesHtml(
      html,
      { sourceUrl: MA_MACD_DISTRICTS_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Berkshire Conservation District', 'https://www.berkshireconservation.org/'],
      [
        'Dukes Soil Conservation District',
        'https://www.dukescounty.gov/departments/dukes-conservation-district',
      ],
    ]);
    expect(parsed?.unread).toEqual(['no_active_site:Bristol Conservation District']);
  });

  it('fails closed when fewer than the minimum expected districts are present', async () => {
    const html = `<p><strong>Berkshire Conservation District</strong><a href="https://www.berkshireconservation.org/">site</a></p>`;
    const ctx = mockContext({ [MA_MACD_DISTRICTS_URL]: { status: 200, body: html } });
    expect(await readMaMacdConservationWebsites(ctx)).toEqual({
      kind: 'format',
      directory: MA_MACD_CONSERVATION_WEBSITES.key,
      url: MA_MACD_DISTRICTS_URL,
    });
  });
});
