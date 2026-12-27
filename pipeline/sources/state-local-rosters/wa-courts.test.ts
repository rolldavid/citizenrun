import { describe, expect, it } from 'vitest';
import {
  WA_COUNTY_PAGES,
  WA_SUPERIOR_COURT_SEAT_COUNTS,
  parseWaCountyCourtHtml,
  parseWaSuperiorBenchWithPositions,
} from './wa-courts.ts';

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

  it('parses King County 58-seat Superior Court across courthouse and annex sections with joined positions', () => {
    expect(WA_SUPERIOR_COURT_SEAT_COUNTS['King']).toBe(58);
    const html = `
      <table>
        <tr class="bgheader"><td colspan="3">Superior Court</td></tr>
        <tr><td>Avery Stone, Presiding Judge</td><td></td><td>206-555-0100</td></tr>
        <tr><td>Jordan Reed, Commissioner</td><td></td><td>206-555-0101</td></tr>
        <tr class="bgheader"><td colspan="3">Maleng Regional Justice Center</td></tr>
        <tr><td>Casey Lin, Judge</td><td></td><td>206-555-0102</td></tr>
        <tr class="bgheader"><td colspan="3">Family Law Annex</td></tr>
        <tr><td>Robin Shaw, Judge</td><td></td><td>206-555-0103</td></tr>
        <tr><td>Casey Lin, Judge</td><td></td><td>206-555-0104</td></tr>
      </table>
    `;
    const positions = new Map([
      ['avery stone', 1],
      ['casey lin', 24],
      ['robin shaw', 58],
    ]);
    const rows = parseWaSuperiorBenchWithPositions(html, 'King', {
      sourceUrl: 'https://www.courts.wa.gov/court_dir/orgs/190.html',
      readOn: '2026-12-27',
      positionByJudgeName: positions,
    });
    expect(rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Superior Court Judge, King County, Position 1', 'Position 1', 'Avery Stone'],
      ['Superior Court Judge, King County, Position 24', 'Position 24', 'Casey Lin'],
      ['Superior Court Judge, King County, Position 58', 'Position 58', 'Robin Shaw'],
    ]);
  });
});
