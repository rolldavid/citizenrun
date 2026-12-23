import { describe, expect, it } from 'vitest';
import { AR_DISTRICT_JUDGES, arDistrictUrl, parseArDistrictHtml } from './ar-district-judges.ts';
import { cleanRows } from './types.ts';

describe('ar-district-judges', () => {
  it('parses District Judge rows and skips clerks, split districts, and contact columns', () => {
    const html = `
      <table>
        <thead><tr><th>Position</th><th>Name</th><th>City</th><th>Address</th><th>Zip</th><th>Phone</th></tr></thead>
        <tbody>
          <tr><td>District Judge</td><td>Hon. Morgan Avery</td><td>Town</td><td>100 Main St</td><td>72001</td><td>501-555-0100</td></tr>
          <tr><td>Chief District Court Clerk</td><td>Jordan Ellis</td><td>Town</td><td>100 Main St</td><td>72001</td><td>501-555-0101</td></tr>
          <tr><td>District Judge</td><td>Hon. Vacant</td><td>Town</td><td>100 Main St</td><td>72001</td><td>501-555-0102</td></tr>
        </tbody>
      </table>
    `;

    const parsed = parseArDistrictHtml(html, 1, {
      sourceUrl: arDistrictUrl(1),
      readOn: '2026-12-23',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(1);
    expect(cleaned.rows[0]?.directory).toBe(AR_DISTRICT_JUDGES.key);
    expect(cleaned.rows[0]?.unit).toEqual({
      state: 'AR',
      name: 'Arkansas',
      kind: null,
      county: null,
    });
    expect(cleaned.rows[0]?.officeTitle).toBe('State District Judge, District 1');
    expect(cleaned.rows[0]?.holder?.full).toBe('Morgan Avery');

    // Split districts (6, 18, 22) return null.
    expect(
      parseArDistrictHtml(html, 6, { sourceUrl: arDistrictUrl(6), readOn: '2026-12-23' }),
    ).toBeNull();
  });
});
