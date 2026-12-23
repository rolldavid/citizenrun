import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IN_IASWCD_SWCD_WEBSITES,
  IN_IASWCD_WEBSITES_URL,
  parseInIaswcdWebsites,
  parseInSwcdLabel,
  readInIaswcdSwcdWebsites,
} from './in-iaswcd-swcd-websites.ts';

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

describe('in-iaswcd-swcd-websites', () => {
  it('normalizes Indiana SWCD labels into canonical special-district names', () => {
    expect(parseInSwcdLabel('Adams County SWCD')).toEqual({
      name: 'Adams County Soil and Water Conservation District',
      county: 'Adams County',
    });
    expect(parseInSwcdLabel('DeKalb County SWCD')).toEqual({
      name: 'DeKalb County Soil and Water Conservation District',
      county: 'DeKalb County',
    });
    expect(parseInSwcdLabel('Visit Website')).toBeNull();
  });

  it('extracts validated SWCD websites while dropping addresses, phones, and social links', async () => {
    const html = `
      <figure class="wp-block-table"><table><tbody>
        <tr>
          <td><strong><a href="http://www.allenswcd.org/">Allen County SWCD</a></strong><br>2720 Main St<br>Fort Wayne, IN 46825<br>Phone: 260-555-0100</td>
          <td><strong><a href="https://boonecounty.in.gov/Offices/Soil-Water">Boone County SWCD</a></strong><br>801 Oak St<br>Lebanon, IN 46052</td>
          <td><strong><a href="https://www.facebook.com/example">Clay County SWCD</a></strong><br>55 Elm St</td>
        </tr>
      </tbody></table></figure>
    `;

    const parsed = parseInIaswcdWebsites(html, {
      sourceUrl: IN_IASWCD_WEBSITES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.unread).toBe(1);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.county, r.unitSite])).toEqual([
      [
        'Allen County Soil and Water Conservation District',
        'Allen County',
        'https://www.allenswcd.org/',
      ],
      [
        'Boone County Soil and Water Conservation District',
        'Boone County',
        'https://boonecounty.in.gov/Offices/Soil-Water',
      ],
    ]);

    const ctx = mockContext({ [IN_IASWCD_WEBSITES_URL]: html });
    const res = await readInIaswcdSwcdWebsites(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(IN_IASWCD_SWCD_WEBSITES.key);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});
