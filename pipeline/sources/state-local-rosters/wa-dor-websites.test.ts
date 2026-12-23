import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_DOR_COUNTY_WEBSITES,
  WA_DOR_WEBSITES_URL,
  normalizeWaCountyName,
  officialWaCountyUrl,
  parseWaDorWebsitesHtml,
  readWaDorCountyWebsites,
} from './wa-dor-websites.ts';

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
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Washington DOR county assessor and treasurer websites adapter', () => {
  it('normalizes county names and validates official county URLs', () => {
    expect(normalizeWaCountyName('ADAMS')).toBe('Adams County');
    expect(normalizeWaCountyName('GRAYS HARBOR')).toBe('Grays Harbor County');
    expect(normalizeWaCountyName('PEND OREILLE')).toBe('Pend Oreille County');
    expect(normalizeWaCountyName('WALLA WALLA COUNTY')).toBe('Walla Walla County');

    expect(officialWaCountyUrl('http://co.adams.wa.us/159/Assessor', 'Adams County')).toBe(
      'https://co.adams.wa.us/159/Assessor',
    );
    expect(officialWaCountyUrl('https://clark.wa.gov/assessor', 'Clark County')).toBe(
      'https://clark.wa.gov/assessor',
    );
    expect(officialWaCountyUrl('https://bentoncountytax.com/', 'Benton County')).toBe(
      'https://bentoncountytax.com/',
    );
    expect(officialWaCountyUrl('https://dor.wa.gov/taxes', 'Adams County')).toBeNull();
    expect(officialWaCountyUrl('https://facebook.com/adamscounty', 'Adams County')).toBeNull();
  });

  it('parses Assessor and Treasurer office links and flags non-official links', () => {
    const html = `
      <table>
        <thead><tr><th>County</th><th>Assessor</th><th>Treasurer</th></tr></thead>
        <tbody>
          <tr>
            <td>ADAMS</td>
            <td><a href="http://co.adams.wa.us/159/Assessor">Assessor</a></td>
            <td><a href="https://co.adams.wa.us/186/Treasurer">Treasurer</a></td>
          </tr>
          <tr>
            <td>BENTON</td>
            <td><a href="https://www.bentoncountywa.gov/assessor">Assessor</a></td>
            <td><a href="https://facebook.com/not-official">Treasurer</a></td>
          </tr>
        </tbody>
      </table>
    `;

    const parsed = parseWaDorWebsitesHtml(
      html,
      { sourceUrl: WA_DOR_WEBSITES_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.officePage])).toEqual([
      ['Adams County', 'Assessor', 'https://co.adams.wa.us/159/Assessor'],
      ['Adams County', 'Treasurer', 'https://co.adams.wa.us/186/Treasurer'],
      ['Benton County', 'Assessor', 'https://www.bentoncountywa.gov/assessor'],
    ]);
    expect(parsed?.unread).toEqual([
      'Benton County | Treasurer | https://facebook.com/not-official',
    ]);
  });

  it('fails closed on missing table, wrong row count, or 403 refusal', async () => {
    expect(
      parseWaDorWebsitesHtml(
        '<table><tr><th>Other</th></tr></table>',
        { sourceUrl: WA_DOR_WEBSITES_URL, readOn: '2026-12-22' },
        1,
      ),
    ).toBeNull();

    const refusedCtx = mockContext({ [WA_DOR_WEBSITES_URL]: { status: 403, body: '' } });
    expect(await readWaDorCountyWebsites(refusedCtx)).toEqual({
      kind: 'refused',
      directory: WA_DOR_COUNTY_WEBSITES.key,
      url: WA_DOR_WEBSITES_URL,
      status: 403,
    });

    const rows = Array.from({ length: 39 }, (_, i) => {
      const tag = `County${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`;
      return `<tr><td>${tag.toUpperCase()}</td><td><a href="https://${tag.toLowerCase()}.wa.gov/assessor">Assessor</a></td><td><a href="https://${tag.toLowerCase()}.wa.gov/treasurer">Treasurer</a></td></tr>`;
    }).join('');
    const okCtx = mockContext({
      [WA_DOR_WEBSITES_URL]: {
        status: 200,
        body: `<table><thead><tr><th>County</th><th>Assessor</th><th>Treasurer</th></tr></thead><tbody>${rows}</tbody></table>`,
      },
    });
    const ok = await readWaDorCountyWebsites(okCtx);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.rows).toBe(78);
      expect(ok.counts.holders).toBe(0);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
