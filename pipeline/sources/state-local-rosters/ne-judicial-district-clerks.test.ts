import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NE_DISTRICT_CLERKS_URL,
  NE_JUDICIAL_DISTRICT_CLERKS,
  neJudicialDistrictClerkTitle,
  parseNeJudicialDistrictClerksHtml,
  readNeJudicialDistrictClerks,
} from './ne-judicial-district-clerks.ts';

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
          cacheKey: 'mock:ne-clerks',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Nebraska Judicial Branch district court clerks adapter', () => {
  it('maps district clerk rows to canonical Nebraska template titles', () => {
    expect(neJudicialDistrictClerkTitle('Otoe County', 'Clerk of the District Court')).toBe(
      'Otoe County Clerk of the District Court',
    );
    expect(neJudicialDistrictClerkTitle('Otoe County', 'Assessor')).toBeNull();
  });

  it('parses district court clerk rows, excludes interim clerks, and strips contact fields', () => {
    const html = `
      <table><tbody>
        <tr>
          <td class="views-field-field-court-clerk">
            <div class="field--name-field-name">Jordan Mercer</div>
            <div class="field--name-field-email"><a href="mailto:mercer@example.gov">Email</a></div>
          </td>
          <td class="views-field-field-county">Scotts Bluff</td>
          <td class="views-field-field-phone">308-555-0100</td>
        </tr>
        <tr>
          <td class="views-field-field-court-clerk">
            <div class="field--name-field-name">Taylor Brooks, Interim</div>
          </td>
          <td class="views-field-field-county">Banner</td>
        </tr>
      </tbody></table>
    `;
    const parsed = parseNeJudicialDistrictClerksHtml(
      html,
      { sourceUrl: NE_DISTRICT_CLERKS_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Scotts Bluff County', 'Clerk of the District Court', 'Jordan Mercer'],
    ]);
    expect(parsed?.unread).toEqual(['Banner County | Taylor Brooks, Interim']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
    }
  });

  it('fails closed when fewer than minimum expected counties are returned', async () => {
    const html = `<table><tbody><tr><td class="views-field-field-court-clerk"><div class="field--name-field-name">Jordan Mercer</div></td><td class="views-field-field-county">Otoe</td></tr></tbody></table>`;
    const res = await readNeJudicialDistrictClerks(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: NE_JUDICIAL_DISTRICT_CLERKS.key,
      url: NE_DISTRICT_CLERKS_URL,
    });
  });
});
