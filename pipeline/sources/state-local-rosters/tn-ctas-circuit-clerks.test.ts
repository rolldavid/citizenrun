import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TN_CTAS_CIRCUIT_CLERKS,
  TN_CTAS_CIRCUIT_CLERKS_URL,
  parseTnCtasCircuitClerksHtml,
  readTnCtasCircuitClerks,
  tnCtasCircuitClerkTitle,
} from './tn-ctas-circuit-clerks.ts';

function mockContext(body: string): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: 'mock:tn-ctas',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Tennessee CTAS circuit court clerks adapter', () => {
  it('maps circuit court clerk rows to canonical Tennessee template titles', () => {
    expect(tnCtasCircuitClerkTitle('Anderson County', 'Circuit Court Clerk')).toBe(
      'Anderson County Circuit Court Clerk',
    );
    expect(tnCtasCircuitClerkTitle('Anderson County', 'County Clerk')).toBeNull();
  });

  it('parses table rows, canonicalizes county names, and excludes contact columns', () => {
    const html = `
      <table><tbody>
        <tr>
          <td class="views-field-field-county">DeKalb</td>
          <td class="views-field-title"><a href="/official/a">Jordan Mercer</a></td>
          <td class="views-field-field-zip-preferred">100 Main St, Smithville, TN 37166</td>
          <td class="views-field-field-phone">(615) 555-0101</td>
          <td class="views-field-field-email">mercer@example.gov</td>
        </tr>
        <tr>
          <td class="views-field-field-county">Anderson</td>
          <td class="views-field-title"><a href="/official/b">Taylor Brooks</a></td>
        </tr>
      </tbody></table>
    `;
    const parsed = parseTnCtasCircuitClerksHtml(
      html,
      { sourceUrl: TN_CTAS_CIRCUIT_CLERKS_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Anderson County', 'Circuit Court Clerk', 'Taylor Brooks'],
      ['DeKalb County', 'Circuit Court Clerk', 'Jordan Mercer'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Main St');
    }
  });

  it('fails closed when fewer than minimum expected counties are returned', async () => {
    const html = `<table><tbody><tr><td class="views-field-field-county">Anderson</td><td class="views-field-title">Jordan Mercer</td></tr></tbody></table>`;
    const res = await readTnCtasCircuitClerks(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: TN_CTAS_CIRCUIT_CLERKS.key,
      url: TN_CTAS_CIRCUIT_CLERKS_URL,
    });
  });
});
