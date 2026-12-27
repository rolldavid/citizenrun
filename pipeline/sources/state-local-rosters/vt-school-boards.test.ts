import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { rowCarriesContact } from './types.ts';
import {
  SVSU_BOARDS_URL,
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
        <h3>Stowe Board</h3>
        <ul>
          <li><p><a href="mailto:tiffany@example.org">Tiffany Sample</a>&nbsp; Stowe Board Chair Term Expires 2028</p></li>
          <li><p><a href="mailto:ryan@example.org">Ryan Example</a>&nbsp; Stowe Term Expires 2027</p></li>
        </ul>
        <h3>Elmore-Morristown Board</h3>
        <ul>
          <li><p><a href="mailto:david@example.org">David Sample</a>&nbsp; Elmore-Morristown Board Chair Term Expires 2028</p></li>
          <li><p><a href="mailto:peggy@example.org">Peggy Example</a>&nbsp; Elmore-Morristown Term Expires 2027</p></li>
        </ul>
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
      expect(res.rows.map((r) => [r.unit.name, r.holder?.full, r.seat])).toEqual([
        ['Elmore-Morristown Unified Union School District 90', 'David Sample', 'Elmore-Morristown'],
        [
          'Elmore-Morristown Unified Union School District 90',
          'Peggy Example',
          'Elmore-Morristown',
        ],
        ['Stowe School District', 'Ryan Example', 'Stowe'],
        ['Stowe School District', 'Tiffany Sample', 'Stowe'],
      ]);
    }
  });

  it('rejects Mount Mansfield menu/social phrases and parses nested member-cards cleanly', () => {
    const mmuusd = VT_SCHOOL_BOARD_SPECS.find((b) => b.layout === 'mmuusd');
    expect(mmuusd).toBeDefined();
    if (mmuusd === undefined) return;

    const menuOnlyHtml = `
      <html><body>
        <div class="links">
          <p>MMUUSD Preschool</p>
          <p>View Original</p>
          <p>Facebook Page</p>
          <p>Youtube Channel</p>
          <p>Contact Us</p>
          <p>District Map</p>
          <p>Accessibility Toolbar</p>
        </div>
      </body></html>
    `;
    expect(
      parseVtSchoolBoardHtml(menuOnlyHtml, mmuusd, {
        sourceUrl: mmuusd.url,
        readOn: '2026-12-27',
      }).rows,
    ).toEqual([]);

    const cardsHtml = `
      <html><body>
        <p>Facebook Page</p><p>Youtube Channel</p>
        <div class="member-card">
          <div class="member-header">Bolton Representative</div>
          <div class="member-body"><div class="member-info">
            <span class="member-name">Steve Diglio</span>
            <span class="member-term"><strong>Term Expires:</strong> 2027</span>
          </div></div>
        </div>
        <div class="member-card">
          <div class="member-header">Huntington Representative</div>
          <div class="member-body"><div class="member-info">
            <span class="member-name">Helen Stoddard</span>
            <span class="member-term"><strong>Term Expires:</strong> 2029</span>
          </div>
          <!-- Simulates live unclosed div nesting subsequent cards -->
          <div class="member-card">
            <div class="member-header">Jericho Representative</div>
            <div class="member-body"><div class="member-info">
              <span class="member-name">Sandra Limoge, Clerk</span>
              <span class="member-term"><strong>Term Expires:</strong> 2028</span>
            </div></div>
          </div>
          <div class="member-card">
            <div class="member-header">Richmond Representative</div>
            <div class="member-body"><div class="member-info">
              <span class="member-name">Tara Arneson, Chair</span>
              <span class="member-term"><strong>Term Expires:</strong> 2029</span>
            </div></div>
          </div>
          <div class="member-card">
            <div class="member-header">Underhill Representative</div>
            <div class="member-body"><div class="member-info">
              <span class="member-name">Kevin Campbell</span>
              <span class="member-term"><strong>Term Expires:</strong> 2029</span>
            </div></div>
          </div>
          <div class="member-card">
            <div class="member-header">Student Representative</div>
            <div class="member-body"><div class="member-info">
              <span class="member-name">Henry Student</span>
              <span class="member-term">Class of 2028</span>
            </div></div>
          </div>
        </div>
      </body></html>
    `;
    const parsed = parseVtSchoolBoardHtml(cardsHtml, mmuusd, {
      sourceUrl: mmuusd.url,
      readOn: '2026-12-27',
    });
    expect(parsed.rows.map((r) => [r.holder?.full, r.role, r.seat, r.termEnd])).toEqual([
      ['Steve Diglio', null, 'Bolton', '2027'],
      ['Helen Stoddard', null, 'Huntington', '2029'],
      ['Sandra Limoge', 'Clerk', 'Jericho', '2028'],
      ['Tara Arneson', 'Chair', 'Richmond', '2029'],
      ['Kevin Campbell', null, 'Underhill', '2029'],
    ]);
  });

  it('reads tables cell by cell without gluing town columns onto names and parses SVSU boards URL', () => {
    const colchester = VT_SCHOOL_BOARD_SPECS.find((b) => b.layout === 'csdvt');
    const svuesd = VT_SCHOOL_BOARD_SPECS.find(
      (b) => b.districtName === 'Southwest Vermont Union Elementary School District 87',
    );
    expect(colchester).toBeDefined();
    expect(svuesd).toBeDefined();
    if (colchester === undefined || svuesd === undefined) return;
    expect(svuesd.url).toBe(SVSU_BOARDS_URL);

    const tableHtml = `
      <html><body><table>
        <tr><th>Name</th><th>Town</th><th>Role</th><th>Term</th></tr>
        <tr><td>Avery Sample</td><td>Colchester</td><td>Chair</td><td>March 2028</td></tr>
        <tr><td>Robin Example</td><td>Colchester</td><td>Clerk</td><td>March 2027</td></tr>
        <tr><td>Jack Youth</td><td>Colchester</td><td>Student Representative</td><td>June 2027</td></tr>
      </table></body></html>
    `;
    const tableParsed = parseVtSchoolBoardHtml(tableHtml, colchester, {
      sourceUrl: colchester.url,
      readOn: '2026-12-27',
    });
    expect(tableParsed.rows.map((r) => [r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Avery Sample', 'Chair', '2028-03'],
      ['Robin Example', 'Clerk', '2027-03'],
    ]);

    const svsuHtml = `
      <html><body>
        <div class="collapsible-header"><p><strong>Southwest Vermont Union Elementary SD Board and Committee Members</strong></p></div>
        <div class="collapsible-content">
          <div><strong>Board Members (Term Expires):</strong></div>
          <div>Sandy Foster, Chair - (2028)</div>
          <div>Glenn Thurber, Vice-Chair - (2029)</div>
          <div>Cindy Brownell - (2029)<br>Stephanie Senecal - (2027)</div>
          <div>Committee Assignments:</div>
          <div>Treasurer: Ed Woods</div>
        </div>
      </body></html>
    `;
    const svsuParsed = parseVtSchoolBoardHtml(svsuHtml, svuesd, {
      sourceUrl: SVSU_BOARDS_URL,
      readOn: '2026-12-27',
    });
    expect(svsuParsed.rows.map((r) => [r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Sandy Foster', 'Chair', '2028'],
      ['Glenn Thurber', 'Vice Chair', '2029'],
      ['Cindy Brownell', null, '2029'],
      ['Stephanie Senecal', null, '2027'],
    ]);

    // Minimum-name sanity floor refuses a single-name broken parse.
    const tooFewHtml = `
      <html><body><table>
        <tr><td>Only One</td><td>Colchester</td><td>Chair</td><td>March 2028</td></tr>
      </table></body></html>
    `;
    const tooFew = parseVtSchoolBoardHtml(tooFewHtml, colchester, {
      sourceUrl: colchester.url,
      readOn: '2026-12-27',
    });
    expect(tooFew.rows).toEqual([]);
    expect(tooFew.unread).toHaveLength(1);
  });
});
