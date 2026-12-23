import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TN_CTAS_COUNTY_COMMISSIONERS,
  TN_CTAS_COUNTY_COMMISSIONERS_URL,
  parseTnCtasCountyCommissionersPage,
  readTnCtasCountyCommissioners,
} from './tn-ctas-county-commissioners.ts';

function mockContext(responses: Readonly<Record<string, string>>): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const body = responses[req.url];
        if (body === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(body));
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

describe('tn-ctas-county-commissioners', () => {
  it('parses commissioners and follows pager next links while ignoring contact columns', async () => {
    const page0 = `
      <table><tbody>
        <tr>
          <td class="views-field-field-county">Anderson</td>
          <td class="views-field-field-web-display-name"><a href="/official/jordan-cole">Jordan Cole</a></td>
          <td class="views-field-field-zip-preferred">100 Elm St<br>Oak Ridge, TN 37830<br><a href="mailto:jcole@example.com">jcole@example.com</a></td>
        </tr>
        <tr>
          <td class="views-field-field-county">Anderson</td>
          <td class="views-field-field-web-display-name">Vacant Seat</td>
          <td class="views-field-field-zip-preferred">200 Pine Rd</td>
        </tr>
      </tbody></table>
      <nav class="pager"><ul class="pager__items"><li><a href="?page=1" rel="next">Next</a></li></ul></nav>
    `;
    const page1 = `
      <table><tbody>
        <tr>
          <td class="views-field-field-county">Bedford</td>
          <td class="views-field-field-web-display-name"><a href="/official/taylor-hayes">Taylor Hayes</a></td>
          <td class="views-field-field-zip-preferred">300 Oak Ave<br>Shelbyville, TN 37160</td>
        </tr>
      </tbody></table>
    `;

    const p0 = parseTnCtasCountyCommissionersPage(page0, {
      sourceUrl: TN_CTAS_COUNTY_COMMISSIONERS_URL,
      readOn: '2026-12-23',
    });
    expect(p0?.nextUrl).toBe(`${TN_CTAS_COUNTY_COMMISSIONERS_URL}?page=1`);
    expect(p0?.droppedContact).toBe(0);
    expect(p0?.rows).toHaveLength(1);

    const ctx = mockContext({
      [TN_CTAS_COUNTY_COMMISSIONERS_URL]: page0,
      [`${TN_CTAS_COUNTY_COMMISSIONERS_URL}?page=1`]: page1,
    });
    const res = await readTnCtasCountyCommissioners(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(TN_CTAS_COUNTY_COMMISSIONERS.key);
      expect(res.counts.documents).toBe(2);
      expect(res.counts.droppedContact).toBe(0);
      expect(res.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
        ['Anderson County', 'Jordan Cole'],
        ['Bedford County', 'Taylor Hayes'],
      ]);
    }
  });
});
