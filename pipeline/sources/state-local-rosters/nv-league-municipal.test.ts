import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NV_LEAGUE_MAYORS_URL,
  NV_LEAGUE_MEMBERS_URL,
  NV_LEAGUE_MUNICIPAL,
  nvLeagueMayorTitle,
  parseNvLeagueMayors,
  parseNvLeagueMemberSites,
  parseNvMunicipality,
  readNvLeagueMunicipal,
} from './nv-league-municipal.ts';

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

describe('nv-league-municipal', () => {
  it('classifies incorporated Nevada cities, towns, and GIDs and maps exact mayor titles', () => {
    expect(parseNvMunicipality('City of Carlin')).toEqual({
      unit: { state: 'NV', name: 'Carlin city', kind: 'city', county: null },
      isIncorporatedCity: true,
    });
    expect(parseNvMunicipality('Carson City')).toEqual({
      unit: { state: 'NV', name: 'Carson City', kind: 'city', county: null },
      isIncorporatedCity: true,
    });
    expect(parseNvMunicipality('Kingsbury GID')?.isIncorporatedCity).toBe(false);
    expect(nvLeagueMayorTitle('Carlin city', 'Mayor')).toBe('Carlin city Mayor');
    expect(nvLeagueMayorTitle('Carson City', 'Mayor')).toBe('Carson City Mayor');
  });

  it('extracts elected city mayors and validated official municipal websites while dropping contact info', async () => {
    const mayorsHtml = `
      <div class="elementor-widget-wrap">
        <div class="ova-heading">
          <h4 class="title second_font">Casey Rivera</h4>
          <p class="sub-title">City of Henderson</p>
        </div>
        <a href="mailto:mayor@example.gov">mayor@example.gov</a>
        <p>240 S Water St, Henderson, NV 89015</p>
      </div>
      <div class="elementor-widget-wrap">
        <div class="ova-heading">
          <h4 class="title second_font">Jordan Patel</h4>
          <p class="sub-title">Kingsbury GID</p>
        </div>
      </div>
    `;
    const membersHtml = `
      <div class="elementor-widget-wrap">
        <div class="ova-heading"><h4 class="title second_font">City of Henderson</h4></div>
        <div class="elementor-widget-icon-box"><a href="https://www.cityofhenderson.com/home">cityofhenderson.com</a></div>
      </div>
      <div class="elementor-widget-wrap">
        <div class="ova-heading"><h4 class="title second_font">Kingsbury GID</h4></div>
        <div class="elementor-widget-icon-box"><a href="https://www.kgid.org/">kgid.org</a></div>
      </div>
    `;

    const mayors = parseNvLeagueMayors(mayorsHtml, {
      sourceUrl: NV_LEAGUE_MAYORS_URL,
      readOn: '2026-12-23',
    });
    expect(mayors?.droppedContact).toBe(0);
    expect(mayors?.rows).toHaveLength(1);
    expect(mayors?.rows[0]).toMatchObject({
      unit: { name: 'Henderson city', kind: 'city' },
      officeTitle: 'Mayor',
      holder: { full: 'Casey Rivera' },
    });

    const sites = parseNvLeagueMemberSites(membersHtml, {
      sourceUrl: NV_LEAGUE_MEMBERS_URL,
      readOn: '2026-12-23',
    });
    expect(sites?.droppedContact).toBe(0);
    expect(sites?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Henderson city', 'https://www.cityofhenderson.com/'],
      ['Kingsbury General Improvement District', 'https://www.kgid.org/'],
    ]);

    const ctx = mockContext({
      [NV_LEAGUE_MAYORS_URL]: mayorsHtml,
      [NV_LEAGUE_MEMBERS_URL]: membersHtml,
    });
    const res = await readNvLeagueMunicipal(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(NV_LEAGUE_MUNICIPAL.key);
      expect(res.counts.documents).toBe(2);
      expect(res.counts.droppedContact).toBe(0);
      expect(res.rows).toHaveLength(3);
    }
  });
});
