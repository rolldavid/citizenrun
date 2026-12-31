import { describe, expect, it } from 'vitest';
import {
  loadVerifiedBoardSizes,
  verifiedBoardSizesForState,
} from '../../stages/expand/board-sizes.ts';
import {
  WY_LARAMIE1_BOARD_URL,
  parseExcelWithdrawalDate,
  parseWyLaramieClerkCandidateRows,
  parseWySchoolBoardHtml,
} from './wy-school-districts.ts';

describe('Wyoming school district rosters and Laramie clerk candidate workbook', () => {
  it('separates Laramie 1 triad areas from at-large seats and excludes charter boards and staff', () => {
    const html = `
      <html><body>
        <div class="trustee-card"><h3>Alex One</h3><span class="area">South Triad Area 1</span><span class="role">Chair</span><span class="term">December 2030</span></div>
        <div class="trustee-card"><h3>Jordan Two</h3><span class="area">East Triad Area 2</span><span class="term">December 2030</span></div>
        <div class="trustee-card"><h3>Casey Three</h3><span class="area">Central Triad Area 3</span><span class="term">December 2028</span></div>
        <div class="trustee-card"><h3>Morgan Four</h3><span class="area">At-Large</span><span class="role">Clerk</span><span class="term">December 2030</span></div>
        <div class="trustee-card"><h3>Taylor Five</h3><span class="area">At-Large</span><span class="role">Treasurer</span><span class="term">December 2030</span></div>
        <div class="trustee-card"><h3>Riley Six</h3><span class="area">At-Large</span><span class="term">December 2028</span></div>
        <div class="trustee-card"><h3>Avery Seven</h3><span class="area">At-Large</span><span class="term">December 2028</span></div>
        <div class="superintendent-column"><div class="trustee-card"><h3>Pat Supt</h3><span class="role">Superintendent</span></div></div>
        <div class="charter-school-board"><div class="trustee-card"><h3>Sam Charter</h3><span class="role">Charter Board</span></div></div>
      </body></html>
    `;

    const parsed = parseWySchoolBoardHtml(html, {
      districtName: 'Laramie County School District No. 1',
      county: 'Laramie',
      sourceUrl: WY_LARAMIE1_BOARD_URL,
      readOn: '2026-12-30',
      authorizedSeats: 7,
    });

    expect(parsed.rows).toHaveLength(7);
    expect(parsed.rows.filter((r) => r.seat === 'At-Large')).toHaveLength(4);
    expect(
      parsed.rows
        .filter((r) => r.seat !== 'At-Large')
        .map((r) => [r.seat, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Central Triad Area 3', 'Casey Three', '2028-12'],
      ['East Triad Area 2', 'Jordan Two', '2030-12'],
      ['South Triad Area 1', 'Alex One', '2030-12'],
    ]);
    // Chair, Clerk, Treasurer stay roles on the 7 seats, never extra seats.
    expect(parsed.rows.find((r) => r.holder?.full === 'Alex One')?.role).toBe('Chair');
  });

  it('keeps Sublette 9 2-year unexpired remainder within the 5-seat board without creating a 6th seat', () => {
    const html = `
      <table><tbody>
        <tr><td>Alex First</td><td>Trustee</td><td>2026-2030</td></tr>
        <tr><td>Jordan Second</td><td>Trustee</td><td>2026-2030</td></tr>
        <tr><td>Casey Third</td><td>Trustee</td><td>2024-2028</td></tr>
        <tr><td>Morgan Fourth</td><td>Trustee</td><td>2024-2028</td></tr>
        <tr><td>Taylor Short</td><td>Trustee</td><td>2026-2028</td></tr>
      </tbody></table>
    `;
    const parsed = parseWySchoolBoardHtml(html, {
      districtName: 'Sublette County School District No. 9',
      county: 'Sublette',
      sourceUrl:
        'https://www.sublette9.org/apps/pages/index.jsp?pREC_ID=2685328&type=d&uREC_ID=4445746',
      readOn: '2026-12-30',
      authorizedSeats: 5,
    });

    expect(parsed.rows).toHaveLength(5);
    expect(parsed.shortRemainderCount).toBe(1);
    expect(parsed.rows.find((r) => r.holder?.full === 'Taylor Short')).toMatchObject({
      termStart: '2026',
      termEnd: '2028',
      bodySize: 5,
    });
  });

  it('parses Laramie clerk workbook columns A, B, G only, converts Excel serial withdrawal dates, and flags cross-county Chugwater', () => {
    expect(parseExcelWithdrawalDate(46258)).toBe('2026-08-24');
    expect(parseExcelWithdrawalDate('')).toBeNull();

    const parsed = parseWyLaramieClerkCandidateRows([
      ['Office', 'Ballot Name', 'Address', 'City', 'Phone', 'Email', 'Withdrawn Date'],
      [
        'Laramie County School District 1 - South Triad Area 1',
        'Alex One',
        'PRIVATE_ADDR',
        'Cheyenne',
        '307-555-0100',
        'private@example.test',
        '',
      ],
      [
        'Laramie County School District 2 - Area D',
        'Jordan Withdrew',
        'PRIVATE_ADDR_2',
        'Pine Bluffs',
        '307-555-0101',
        'private2@example.test',
        46258,
      ],
      [
        'Laramie County Conservation District - Rural 2-Year',
        'Casey Rural',
        'PRIVATE_ADDR_3',
        'Burns',
        '307-555-0102',
        'private3@example.test',
        '',
      ],
      [
        'Chugwater Fire Protection District',
        'Morgan CrossCounty',
        'PRIVATE_ADDR_4',
        'Chugwater',
        '307-555-0103',
        'private4@example.test',
        '',
      ],
    ]);

    expect(parsed).toHaveLength(4);
    expect(JSON.stringify(parsed)).not.toContain('PRIVATE_ADDR');
    expect(JSON.stringify(parsed)).not.toContain('private@example.test');
    expect(parsed[0]).toMatchObject({
      areaOrSeat: 'South Triad Area 1',
      status: 'listed_no_withdrawal',
      withdrawnOn: null,
      filingTimestamp: null,
      requiresCrossCountyCheck: false,
    });
    expect(parsed[1]).toMatchObject({
      areaOrSeat: 'Area D',
      status: 'withdrawn',
      withdrawnOn: '2026-08-24',
    });
    expect(parsed[2]).toMatchObject({ termKind: '2_year' });
    expect(parsed[3]).toMatchObject({ requiresCrossCountyCheck: true });
  });

  it('loads Laramie 1 mixed 7-seat board rule from data/board-size-rules/wy-laramie1-school-board.yaml', async () => {
    const sizes = verifiedBoardSizesForState(await loadVerifiedBoardSizes(), 'WY');
    const laramie1 = sizes.sizes.get('census:119167|school-board');
    expect(laramie1?.seats).toBe(7);
    expect(laramie1?.arrangement).toBe('mixed');
    expect(laramie1?.termYears).toBe(4);
  });
});
