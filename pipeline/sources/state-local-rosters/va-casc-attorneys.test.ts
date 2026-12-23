import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  VA_CASC_AJAX_URL,
  VA_CASC_ATTORNEYS,
  VA_CASC_SEARCH_PAGE,
  normalizeVaJurisdiction,
  parseVaCascAttorneysHtml,
  readVaCascAttorneys,
  vaCascAttorneyTitle,
} from './va-casc-attorneys.ts';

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
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe("Virginia CASC Commonwealth's Attorneys adapter", () => {
  it('normalizes county and independent city names and maps titles', () => {
    expect(normalizeVaJurisdiction('Arlington County', 'county')).toEqual({
      name: 'Arlington County',
      kind: 'county',
    });
    expect(normalizeVaJurisdiction('Falls Church City', 'city')).toEqual({
      name: 'Falls Church',
      kind: 'city',
    });
    expect(vaCascAttorneyTitle('Arlington County', "Commonwealth's Attorney")).toBe(
      "Arlington County Commonwealth's Attorney",
    );
    expect(vaCascAttorneyTitle('Arlington County', 'Sheriff')).toBeNull();
  });

  it('parses shared county-city jurisdictions and drops contact rows', () => {
    const html = `
      <table class="table">
        <tr><th>Name</th><td>Alex Mercer</td></tr>
        <tr><th>Address 1</th><td>100 Courthouse Rd</td></tr>
        <tr><th>Jurisdiction County</th><td>Arlington County</td></tr>
        <tr><th>Jurisdiction City</th><td>Falls Church City</td></tr>
        <tr><th>Phone</th><td>555-555-0100</td></tr>
        <tr><th>Email</th><td>alex@example.gov</td></tr>
        <tr><th>Website</th><td>https://arlington.example.gov/ca</td></tr>
      </table>
      <table class="table">
        <tr><th>Name</th><td>Vacant</td></tr>
        <tr><th>Jurisdiction County</th><td>Bath County</td></tr>
        <tr><th>Jurisdiction City</th><td>&nbsp;</td></tr>
        <tr><th>Website</th><td>&nbsp;</td></tr>
      </table>
    `;
    const parsed = parseVaCascAttorneysHtml(
      html,
      { sourceUrl: VA_CASC_SEARCH_PAGE, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.holder?.full, r.officePage]),
    ).toEqual([
      ['Arlington County', 'county', 'Alex Mercer', 'https://arlington.example.gov/ca'],
      ['Falls Church', 'city', 'Alex Mercer', 'https://arlington.example.gov/ca'],
    ]);
  });

  it('reads AJAX JSON via fetcher and handles 403', async () => {
    const refused = await readVaCascAttorneys(
      mockContext({ [VA_CASC_AJAX_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: VA_CASC_ATTORNEYS.key,
      url: VA_CASC_AJAX_URL,
      status: 403,
    });

    const tables = Array.from({ length: 105 }, (_, i) => {
      const a = String.fromCharCode(65 + Math.floor(i / 26));
      const b = String.fromCharCode(65 + (i % 26));
      return `<table><tr><th>Name</th><td>Jordan Vance</td></tr><tr><th>Jurisdiction County</th><td>County${a}${b} County</td></tr><tr><th>Jurisdiction City</th><td></td></tr><tr><th>Website</th><td></td></tr></table>`;
    }).join('');
    const ok = await readVaCascAttorneys(
      mockContext({
        [VA_CASC_AJAX_URL]: { status: 200, body: JSON.stringify({ code: 200, data: tables }) },
      }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(105);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
