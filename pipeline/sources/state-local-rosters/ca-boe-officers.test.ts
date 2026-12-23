import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_BOE_OFFICERS,
  CA_BOE_URL,
  caBoeOfficerTitle,
  officialCaCountyRoot,
  parseCaBoeOfficersHtml,
  readCaBoeOfficers,
} from './ca-boe-officers.ts';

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

describe('California BOE Auditors and Tax Collectors adapter', () => {
  it('maps Auditor and Tax Collector roles to canonical CA county template titles', () => {
    expect(caBoeOfficerTitle('Alameda County', 'Auditor')).toBe('Alameda County Auditor');
    expect(caBoeOfficerTitle('Alameda County', 'Tax Collector')).toBe(
      'Alameda County Tax Collector',
    );
    expect(caBoeOfficerTitle('Alameda County', 'Assessor')).toBeNull();
  });

  it('extracts county root websites while rejecting single-office and state hosts', () => {
    expect(officialCaCountyRoot('https://www.acgov.org/auditor/')).toBe('https://www.acgov.org/');
    expect(officialCaCountyRoot('https://www.contracosta.ca.gov/6533/Auditor-Controller')).toBe(
      'https://www.contracosta.ca.gov/',
    );
    expect(officialCaCountyRoot('https://auditor.lacounty.gov/')).toBeNull();
    expect(officialCaCountyRoot('https://www.boe.ca.gov/proptaxes/')).toBeNull();
  });

  it('parses elected Auditors and Tax Collectors, excludes appointed/acting offices, and strips phones', () => {
    const html = `
      <table>
        <tr>
          <th>County</th><th>Assessor</th><th>Auditor-Controller</th><th>Clerk of the Board</th><th>Tax Collector</th><th>Board Member</th>
        </tr>
        <tr>
          <td>1. Alameda</td>
          <td><a href="https://www.acassessor.org">Pat Example</a><br>510-555-0100</td>
          <td><a href="https://www.acgov.org/auditor/">Alex Mercer</a><a href="#note6"></a><br>510-555-0101</td>
          <td><a href="https://www.acgov.org/clerk/">Jordan Vance</a><br>510-555-0102</td>
          <td><a href="https://www.acgov.org/treasurer/">Morgan Ellis</a><br>510-555-0103</td>
          <td>Member</td>
        </tr>
        <tr>
          <td>11. Glenn</td>
          <td><a href="https://www.countyofglenn.net/assessor">Sam Porter</a></td>
          <td><a href="https://www.countyofglenn.net/finance">Casey Brooks</a><a href="#note8"></a><br>530-555-0104</td>
          <td>Riley Quinn</td>
          <td><a href="https://www.countyofglenn.net/tax">Casey Brooks</a><a href="#note8"></a><br>530-555-0105</td>
          <td>Member</td>
        </tr>
        <tr>
          <td>19. Los Angeles</td>
          <td><a href="https://assessor.lacounty.gov/">Drew Parker</a></td>
          <td><a href="https://auditor.lacounty.gov/">Taylor Reed</a><br>213-555-0106</td>
          <td>Robin Shaw</td>
          <td><a href="https://ttc.lacounty.gov/">Jamie Hayes</a><br>213-555-0107</td>
          <td>Member</td>
        </tr>
        <tr>
          <td>37. San Diego</td>
          <td><a href="https://www.sdarcc.gov/">Avery Cole</a></td>
          <td><a href="https://www.sandiegocounty.gov/auditor/">Quinn Lane</a><br>619-555-0108</td>
          <td>Blake Fox</td>
          <td><a href="https://www.sdttc.com/">Dana. K Mercer</a><br>619-555-0109</td>
          <td>Member</td>
        </tr>
        <tr>
          <td>48. Solano</td>
          <td><a href="https://www.solanocounty.gov/assessor">Skyler West</a></td>
          <td><a href="https://www.solanocounty.gov/auditor">Reese Grant</a><a href="#note11"></a><br>707-555-0110</td>
          <td>Kendall Ray</td>
          <td><a href="https://www.solanocounty.gov/ttc">Harper. A Shaw</a><br>707-555-0111</td>
          <td>Member</td>
        </tr>
      </table>
    `;
    const parsed = parseCaBoeOfficersHtml(html, { sourceUrl: CA_BOE_URL, readOn: '2026-12-22' }, 5);
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full ?? null, r.unitSite]),
    ).toEqual([
      ['Alameda County', 'Auditor', 'Alex Mercer', 'https://www.acgov.org/'],
      ['Alameda County', 'Tax Collector', 'Morgan Ellis', 'https://www.acgov.org/'],
      ['Glenn County', null, null, 'https://www.countyofglenn.net/'],
      ['San Diego County', 'Tax Collector', 'Dana K. Mercer', 'https://www.sandiegocounty.gov/'],
      ['Solano County', 'Tax Collector', 'Harper A. Shaw', 'https://www.solanocounty.gov/'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
    }
  });

  it('fails closed when the table does not contain all 58 counties', async () => {
    const html = `
      <table>
        <tr><th>County</th><th>Assessor</th><th>Auditor-Controller</th><th>Clerk of the Board</th><th>Tax Collector</th><th>Board Member</th></tr>
        <tr><td>1. Alameda</td><td>A</td><td>Alex Mercer</td><td>C</td><td>Morgan Ellis</td><td>M</td></tr>
      </table>
    `;
    const ctx = mockContext({ [CA_BOE_URL]: { status: 200, body: html } });
    expect(await readCaBoeOfficers(ctx)).toEqual({
      kind: 'format',
      directory: CA_BOE_OFFICERS.key,
      url: CA_BOE_URL,
    });
  });
});
