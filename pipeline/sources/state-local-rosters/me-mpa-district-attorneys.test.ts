import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  ME_MPA_DISTRICTS_URL,
  ME_MPA_DISTRICT_ATTORNEYS,
  extractMeMpaDistrictAsOfDates,
  meMpaAnchorCounty,
  meMpaDistrictAttorneyTitle,
  parseMeMpaDistrictAttorneysHtml,
  readMeMpaDistrictAttorneys,
} from './me-mpa-district-attorneys.ts';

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

describe('Maine MPA District Attorneys adapter', () => {
  it('parses prosecutorial district headings and skips vacant or interim entries without retaining contact data', () => {
    const html = `
      <div>
        <h3>District 1</h3>
        <p><em>York County</em></p>
        <h4>Jordan K. Mercer - District Attorney</h4>
        <p>100 Main St<br>207-555-0100<br>example@example.invalid</p>
      </div>
      <div>
        <h3>District 2</h3>
        <p><em>Cumberland County</em></p>
        <h4>Casey R. Vance Jr. - District Attorney</h4>
      </div>
      <div>
        <h3>District 3</h3>
        <h4>Interim Taylor Brooks - District Attorney</h4>
      </div>
    `;
    const parsed = parseMeMpaDistrictAttorneysHtml(
      html,
      { sourceUrl: ME_MPA_DISTRICTS_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.selection, r.quote]),
    ).toEqual([
      [
        'District Attorney, Prosecutorial District 1',
        'Prosecutorial District 1',
        'Jordan K. Mercer',
        'elected',
        'District 1 | Jordan K. Mercer - District Attorney',
      ],
      [
        'District Attorney, Prosecutorial District 2',
        'Prosecutorial District 2',
        'Casey R. Vance Jr.',
        'elected',
        'District 2 | Casey R. Vance Jr. - District Attorney',
      ],
    ]);
    expect(parsed?.unread).toEqual(['District 3 | Interim Taylor Brooks - District Attorney']);
  });

  it('maps Maine prosecutorial districts to their statutory anchor counties and exact titles', () => {
    expect(meMpaAnchorCounty('Prosecutorial District 1')).toBe('York County');
    expect(meMpaAnchorCounty('District Attorney, Prosecutorial District 2')).toBe(
      'Cumberland County',
    );
    expect(meMpaAnchorCounty('Prosecutorial District 8')).toBe('Aroostook County');
    expect(meMpaAnchorCounty('Prosecutorial District 9')).toBeNull();
    expect(
      meMpaDistrictAttorneyTitle('York County', 'District Attorney, Prosecutorial District 1'),
    ).toBe('District Attorney, Prosecutorial District 1');
    expect(meMpaDistrictAttorneyTitle('York County', 'District Attorney')).toBeNull();
  });

  it('extracts per-district update dates from embedded Wix warmup JSON and attaches asOf', () => {
    const warmup = JSON.stringify({
      appsWarmupData: {
        cms: {
          dataset: {
            dataStore: {
              recordsByCollectionId: {
                ProsecutorialDistricts: {
                  a: {
                    title_fld: 'District 1',
                    _updatedDate: { $date: '2026-01-30T15:22:39.133Z' },
                  },
                  b: {
                    title_fld: 'District 8',
                    _updatedDate: { $date: '2026-05-28T13:54:49.625Z' },
                  },
                },
              },
            },
          },
        },
      },
    });
    const html = `
      <script id="wix-warmup-data" type="application/json">${warmup}</script>
      <h3>District 1</h3><h4>Jordan K. Mercer - District Attorney</h4>
      <h3>District 8</h3><h4>Casey R. Vance - District Attorney</h4>
    `;
    expect(ME_MPA_DISTRICT_ATTORNEYS.fields).toContain('asOf');
    expect([...extractMeMpaDistrictAsOfDates(html, '2026-12-27').entries()]).toEqual([
      [1, '2026-01-30'],
      [8, '2026-05-28'],
    ]);
    const parsed = parseMeMpaDistrictAttorneysHtml(
      html,
      { sourceUrl: ME_MPA_DISTRICTS_URL, readOn: '2026-12-27' },
      2,
    );
    expect(parsed?.rows.map((r) => [r.seat, r.asOf])).toEqual([
      ['Prosecutorial District 1', '2026-01-30'],
      ['Prosecutorial District 8', '2026-05-28'],
    ]);
  });

  it('fails closed when fewer than the minimum expected districts are present', async () => {
    const html = `<h3>District 1</h3><h4>Jordan K. Mercer - District Attorney</h4>`;
    const ctx = mockContext({ [ME_MPA_DISTRICTS_URL]: { status: 200, body: html } });
    expect(await readMeMpaDistrictAttorneys(ctx)).toEqual({
      kind: 'format',
      directory: ME_MPA_DISTRICT_ATTORNEYS.key,
      url: ME_MPA_DISTRICTS_URL,
    });
  });
});
