import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  MT_SCHOOL_2027_CALENDAR,
  parseMtDistrictElectionNoticeHtml,
  parseMtYellowstoneSchoolWorkbook,
} from './parse.ts';

describe('Montana 2027 school trustee filing workbook and notice parsers', () => {
  it('parses Yellowstone County Excel district tabs, excludes struck/hidden rows, and never infers zero from blank tabs', async () => {
    const wb = new ExcelJS.Workbook();
    const cover = wb.addWorksheet('Cover');
    cover.getCell('B1').value = '2027 SCHOOL DISTRICT FILINGS';
    cover.getCell('B3').value = 'Filing Opens 12/10/2026';
    cover.getCell('B6').value = 'Regular Close 2/8/27';
    cover.getCell('B9').value = 'Write-in Close 3/1/27';

    const billings = wb.addWorksheet('Billings #2');
    billings.getCell('A1').value = 'BILLINGS SCHOOL DISTRICT #2 TRUSTEES';
    billings.getCell('B4').value = 'Elementary SMD #4 Trustee - 3-year term';
    billings.getCell('B5').value = 'Elementary SMD #6 Trustee - 3-year term';
    billings.getCell('B6').value = 'High School District A Trustee - 3-year term';
    billings.getCell('A9').value = 'CANDIDATE NAME';
    billings.getCell('B9').value = 'POSITION';
    billings.getCell('A10').value = 'Elena Brooks';
    billings.getCell('B10').value = 'SMD#4';
    // Struck-through withdrawn entry must be skipped.
    billings.getCell('A11').value = 'Jordan Withdrawn';
    billings.getCell('B11').value = 'SMD#4';
    billings.getCell('A11').font = { strike: true };
    // Hidden row must be skipped.
    billings.getCell('A12').value = 'Sam Hidden';
    billings.getCell('B12').value = 'SMD#6';
    billings.getRow(12).hidden = true;
    billings.getCell('A15').value = 'For up-to-date filings contact the district clerk.';

    const indep = wb.addWorksheet('Independent #52');
    indep.getCell('A1').value = 'INDEPENDENT SCHOOL DISTRICT #52 TRUSTEES';
    indep.getCell('B3').value = 'Elementary (2) Trustees - 3-year term';
    indep.getCell('B4').value = 'Elementary (1) Trustee - 1-year unexpired term';
    indep.getCell('A6').value = 'CANDIDATE NAME';
    indep.getCell('A7').value = 'Avery Patel';
    indep.getCell('A10').value = 'For up-to-date filings contact the district clerk.';

    const blankTab = wb.addWorksheet('Blue Creek #3');
    blankTab.getCell('A1').value = 'BLUE CREEK SCHOOL DISTRICT #3 TRUSTEES';
    blankTab.getCell('B3').value = 'Elementary (2) Trustees - 3-year term';
    blankTab.getCell('A5').value = 'CANDIDATE NAME';
    blankTab.getCell('A10').value = 'For up-to-date filings contact the district clerk.';

    const arrayBuf = await wb.xlsx.writeBuffer();
    const parsed = await parseMtYellowstoneSchoolWorkbook(new Uint8Array(arrayBuf));
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    expect(parsed.skippedStruckOrHidden).toBe(2);
    expect(parsed.openings.reduce((acc, o) => acc + o.openings, 0)).toBe(8);
    expect(parsed.openings.some((o) => o.unexpired && o.termYears === 1)).toBe(true);
    expect(parsed.candidates.map((c) => [c.tabTitle, c.candidateName, c.positionLabel])).toEqual([
      ['Billings #2', 'Elena Brooks', 'Elementary SMD #4'],
      ['Independent #52', 'Avery Patel', 'elementary'],
    ]);
    expect(parsed.tabs.find((t) => t.tabTitle === 'Blue Creek #3')?.watchStatus).toBe(
      'blank_tab_verify_district_clerk',
    );
    expect(MT_SCHOOL_2027_CALENDAR.withdrawalCloses).toBe('2027-02-08');
    expect(MT_SCHOOL_2027_CALENDAR.writeInCloses).toBe('2027-03-01');
  });

  it('parses Grass Range elementary trustee openings while ignoring high school general fund levy resolutions', () => {
    const html = `
      <div>
        <h2>Grass Range Public Schools 2027 Election Notice</h2>
        <p>Filing closes February 8, 2027 at 5:00 p.m. Write-in declarations close March 1, 2027.</p>
        <p>ELEMENTARY District 27: (2) TRUSTEES for three-year terms.</p>
        <p>High School General Fund Mill Levy Resolution for operational support.</p>
      </div>
    `;
    const parsed = parseMtDistrictElectionNoticeHtml(html);
    expect(parsed.openings).toEqual([
      { positionLabel: 'elementary', openings: 2, termYears: 3, unexpired: false },
    ]);
    expect(parsed.ignoredLevyMeasures).toBe(1);
    expect(parsed.filingCloseMentioned).toBe('2027-02-08');
    expect(parsed.writeInCloseMentioned).toBe('2027-03-01');
  });
});
