import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NY_37_BOCES,
  NY_BOCES_DIRECTORY_URL,
  NY_BOCES_SCHOOL_BOARDS_KEY,
  SOURCE_IDS,
  normalizeNyComponentDistrictName,
  parseNyBocesSchoolBoardsCsv,
  parseNyBocesSchoolBoardsHtml,
  parseNyBocesSchoolBoardsJson,
  readNyBocesSchoolBoards,
} from './ny-boces-school-boards.ts';

function mockStreamCtx(body: string, url = NY_BOCES_DIRECTORY_URL): RunContext {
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

describe('New York 37 BOCES component school district board parser', () => {
  it('registers all 37 NY BOCES regions and rejects non-component BOCES cooperative boards', () => {
    expect(SOURCE_IDS).toEqual(['ny-boces-school-boards']);
    expect(NY_37_BOCES).toHaveLength(37);
    expect(normalizeNyComponentDistrictName('Maple Valley CSD')).toBe(
      'Maple Valley Central School District',
    );
    expect(normalizeNyComponentDistrictName('Cedar Brook UFSD')).toBe(
      'Cedar Brook Union Free School District',
    );
    expect(normalizeNyComponentDistrictName('Monroe 1 BOCES')).toBeNull();
  });

  it('parses BOCES HTML component rosters, excludes Superintendents, District Clerks, and BOCES boards, and strips PII', () => {
    const html = `
      <main>
        <table>
          <thead>
            <tr><th>District</th><th>County</th><th>Board Member</th><th>Role</th><th>Term End</th><th>Email</th><th>Phone</th></tr>
          </thead>
          <tbody>
            <tr><td>Maple Valley CSD</td><td>Monroe</td><td>Avery Sample</td><td>President</td><td>2028</td><td>pres@example.invalid</td><td>585-555-0101</td></tr>
            <tr><td>Maple Valley CSD</td><td>Monroe</td><td>Jordan Example</td><td>Vice President</td><td>2027</td><td>vp@example.invalid</td><td>585-555-0102</td></tr>
            <tr><td>Maple Valley CSD</td><td>Monroe</td><td>Casey Fixture</td><td>Trustee</td><td>2029</td><td>trustee@example.invalid</td><td>585-555-0103</td></tr>
            <tr><td>Maple Valley CSD</td><td>Monroe</td><td>Dr. Morgan Staff</td><td>Superintendent</td><td></td><td>supt@example.invalid</td><td>585-555-0104</td></tr>
            <tr><td>Maple Valley CSD</td><td>Monroe</td><td>Riley Helper</td><td>District Clerk</td><td></td><td>clerk@example.invalid</td><td>585-555-0105</td></tr>
            <tr><td>Monroe 1 BOCES</td><td>Monroe</td><td>Quinn Cooperative</td><td>President</td><td>2028</td><td>boces@example.invalid</td><td>585-555-0106</td></tr>
          </tbody>
        </table>
      </main>`;

    const parsed = parseNyBocesSchoolBoardsHtml(html, { readOn: '2026-12-30' });
    expect(parsed.districtsParsed).toBe(1);
    expect(parsed.excludedStaffCount).toBe(2);
    expect(parsed.excludedBocesBoardCount).toBe(1);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows.map((r) => [r.unit.name, r.role, r.holder?.full, r.termEnd])).toEqual([
      ['Maple Valley Central School District', 'President', 'Avery Sample', '2028'],
      ['Maple Valley Central School District', 'Vice President', 'Jordan Example', '2027'],
      ['Maple Valley Central School District', null, 'Casey Fixture', '2029'],
    ]);
    expect(JSON.stringify(parsed)).not.toContain('example.invalid');
    expect(JSON.stringify(parsed)).not.toContain('555-0101');
  });

  it('parses BOCES CSV and JSON directories via readNyBocesSchoolBoards', async () => {
    const csv = [
      'District,County,MemberName,Role,TermEnd,Website,Email',
      'Cedar Brook UFSD,Suffolk,Taylor Demo,President,2028,https://cedarbrook.k12.ny.us,info@example.invalid',
      'Cedar Brook UFSD,Suffolk,Dana Staff,District Treasurer,2028,https://cedarbrook.k12.ny.us,treas@example.invalid',
    ].join('\n');
    const csvParsed = parseNyBocesSchoolBoardsCsv(csv, { readOn: '2026-12-30' });
    expect(csvParsed.rows).toHaveLength(1);
    expect(csvParsed.rows[0]?.unit.name).toBe('Cedar Brook Union Free School District');

    const json = JSON.stringify({
      districts: [
        {
          district_name: 'Riverview Central School District',
          county: 'Onondaga',
          board_members: [
            { name: 'Alex Mockton', role: 'Trustee', term_end: '2028' },
            { name: 'Pat Admin', role: 'District Clerk' },
          ],
        },
      ],
    });
    expect(parseNyBocesSchoolBoardsJson(json, { readOn: '2026-12-30' }).rows).toHaveLength(1);

    const read = await readNyBocesSchoolBoards(mockStreamCtx(json));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(NY_BOCES_SCHOOL_BOARDS_KEY);
      expect(read.rows).toHaveLength(1);
    }
  });
});
