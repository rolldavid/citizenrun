import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NY_DAASNY_DISTRICT_ATTORNEYS,
  NY_DAASNY_ROSTER_URL,
  normalizeNyCountyName,
  nyDaasnyDistrictAttorneyTitle,
  parseNyDaasnyHtml,
  readNyDaasnyDistrictAttorneys,
} from './ny-daasny-district-attorneys.ts';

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

describe('New York DAASNY district attorneys adapter', () => {
  it('normalizes county names and maps upstate and NYC District Attorney titles', () => {
    expect(normalizeNyCountyName('ALBANY COUNTY')).toBe('Albany County');
    expect(normalizeNyCountyName('ST. LAWRENCE COUNTY')).toBe('St. Lawrence County');
    expect(normalizeNyCountyName('NEW YORK COUNTY')).toBe('New York County');
    expect(nyDaasnyDistrictAttorneyTitle('Albany County', 'District Attorney')).toBe(
      'Albany County District Attorney',
    );
    expect(nyDaasnyDistrictAttorneyTitle('New York city', 'Bronx County District Attorney')).toBe(
      'Bronx County District Attorney',
    );
    expect(nyDaasnyDistrictAttorneyTitle('New York city', 'District Attorney')).toBeNull();
  });

  it('parses upstate and NYC borough DAs, skips acting entries, and drops contact data', () => {
    const html = `
      <p><strong>ALBANY COUNTY</strong><br/>Hon. Alex Mercer<br/>6 Lodge St.<br/>(555) 555-0100<br/><a href="mailto:da@example.org">da@example.org</a></p>
      <p><strong>ALLEGANY COUNTY</strong><br/>Acting District Attorney Morgan Reyes<br/>7 Court St.</p>
      <p><strong>BRONX COUNTY</strong><br/>Hon. Jordan D. Vance<br/>198 E 161st St.</p>
      <p><strong>ST. LAWRENCE COUNTY</strong><br/>Taylor Quinn<br/>48 Court St.</p>
    `;

    const parsed = parseNyDaasnyHtml(
      html,
      { sourceUrl: NY_DAASNY_ROSTER_URL, readOn: '2026-12-23' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['Albany County', 'county', 'District Attorney', 'Alex Mercer'],
      ['New York city', 'city', 'Bronx County District Attorney', 'Jordan D. Vance'],
      ['St. Lawrence County', 'county', 'District Attorney', 'Taylor Quinn'],
    ]);
    expect(parsed?.unread).toEqual(['Allegany County | Acting District Attorney Morgan Reyes']);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refusedCtx = mockContext({ [NY_DAASNY_ROSTER_URL]: { status: 403, body: '' } });
    expect(await readNyDaasnyDistrictAttorneys(refusedCtx)).toEqual({
      kind: 'refused',
      directory: NY_DAASNY_DISTRICT_ATTORNEYS.key,
      url: NY_DAASNY_ROSTER_URL,
      status: 403,
    });

    const blocks = Array.from({ length: 55 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<p><strong>COUNTY${a}${b} COUNTY</strong><br/>Hon. Alex Mercer<br/>100 Main St</p>`;
    }).join('');
    const okCtx = mockContext({ [NY_DAASNY_ROSTER_URL]: { status: 200, body: blocks } });
    const res = await readNyDaasnyDistrictAttorneys(okCtx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows.length).toBe(55);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});
