import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  SOURCE_IDS,
  WI_12_CESAS,
  WI_CESA_NETWORK_URL,
  WI_CESA_SCHOOL_BOARDS_KEY,
  normalizeWiDistrictName,
  parseWiCesaBoardRole,
  parseWiCesaSchoolBoardsCsv,
  parseWiCesaSchoolBoardsHtml,
  parseWiCesaSchoolBoardsJson,
  readWiCesaSchoolBoards,
} from './wi-cesa-school-boards.ts';

function mockStreamCtx(body: string, url = WI_CESA_NETWORK_URL): RunContext {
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

describe('Wisconsin 12 CESA school board directory parser', () => {
  it('registers all 12 WI CESAs and treats Clerk and Treasurer as elected board members under Wis. Stat. § 120.05', () => {
    expect(SOURCE_IDS).toEqual(['wi-cesa-school-boards']);
    expect(WI_12_CESAS).toHaveLength(12);
    expect(normalizeWiDistrictName('School District of Maple')).toBe('Maple School District');
    expect(parseWiCesaBoardRole('President')).toEqual({ role: 'President', exclude: false });
    expect(parseWiCesaBoardRole('Vice President')).toEqual({
      role: 'Vice President',
      exclude: false,
    });
    expect(parseWiCesaBoardRole('Clerk')).toEqual({ role: 'Clerk', exclude: false });
    expect(parseWiCesaBoardRole('Treasurer')).toEqual({ role: 'Treasurer', exclude: false });
    expect(parseWiCesaBoardRole('Member')).toEqual({ role: null, exclude: false });
    expect(parseWiCesaBoardRole('District Administrator')).toEqual({ role: null, exclude: true });
    expect(parseWiCesaBoardRole('Board Secretary')).toEqual({ role: null, exclude: true });
  });

  it('parses CESA HTML tables keeping President, VP, Clerk, Treasurer, Member while rejecting staff and oversized boards', () => {
    const html = `
      <main>
        <table>
          <thead>
            <tr><th>District</th><th>CESA</th><th>Member</th><th>Role</th><th>Term Ends</th><th>Email</th><th>Phone</th></tr>
          </thead>
          <tbody>
            <tr><td>School District of Pinewood</td><td>CESA 6</td><td>Avery Sample</td><td>President</td><td>2028</td><td>pres@example.invalid</td><td>920-555-0101</td></tr>
            <tr><td>School District of Pinewood</td><td>CESA 6</td><td>Jordan Example</td><td>Vice President</td><td>2027</td><td>vp@example.invalid</td><td>920-555-0102</td></tr>
            <tr><td>School District of Pinewood</td><td>CESA 6</td><td>Casey Fixture</td><td>Clerk</td><td>2028</td><td>clerk@example.invalid</td><td>920-555-0103</td></tr>
            <tr><td>School District of Pinewood</td><td>CESA 6</td><td>Morgan Demo</td><td>Treasurer</td><td>2029</td><td>treas@example.invalid</td><td>920-555-0104</td></tr>
            <tr><td>School District of Pinewood</td><td>CESA 6</td><td>Taylor Mockton</td><td>Member</td><td>2027</td><td>mem@example.invalid</td><td>920-555-0105</td></tr>
            <tr><td>School District of Pinewood</td><td>CESA 6</td><td>Dr. Riley Staff</td><td>District Administrator</td><td></td><td>supt@example.invalid</td><td>920-555-0106</td></tr>
            <tr><td>School District of Pinewood</td><td>CESA 6</td><td>Quinn Helper</td><td>Board Secretary</td><td></td><td>sec@example.invalid</td><td>920-555-0107</td></tr>
          </tbody>
        </table>
      </main>`;

    const parsed = parseWiCesaSchoolBoardsHtml(html, { readOn: '2026-12-30' });
    expect(parsed.districtsParsed).toBe(1);
    expect(parsed.excludedStaffCount).toBe(2);
    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.map((r) => [r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Avery Sample', 'President', '2028'],
      ['Jordan Example', 'Vice President', '2027'],
      ['Casey Fixture', 'Clerk', '2028'],
      ['Morgan Demo', 'Treasurer', '2029'],
      ['Taylor Mockton', null, '2027'],
    ]);
    expect(JSON.stringify(parsed)).not.toContain('example.invalid');
    expect(JSON.stringify(parsed)).not.toContain('555-0101');
  });

  it('rejects oversized boards (> 9 members) and parses CSV/JSON via readWiCesaSchoolBoards', async () => {
    const oversizedCsv = [
      'District,CESA,MemberName,Role,TermEnd',
      ...Array.from(
        { length: 10 },
        (_, idx) =>
          `TooBig School District,CESA 2,Alex Person${String.fromCharCode(65 + idx)},Member,2028`,
      ),
      'Cedar Grove School District,CESA 7,Avery One,President,2028',
      'Cedar Grove School District,CESA 7,Jordan Two,Clerk,2028',
      'Cedar Grove School District,CESA 7,Casey Three,Treasurer,2028',
    ].join('\n');

    const csvParsed = parseWiCesaSchoolBoardsCsv(oversizedCsv, { readOn: '2026-12-30' });
    expect(csvParsed.rejectedOversizedDistricts).toEqual(['TooBig School District']);
    expect(csvParsed.districtsParsed).toBe(1);
    expect(csvParsed.rows).toHaveLength(3);

    const json = JSON.stringify({
      districts: [
        {
          district_name: 'Birch Creek School District',
          cesa: 'CESA 10',
          board_members: [
            { name: 'Avery Alpha', role: 'President', term_end: '2028' },
            { name: 'Jordan Beta', role: 'Clerk', term_end: '2028' },
            { name: 'Casey Gamma', role: 'Treasurer', term_end: '2029' },
          ],
        },
      ],
    });
    expect(parseWiCesaSchoolBoardsJson(json, { readOn: '2026-12-30' }).rows).toHaveLength(3);

    const read = await readWiCesaSchoolBoards(mockStreamCtx(json));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(WI_CESA_SCHOOL_BOARDS_KEY);
      expect(read.rows).toHaveLength(3);
    }
  });
});
