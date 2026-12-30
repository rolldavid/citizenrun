import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_58_COUNTIES,
  CA_COE_DIRECTORY_URL,
  CA_COE_SCHOOL_BOARDS_KEY,
  SOURCE_IDS,
  normalizeCaCounty,
  normalizeCaDistrictName,
  normalizeCaTrusteeSeat,
  parseCaCoeSchoolBoardsCsv,
  parseCaCoeSchoolBoardsHtml,
  parseCaCoeSchoolBoardsJson,
  readCaCoeSchoolBoards,
} from './ca-coe-school-boards.ts';

function mockStreamCtx(body: string, url = CA_COE_DIRECTORY_URL): RunContext {
  const bytes = Buffer.from(body, 'utf8');
  return {
    today: '2026-12-30',
    now: new Date('2026-12-30T12:00:00Z'),
    fetcher: {
      stream: async (
        req: { readonly transientStream?: boolean },
        consume: (body: AsyncIterable<Uint8Array>) => Promise<unknown>,
      ) => {
        expect(req.transientStream).toBe(true);
        await consume(Readable.from([bytes]));
        return { kind: 'streamed', status: 200, finalUrl: url, aborted: false };
      },
    },
  } as unknown as RunContext;
}

describe('California 58 County Offices of Education school board parser', () => {
  it('registers all 58 California counties and normalizes county, district, and trustee-area labels', () => {
    expect(SOURCE_IDS).toEqual(['ca-coe-school-boards']);
    expect(CA_58_COUNTIES).toHaveLength(58);
    expect(normalizeCaCounty('Fresno County Office of Education')).toBe('Fresno');
    expect(normalizeCaCounty('Santa Clara County')).toBe('Santa Clara');
    expect(normalizeCaCounty('Not A County')).toBeNull();
    expect(normalizeCaDistrictName('Pine Valley USD')).toBe('Pine Valley Unified School District');
    expect(normalizeCaTrusteeSeat('Area 3')).toBe('Trustee Area 3');
    expect(normalizeCaTrusteeSeat('District 4')).toBe('Trustee Area 4');
    expect(normalizeCaTrusteeSeat('At Large')).toBe('At-Large');
  });

  it('parses COE HTML trustee-area tables, excludes superintendents/student reps/staff, and strips PII', () => {
    const html = `
      <main>
        <h2>Pine Valley Unified School District</h2>
        <table>
          <thead>
            <tr><th>Board Member</th><th>Role</th><th>Trustee Area</th><th>Term Ends</th><th>Email</th><th>Phone</th></tr>
          </thead>
          <tbody>
            <tr><td>Avery Sample</td><td>President</td><td>Trustee Area 1</td><td>2028</td><td>avery@example.invalid</td><td>559-555-0101</td></tr>
            <tr><td>Jordan Example</td><td>Vice President</td><td>Trustee Area 2</td><td>2026</td><td>jordan@example.invalid</td><td>559-555-0102</td></tr>
            <tr><td>Casey Fixture</td><td>Clerk</td><td>Trustee Area 3</td><td>2028</td><td>casey@example.invalid</td><td>559-555-0103</td></tr>
            <tr><td>Vacant</td><td>Member</td><td>Trustee Area 4</td><td>2028</td><td></td><td></td></tr>
            <tr><td>Dr. Morgan Staff</td><td>Superintendent</td><td></td><td></td><td>supt@example.invalid</td><td>559-555-0104</td></tr>
            <tr><td>Riley Student</td><td>Student Board Representative</td><td></td><td>2027</td><td></td><td></td></tr>
            <tr><td>Quinn Helper</td><td>Executive Assistant</td><td></td><td></td><td></td><td></td></tr>
          </tbody>
        </table>
      </main>`;

    const parsed = parseCaCoeSchoolBoardsHtml(html, {
      readOn: '2026-12-30',
      county: 'Fresno County',
    });
    expect(parsed.districtsParsed).toBe(1);
    expect(parsed.excludedStaffCount).toBe(3);
    expect(parsed.rows).toHaveLength(4);
    expect(
      parsed.rows.map((r) => [
        r.unit.county,
        r.seat,
        r.role,
        r.holder?.full ?? 'VACANT',
        r.termEnd,
      ]),
    ).toEqual([
      ['Fresno', 'Trustee Area 1', 'President', 'Avery Sample', '2028'],
      ['Fresno', 'Trustee Area 2', 'Vice President', 'Jordan Example', '2026'],
      ['Fresno', 'Trustee Area 3', 'Clerk', 'Casey Fixture', '2028'],
      ['Fresno', 'Trustee Area 4', null, 'VACANT', '2028'],
    ]);
    expect(parsed.rows[3]?.vacant).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain('example.invalid');
    expect(JSON.stringify(parsed)).not.toContain('555-0101');
  });

  it('parses COE CSV and JSON directories via readCaCoeSchoolBoards', async () => {
    const csv = [
      'District,County,MemberName,Role,TrusteeArea,TermEnd,Website,Email',
      'Oakridge ESD,Placer,Taylor Demo,President,Area 1,2028,https://oakridge.k12.ca.us,info@example.invalid',
      'Oakridge ESD,Placer,Dana Staff,Assistant Superintendent,,2028,https://oakridge.k12.ca.us,asst@example.invalid',
    ].join('\n');
    const csvParsed = parseCaCoeSchoolBoardsCsv(csv, { readOn: '2026-12-30' });
    expect(csvParsed.rows).toHaveLength(1);
    expect(csvParsed.rows[0]?.unit.name).toBe('Oakridge Elementary School District');
    expect(csvParsed.rows[0]?.unitSite).toBe('https://oakridge.k12.ca.us');

    const json = JSON.stringify({
      districts: [
        {
          district_name: 'Sierra Community College District',
          county: 'Placer',
          board_members: [
            { name: 'Alex Mockton', role: 'President', trustee_area: 'Area 2', term_end: '2028' },
            { name: 'Pat Admin', role: 'Chancellor' },
          ],
        },
      ],
    });
    const jsonParsed = parseCaCoeSchoolBoardsJson(json, { readOn: '2026-12-30' });
    expect(jsonParsed.rows).toHaveLength(1);
    expect(jsonParsed.rows[0]?.bodyName).toBe('Board of Trustees');

    const read = await readCaCoeSchoolBoards(mockStreamCtx(json));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(CA_COE_SCHOOL_BOARDS_KEY);
      expect(read.rows).toHaveLength(1);
    }
  });
});
