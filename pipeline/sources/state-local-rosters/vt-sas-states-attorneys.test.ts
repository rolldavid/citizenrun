import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  VT_COUNTY_PAGES,
  VT_SAS_OFFICES_URL,
  VT_SAS_STATES_ATTORNEYS,
  parseVtSasCountyHtml,
  readVtSasStatesAttorneys,
  vtSasOfficerTitle,
} from './vt-sas-states-attorneys.ts';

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

describe("Vermont SAS State's Attorneys and Sheriffs adapter", () => {
  it('maps county titles to canonical VT county template titles', () => {
    expect(vtSasOfficerTitle('Addison County', "State's Attorney")).toBe(
      "Addison County State's Attorney",
    );
    expect(vtSasOfficerTitle('Grand Isle County', 'Sheriff')).toBe('Grand Isle County Sheriff');
    expect(vtSasOfficerTitle('Addison County', 'Clerk')).toBeNull();
  });

  it("parses both State's Attorney and County Sheriff leads while ignoring staff and addresses", () => {
    const html = `
      <article class="county-office">
        <h2 class="office-heading"><span class="sr-only">Addison County </span>State's Attorney</h2>
        <div class="office-lead"><div class="office-lead-photo"><svg></svg></div>Jordan K. Mercer</div>
        <div class="office-staff"><ul><li>Taylor Brooks - Deputy State's Attorney</li></ul></div>
        <address>100 Main Street, Middlebury, VT 05753</address>
      </article>
      <article class="county-office">
        <h2 class="office-heading"><span class="sr-only">Addison County </span>County Sheriff</h2>
        <div class="office-lead">Sheriff Casey R. Vance</div>
      </article>
    `;
    const parsed = parseVtSasCountyHtml(html, 'Addison County', {
      sourceUrl: 'https://prosecutors.vermont.gov/offices/addison',
      readOn: '2026-12-23',
    });
    expect(parsed.unread).toEqual([]);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Addison County', "State's Attorney", 'Jordan K. Mercer'],
      ['Addison County', 'Sheriff', 'Casey R. Vance'],
    ]);
  });

  it('fails closed when fewer than the minimum expected officials parse', async () => {
    const first = VT_COUNTY_PAGES[0];
    const ctx = mockContext({
      [first?.url ?? '']: {
        status: 200,
        body: '<article class="county-office"><h2 class="office-heading">State\'s Attorney</h2><div class="office-lead">Jordan K. Mercer</div></article>',
      },
    });
    expect(await readVtSasStatesAttorneys(ctx)).toEqual({
      kind: 'format',
      directory: VT_SAS_STATES_ATTORNEYS.key,
      url: VT_SAS_OFFICES_URL,
    });
  });
});
