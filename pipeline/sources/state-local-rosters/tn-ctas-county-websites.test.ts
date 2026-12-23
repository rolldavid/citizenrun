import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TN_CTAS_COUNTY_WEBSITES,
  TN_CTAS_MEETINGS_URL,
  TN_CTAS_WEBSITES_URL,
  buildTnCtasCountyInfoRows,
  parseTnCtasCountyMeetings,
  parseTnCtasCountyWebsites,
  readTnCtasCountyWebsites,
} from './tn-ctas-county-websites.ts';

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

describe('tn-ctas-county-websites', () => {
  it('combines official county websites and meeting schedules while rejecting social hosts', async () => {
    const webHtml = `
      <table><tbody>
        <tr>
          <td class="views-field-title"><a href="/county/anderson">Anderson</a></td>
          <td class="views-field-field-website"><a href="http://www.andersoncountytn.gov/index.html">http://www.andersoncountytn.gov/</a></td>
        </tr>
        <tr>
          <td class="views-field-title"><a href="/county/bedford">Bedford</a></td>
          <td class="views-field-field-website"><a href="https://www.facebook.com/bedfordcounty">Facebook</a></td>
        </tr>
      </tbody></table>
    `;
    const meetHtml = `
      <table><tbody>
        <tr>
          <td class="views-field-title"><a href="/county/anderson">Anderson</a></td>
          <td class="views-field-field-county-legislature-meeting">3rd Monday each month at 6:30 p.m.</td>
        </tr>
        <tr>
          <td class="views-field-title"><a href="/county/bedford">Bedford</a></td>
          <td class="views-field-field-county-legislature-meeting">2nd Tuesday each month - 7:00 p.m.</td>
        </tr>
      </tbody></table>
    `;

    const sites = parseTnCtasCountyWebsites(webHtml);
    const meetings = parseTnCtasCountyMeetings(meetHtml);
    expect(sites?.get('Anderson County')).toBe('https://www.andersoncountytn.gov/');
    expect(sites?.has('Bedford County')).toBe(false);
    expect(meetings?.get('Bedford County')).toBe('2nd Tuesday each month - 7:00 p.m.');

    expect(sites).not.toBeNull();
    expect(meetings).not.toBeNull();
    const combined = buildTnCtasCountyInfoRows(sites ?? new Map(), meetings ?? new Map(), {
      websitesUrl: TN_CTAS_WEBSITES_URL,
      meetingsUrl: TN_CTAS_MEETINGS_URL,
      readOn: '2026-12-23',
    });
    expect(combined.droppedContact).toBe(0);
    expect(combined.rows).toHaveLength(2);

    const ctx = mockContext({
      [TN_CTAS_WEBSITES_URL]: webHtml,
      [TN_CTAS_MEETINGS_URL]: meetHtml,
    });
    const res = await readTnCtasCountyWebsites(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(TN_CTAS_COUNTY_WEBSITES.key);
      expect(res.counts.documents).toBe(2);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});
