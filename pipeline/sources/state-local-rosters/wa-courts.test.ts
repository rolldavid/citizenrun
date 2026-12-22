import { describe, expect, it } from 'vitest';
import { WA_COUNTY_PAGES, parseWaCountyCourtHtml } from './wa-courts.ts';

describe('wa-courts', () => {
  it('extracts single-seat Superior Court and county District Court judges while ignoring administrators and phone cells', () => {
    const adams = WA_COUNTY_PAGES.find((p) => p.county === 'Adams');
    if (!adams) throw new Error('expected Adams county page');
    const html = `
      <table>
        <tr class="bgheader"><td colspan="3">Superior Court</td></tr>
        <tr><td>K. Avery Mercer, Judge</td><td></td><td>509-555-0100</td></tr>
        <tr><td>Robin Vance, Administrator</td><td></td><td>509-555-0101</td></tr>
        <tr class="bgheader"><td colspan="3">County Clerk</td></tr>
        <tr><td>Casey Hale, County Clerk</td><td></td><td>509-555-0102</td></tr>
        <tr class="bgheader"><td colspan="3">District Court</td></tr>
        <tr><td>Jordan B. Ellis, Judge</td><td></td><td>509-555-0103</td></tr>
        <tr><td>Morgan Tate, Commissioner</td><td></td><td>509-555-0104</td></tr>
      </table>
    `;
    const result = parseWaCountyCourtHtml(html, adams, {
      sourceUrl: 'https://www.courts.wa.gov/court_dir/orgs/124.html',
      readOn: '2026-12-22',
    });
    expect(result?.rows).toHaveLength(2);
    expect(
      result?.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      [null, 'Washington', 'Superior Court Judge, Adams County', 'K. Avery Mercer'],
      ['county', 'Adams County', 'Adams County District Court Judge', 'Jordan B. Ellis'],
    ]);
  });

  it('skips multi-seat Superior Court sections while retaining District Court judges', () => {
    const king = WA_COUNTY_PAGES.find((p) => p.county === 'King');
    if (!king) throw new Error('expected King county page');
    const html = `
      <table>
        <tr class="bgheader"><td colspan="3">Superior Court</td></tr>
        <tr><td>Taylor Brooks, Judge</td><td></td><td>206-555-0100</td></tr>
        <tr class="bgheader"><td colspan="3">District Court</td></tr>
        <tr><td>Quinn Foster, Presiding Judge</td><td></td><td>206-555-0101</td></tr>
      </table>
    `;
    const result = parseWaCountyCourtHtml(html, king, {
      sourceUrl: 'https://www.courts.wa.gov/court_dir/orgs/190.html',
      readOn: '2026-12-22',
    });
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows[0]?.officeTitle).toBe('King County District Court Judge');
    expect(result?.rows[0]?.holder?.full).toBe('Quinn Foster');
  });
});
