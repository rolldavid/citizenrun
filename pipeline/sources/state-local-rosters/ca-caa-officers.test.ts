import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_CAA_OFFICERS,
  CA_CAA_OFFICERS_URL,
  caCaaOfficerTitle,
  parseCaCaaOfficersHtml,
  readCaCaaOfficers,
} from './ca-caa-officers.ts';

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

describe('California CAA county officers adapter', () => {
  it('maps Assessor, Auditor, and Tax Collector titles to canonical CA county template titles', () => {
    expect(caCaaOfficerTitle('Alameda County', 'Assessor')).toBe('Alameda County Assessor');
    expect(caCaaOfficerTitle('Alameda County', 'Auditor')).toBe('Alameda County Auditor');
    expect(caCaaOfficerTitle('Alameda County', 'Tax Collector')).toBe(
      'Alameda County Tax Collector',
    );
    expect(caCaaOfficerTitle('Alameda County', 'Clerk of the Board')).toBeNull();
    expect(caCaaOfficerTitle('Oakland', 'Assessor')).toBeNull();
  });

  it('parses Assessor, Auditor, and Tax Collector columns while ignoring phone rows', () => {
    const html = `
      <table>
        <tbody>
          <tr>
            <td><strong>County</strong></td>
            <td><strong>Assessor</strong></td>
            <td><strong>Auditor-Controller</strong></td>
            <td><strong>Clerk of the Board</strong></td>
            <td><strong>Tax Collector</strong></td>
            <td><strong>Board Member</strong></td>
          </tr>
          <tr>
            <td rowspan="2">1. Alameda</td>
            <td><a href="https://assessor.alameda.example.gov/">Jordan K. Mercer</a></td>
            <td>Casey R. Vance</td>
            <td>Morgan Quinn</td>
            <td><a href="http://tax.alameda.example.gov/">Taylor M. Brooks</a></td>
            <td rowspan="2">Member</td>
          </tr>
          <tr>
            <td>510-555-0100</td>
            <td>510-555-0101</td>
            <td>510-555-0102</td>
            <td>510-555-0103</td>
          </tr>
          <tr>
            <td rowspan="2">2. Alpine</td>
            <td>Avery L. Sutton</td>
            <td>Vacant</td>
            <td>Riley Hale</td>
            <td>Devon S. Parker</td>
            <td rowspan="2">Member</td>
          </tr>
          <tr>
            <td>530-555-0104</td>
            <td>530-555-0105</td>
            <td>530-555-0106</td>
            <td>530-555-0107</td>
          </tr>
        </tbody>
      </table>
    `;
    const parsed = parseCaCaaOfficersHtml(
      html,
      { sourceUrl: CA_CAA_OFFICERS_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.officePage]),
    ).toEqual([
      ['Alameda County', 'Assessor', 'Jordan K. Mercer', 'https://assessor.alameda.example.gov/'],
      ['Alameda County', 'Auditor', 'Casey R. Vance', null],
      ['Alameda County', 'Tax Collector', 'Taylor M. Brooks', 'https://tax.alameda.example.gov/'],
      ['Alpine County', 'Assessor', 'Avery L. Sutton', null],
      ['Alpine County', 'Tax Collector', 'Devon S. Parker', null],
    ]);
    expect(parsed?.unread).toEqual(['Alpine County | Auditor: Vacant']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
    }
  });

  it('fails closed when fewer than 58 counties are present', async () => {
    const html = `
      <table><tr><td>County</td><td>Assessor</td><td>Auditor</td><td>Clerk</td><td>Tax Collector</td></tr>
      <tr><td>1. Alameda</td><td>Jordan K. Mercer</td><td>Casey R. Vance</td><td>Morgan Quinn</td><td>Taylor M. Brooks</td></tr></table>
    `;
    const ctx = mockContext({ [CA_CAA_OFFICERS_URL]: { status: 200, body: html } });
    expect(await readCaCaaOfficers(ctx)).toEqual({
      kind: 'format',
      directory: CA_CAA_OFFICERS.key,
      url: CA_CAA_OFFICERS_URL,
    });
  });
});
