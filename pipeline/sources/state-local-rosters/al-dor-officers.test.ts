import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AL_DOR_OFFICERS,
  AL_DOR_OFFICES_URL,
  alDorOfficerTitle,
  parseAlDorOfficersHtml,
  readAlDorOfficers,
} from './al-dor-officers.ts';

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

describe('Alabama DOR county officers adapter', () => {
  it('maps statutory Alabama tax/revenue offices to canonical county template titles', () => {
    expect(alDorOfficerTitle('Baldwin County', 'Revenue Commissioner')).toBe(
      'Baldwin County Revenue Commissioner',
    );
    expect(alDorOfficerTitle('Jefferson County', 'Tax Assessor')).toBe(
      'Jefferson County Tax Assessor',
    );
    expect(alDorOfficerTitle('Madison County', 'Tax Collector')).toBe(
      'Madison County Tax Collector',
    );
    expect(alDorOfficerTitle('Mobile County', 'License Commissioner')).toBe(
      'Mobile County License Commissioner',
    );
    expect(alDorOfficerTitle('Jefferson County', 'Director of Revenue')).toBeNull();
    expect(alDorOfficerTitle('Montgomery', 'Revenue Commissioner')).toBeNull();
  });

  it('parses elected officers and county websites, skips appointed roles/vendor portals, and drops PII', () => {
    const html = `
      <html><body>
        <h2 class="wp-block-heading"><a name="Baldwin"></a>Baldwin County</h2>
        <p class="wp-block-paragraph">
          <strong>Jordan Mercer, Jr., Revenue Commissioner</strong><br>
          100 Main St.<br>Bay Minette, AL 36507<br>
          <a href="https://baldwincountyal.gov/government/revenue-commission">Visit Baldwin County Website</a><br>
          <a href="https://baldwin.capturecama.com/">Online Record Search</a>
        </p>
        <p>251-555-0100<br>FAX: 251-555-0101</p>

        <h2 class="wp-block-heading"><a name="Jefferson"></a>Jefferson County</h2>
        <p class="wp-block-paragraph"><strong>Casey R. Vance, Tax Assessor</strong><br>200 Court St.</p>
        <p class="wp-block-paragraph"><strong>Taylor A. Brooks, Tax Collector</strong><br>200 Court St.</p>
        <p class="wp-block-paragraph"><strong>Avery Chen, Director of Revenue</strong><br>200 Court St.</p>
        <p class="wp-block-paragraph"><strong>Vacant, License Commissioner</strong></p>
        <p><a href="https://jeffco.capturecama.com/">Citizen Access Portal</a></p>

        <h2 class="wp-block-heading"><a name="Franklin"></a>Franklin</h2>
        <p class="wp-block-paragraph"><strong>Riley Patel, Revenue Commissioner</strong><br>PO Box 555</p>
      </body></html>
    `;

    const parsed = parseAlDorOfficersHtml(
      html,
      { sourceUrl: AL_DOR_OFFICES_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full ?? null, r.unitSite]),
    ).toEqual([
      ['Baldwin County', null, null, 'https://baldwincountyal.gov/'],
      ['Baldwin County', 'Revenue Commissioner', 'Jordan Mercer, Jr.', null],
      ['Franklin County', 'Revenue Commissioner', 'Riley Patel', null],
      ['Jefferson County', 'Tax Assessor', 'Casey R. Vance', null],
      ['Jefferson County', 'Tax Collector', 'Taylor A. Brooks', null],
    ]);
    expect(parsed?.unread).toEqual(['Jefferson County | Vacant, License Commissioner']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('Main St.');
      expect(row.quote).not.toContain('PO Box');
    }
  });

  it('fails closed when the page does not contain all 67 counties', async () => {
    const html = `
      <h2 class="wp-block-heading"><a name="Autauga"></a>Autauga County</h2>
      <p><strong>Jordan Mercer, Revenue Commissioner</strong></p>
    `;
    const ctx = mockContext({ [AL_DOR_OFFICES_URL]: { status: 200, body: html } });
    expect(await readAlDorOfficers(ctx)).toEqual({
      kind: 'format',
      directory: AL_DOR_OFFICERS.key,
      url: AL_DOR_OFFICES_URL,
    });
  });
});
