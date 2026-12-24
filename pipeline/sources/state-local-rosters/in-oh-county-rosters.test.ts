import { describe, expect, it } from 'vitest';
import {
  OH_CCAO_HOME_URL,
  findOhCcaoRosterPdfUrl,
  ohCcaoCountyOfficialTitle,
  parseOhCcaoRosterText,
} from './oh-ccao-county-officials.ts';
import { cleanRows } from './types.ts';

describe('Ohio CCAO county rosters', () => {
  it('discovers the CCAO roster PDF and parses statutory and charter county officials with zero contact leakage', () => {
    const homeHtml = `
      <a href="/aws/CCAO/asset_manager/get_file/944850?ver=43">2026 CCAO Roster</a>
      <a href="/aws/CCAO/asset_manager/get_file/900001?ver=1">2025 CCAO Roster</a>
    `;
    expect(findOhCcaoRosterPdfUrl(homeHtml, OH_CCAO_HOME_URL)).toBe(
      'https://ccao.org/aws/CCAO/asset_manager/get_file/944850?ver=43',
    );

    const pdfText = [
      `
ADAMS COUNTY
POPULATION: 27,477 COUNTY GENERAL FUND: $10,000,000
110 W MAIN ST • WEST UNION, OH 45693
COMMISSIONERS
Pat Admin, Administrator - (937) 555-0100 - admin@example.gov
OTHER ELECTED OFFICIALS
AUDITOR - Morgan Avery (R)
CLERK OF COURTS - Jordan Ellis (R)
CORONER - Taylor Brooks, M.D. (R)
ENGINEER - Casey Vance, P.E., P.S. (R)
PROSECUTING ATTORNEY - Riley Mercer (R)
RECORDER - Devon Quinn (R)
SHERIFF - Avery Holloway (R)
TREASURER - Skyler Parker (R)
Morgan R.
Holloway, (R), Pres.
110 W Main St
West Union, OH 45693
B. Ph. (937) 555-0101
H. Ph. (937) 555-0102
comm1@example.gov
Robin Vance,
(D)
110 W Main St
`,
      `
SUMMIT COUNTY
EXECUTIVE OFFICE - FLOOR 8
Ilene Sample, (D)
175 S Main St, Floor 8
Akron, OH 44308
B. Ph. (330) 555-0110
Alex District, (D)
District 1
Jamie AtLarge, (R)
At Large
OTHER ELECTED OFFICIALS
CLERK OF COURTS - Sam Clerk (D)
CORONER - Appointed Person (D)
FISCAL OFFICER - Pat Fiscal (D)
`,
      `
CCAO MEMBERS
Ignore, Alphabetical
`,
    ].join('\f');

    const parsed = parseOhCcaoRosterText(pdfText, {
      sourceUrl: 'https://ccao.org/aws/CCAO/asset_manager/get_file/944850?ver=43',
      readOn: '2026-12-23',
    });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(parsed?.unread).toEqual([]);

    const adams = cleaned.rows.filter((r) => r.unit.name === 'Adams County');
    expect(adams).toHaveLength(10);
    expect(adams.find((r) => r.holder?.full === 'Morgan R. Holloway')?.role).toBe('President');
    expect(adams.find((r) => r.officeTitle === 'Coroner')?.holder?.full).toBe('Taylor Brooks');

    const summit = cleaned.rows.filter((r) => r.unit.name === 'Summit County');
    expect(
      summit.map((r) => [
        ohCcaoCountyOfficialTitle(r.unit.name, r.officeTitle ?? '', r.seat),
        r.holder?.full,
      ]),
    ).toEqual([
      ['Summit County Clerk of the Court of Common Pleas', 'Sam Clerk'],
      ['Summit County Council, At Large', 'Jamie AtLarge'],
      ['Summit County Council, District 1', 'Alex District'],
      ['Summit County Executive', 'Ilene Sample'],
      ['Summit County Fiscal Officer', 'Pat Fiscal'],
    ]);
  });
});
