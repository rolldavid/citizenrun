import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { rowCarriesContact } from './types.ts';
import {
  VT_SCHOOL_BOARDS_ID,
  VT_SCHOOL_BOARD_SPECS,
  parseVtSchoolBoardHtml,
  readVtSchoolBoards,
} from './vt-school-boards.ts';

describe('vt-school-boards', () => {
  it('registers all eleven Vermont school boards with exact verified seat totals (104 seats)', () => {
    expect(VT_SCHOOL_BOARD_SPECS).toHaveLength(11);
    const totalSeats = VT_SCHOOL_BOARD_SPECS.reduce((sum, board) => sum + board.seats, 0);
    expect(totalSeats).toBe(104);
    expect(VT_SCHOOL_BOARD_SPECS.map((b) => [b.districtName, b.seats])).toEqual([
      ['Mountain Views Unified Union School District', 18],
      ['Kingdom East Unified Union School District', 15],
      ['Mount Mansfield Unified Union School District 401', 15],
      ['Burlington School District', 12],
      ['Mount Anthony UHSD 14', 11],
      ['Southwest Vermont Union Elementary School District 87', 8],
      ['Colchester School District', 5],
      ['Hartford School District', 5],
      ['St. Johnsbury School District', 5],
      ['Elmore-Morristown Unified Union School District 90', 5],
      ['Stowe School District', 5],
    ]);
  });

  it('extracts directors, roles, seats, and term years while dropping students, staff, contacts, and expired terms', () => {
    const colchester = VT_SCHOOL_BOARD_SPECS.find(
      (b) => b.districtName === 'Colchester School District',
    );
    expect(colchester).toBeDefined();
    if (colchester === undefined) return;
    const html = `
      <html><body>
        <h2>Colchester School Board</h2>
        <ul>
          <li>Avery Sample - Chair (Term Expires: March 2028) avery@example.org 802-555-0100</li>
          <li>Robin Example - Vice Chair (Term Expires: March 2028)</li>
          <li>Casey Brooks - Clerk (Term Expires: March 2027)</li>
          <li>Jordan Former - Member (Term Expires: March 2026)</li>
          <li>Morgan Youth - Student Representative (Term Expires: June 2027)</li>
          <li>Pat Leader - Superintendent of Schools</li>
          <li>Taylor Open - Vacant Seat</li>
        </ul>
      </body></html>
    `;
    const parsed = parseVtSchoolBoardHtml(html, colchester, {
      sourceUrl: colchester.url,
      readOn: '2026-12-26',
    });
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.map((r) => [r.holder?.full, r.role, r.termEnd, r.bodySize])).toEqual([
      ['Avery Sample', 'Chair', '2028-03', 5],
      ['Robin Example', 'Vice Chair', '2028-03', 5],
      ['Casey Brooks', 'Clerk', '2027-03', 5],
    ]);
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('@example.org');
    expect(serialized).not.toContain('802-555-0100');
    expect(serialized).not.toContain('Morgan Youth');
    expect(serialized).not.toContain('Pat Leader');
    expect(serialized).not.toContain('Jordan Former');
  });

  it('scopes shared supervisory union pages to each district board and drops the supervisory union board', () => {
    const elmore = VT_SCHOOL_BOARD_SPECS.find(
      (b) => b.districtName === 'Elmore-Morristown Unified Union School District 90',
    );
    const stowe = VT_SCHOOL_BOARD_SPECS.find((b) => b.districtName === 'Stowe School District');
    expect(elmore).toBeDefined();
    expect(stowe).toBeDefined();
    if (elmore === undefined || stowe === undefined) return;
    const sharedHtml = `
      <html><body>
        <h2>Lamoille South Supervisory Union Board</h2>
        <ul>
          <li>Chris Combined - Chair (Term Expires 2028)</li>
        </ul>
        <h2>Stowe School Board</h2>
        <ul>
          <li>Tiffany Sample - Board Chair (Term Expires 2028)</li>
          <li>Ryan Example - Member (Term Expires 2027)</li>
        </ul>
        <h2>Elmore-Morristown Unified Union School District Board</h2>
        <ul>
          <li>David Sample - Board Chair (Term Expires 2028)</li>
          <li>Peggy Example - Member (Term Expires 2027)</li>
        </ul>
      </body></html>
    `;
    const elmoreRows = parseVtSchoolBoardHtml(sharedHtml, elmore, {
      sourceUrl: elmore.url,
      readOn: '2026-12-26',
    });
    const stoweRows = parseVtSchoolBoardHtml(sharedHtml, stowe, {
      sourceUrl: stowe.url,
      readOn: '2026-12-26',
    });
    expect(elmoreRows.rows.map((r) => r.holder?.full)).toEqual(['David Sample', 'Peggy Example']);
    expect(stoweRows.rows.map((r) => r.holder?.full)).toEqual(['Tiffany Sample', 'Ryan Example']);
  });

  it('refuses an over-parsed board that exceeds its verified seat count', () => {
    const hartford = VT_SCHOOL_BOARD_SPECS.find(
      (b) => b.districtName === 'Hartford School District',
    );
    expect(hartford).toBeDefined();
    if (hartford === undefined) return;
    const overHtml = `
      <html><body><ul>
        <li>Alpha One (Term Expires 2028)</li>
        <li>Beta Two (Term Expires 2028)</li>
        <li>Gamma Three (Term Expires 2027)</li>
        <li>Delta Four (Term Expires 2027)</li>
        <li>Epsilon Five (Term Expires 2029)</li>
        <li>Zeta Six (Term Expires 2029)</li>
      </ul></body></html>
    `;
    const parsed = parseVtSchoolBoardHtml(overHtml, hartford, {
      sourceUrl: hartford.url,
      readOn: '2026-12-26',
    });
    expect(parsed.rows).toEqual([]);
    expect(parsed.unread).toHaveLength(1);
  });

  it('deduplicates shared supervisory union fetches in readVtSchoolBoards', async () => {
    const bucket = createMemoryBucket();
    const sharedHtml = Buffer.from(`
      <html><body>
        <h2>Stowe School Board</h2>
        <ul><li>Tiffany Sample - Board Chair (Term Expires 2028)</li></ul>
        <h2>Elmore-Morristown Board</h2>
        <ul><li>David Sample - Board Chair (Term Expires 2028)</li></ul>
      </body></html>
    `);
    const responses: Record<string, { body: Uint8Array; contentType: string; status?: number }> = {
      'https://www.lamoillesouth.org/lamoille-south-board': {
        body: sharedHtml,
        contentType: 'text/html; charset=utf-8',
      },
    };
    const fetcher = fakeFetcher(bucket, responses);
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00Z') });
    const res = await readVtSchoolBoards(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(VT_SCHOOL_BOARDS_ID);
      expect(res.counts.documents).toBe(1);
      expect(res.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
        ['Elmore-Morristown Unified Union School District 90', 'David Sample'],
        ['Stowe School District', 'Tiffany Sample'],
      ]);
    }
  });
});
