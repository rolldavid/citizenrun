import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OK_DAC_ATTORNEYS,
  OK_DAC_ATTORNEYS_URL,
  okDacDistrictTitle,
  parseOkDacAttorneysHtml,
  readOkDacAttorneys,
} from './ok-dac-attorneys.ts';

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

describe('Oklahoma DAC district attorneys adapter', () => {
  it('maps district labels to canonical Oklahoma DA titles', () => {
    expect(okDacDistrictTitle('District 1')).toBe('District Attorney, District 1');
    expect(okDacDistrictTitle('District 27')).toBe('District Attorney, District 27');
    expect(okDacDistrictTitle('District 28')).toBeNull();
    expect(okDacDistrictTitle('Ward 1')).toBeNull();
  });

  it('parses the District Attorney table and skips vacant seats', () => {
    const html = `
      <html><body>
        <table>
          <tr><th>District</th><th>District Attorney</th><th>Counties Served</th></tr>
          <tr><td>1</td><td>Jordan K. Mercer</td><td>Beaver, Cimarron, Harper, Texas</td></tr>
          <tr><td>14</td><td>Casey R. Vance</td><td>Tulsa</td></tr>
          <tr><td>27</td><td>Vacant</td><td>Adair, Cherokee, Sequoyah, Wagoner</td></tr>
        </table>
      </body></html>
    `;

    const parsed = parseOkDacAttorneysHtml(
      html,
      { sourceUrl: OK_DAC_ATTORNEYS_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.selection]),
    ).toEqual([
      [
        'District Attorney District 1',
        'District Attorney',
        'District 1',
        'Jordan K. Mercer',
        'elected',
      ],
      [
        'District Attorney District 14',
        'District Attorney',
        'District 14',
        'Casey R. Vance',
        'elected',
      ],
    ]);
    expect(parsed?.unread).toEqual(['District 27 | Vacant']);
  });

  it('fails closed when the table does not contain all 27 districts', async () => {
    const html = `
      <table>
        <tr><th>District</th><th>District Attorney</th><th>Counties Served</th></tr>
        <tr><td>1</td><td>Jordan K. Mercer</td><td>Beaver, Texas</td></tr>
      </table>
    `;
    const ctx = mockContext({ [OK_DAC_ATTORNEYS_URL]: { status: 200, body: html } });
    expect(await readOkDacAttorneys(ctx)).toEqual({
      kind: 'format',
      directory: OK_DAC_ATTORNEYS.key,
      url: OK_DAC_ATTORNEYS_URL,
    });
  });
});
