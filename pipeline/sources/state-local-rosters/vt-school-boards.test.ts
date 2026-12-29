import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { rowCarriesContact } from './types.ts';
import {
  SVSU_BOARDS_URL,
  VT_SCHOOL_BOARDS_ID,
  VT_SCHOOL_BOARD_SPECS,
  parseVtSchoolBoardHtml,
  readVtSchoolBoards,
} from './vt-school-boards.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'vt-school-boards');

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
        <table>
          <tr><th>Name</th><th>Role</th><th>Term</th><th>Contact</th></tr>
          <tr><td>Avery Sample</td><td>Chair</td><td>Term Expires: March 2028</td><td>avery@example.org 802-555-0100</td></tr>
          <tr><td>Robin Example</td><td>Vice Chair</td><td>Term Expires: March 2028</td><td></td></tr>
          <tr><td>Casey Brooks</td><td>Clerk</td><td>Term Expires: March 2027</td><td></td></tr>
          <tr><td>Jordan Former</td><td>Member</td><td>Term Expires: March 2026</td><td></td></tr>
          <tr><td>Morgan Youth</td><td>Student Representative</td><td>Term Expires: June 2027</td><td></td></tr>
          <tr><td>Pat Leader</td><td>Superintendent of Schools</td><td></td><td></td></tr>
          <tr><td>Taylor Open</td><td>Vacant Seat</td><td></td><td></td></tr>
        </table>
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
      <html><body>
        <h2>School Board Members</h2>
        <div><h3>Alpha One</h3><p>Term Expires 2028</p></div>
        <div><h3>Beta Two</h3><p>Term Expires 2028</p></div>
        <div><h3>Gamma Three</h3><p>Term Expires 2027</p></div>
        <div><h3>Delta Four</h3><p>Term Expires 2027</p></div>
        <div><h3>Epsilon Five</h3><p>Term Expires 2029</p></div>
        <div><h3>Zeta Six</h3><p>Term Expires 2029</p></div>
      </body></html>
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

  it('fails closed on redesigned pages rather than falling back to generic lists, and expires March terms in April', () => {
    const mmuusd = VT_SCHOOL_BOARD_SPECS.find((b) => b.layout === 'mmuusd');
    const hartford = VT_SCHOOL_BOARD_SPECS.find((b) => b.layout === 'hsdvt');
    expect(mmuusd).toBeDefined();
    expect(hartford).toBeDefined();
    if (mmuusd === undefined || hartford === undefined) return;

    // Generic list markup on a board with an explicit card layout must return zero rows.
    const genericListHtml = `
      <html><body><ul>
        <li>Facebook Page (2028)</li>
        <li>Youtube Channel (2028)</li>
        <li>Avery Sample (2028)</li>
        <li>Robin Example (2028)</li>
        <li>Casey Brooks (2028)</li>
      </ul></body></html>
    `;
    expect(
      parseVtSchoolBoardHtml(genericListHtml, mmuusd, {
        sourceUrl: mmuusd.url,
        readOn: '2026-12-27',
      }).rows,
    ).toEqual([]);

    // Year-only Vermont school board terms end at March Town Meeting Day (16 V.S.A. § 423(a)):
    // a 2027 director is current in December 2026 and dropped in April 2027 so March winners prevail.
    const hartfordHtml = `
      <html><body>
        <h2>School Board Members</h2>
        <div><h3>Avery Sample</h3><p>Chair | Term Expires 2027</p></div>
        <div><h3>Robin Example</h3><p>Clerk | Term Expires 2028</p></div>
        <div><h3>Casey Brooks</h3><p>Term Expires 2029</p></div>
      </body></html>
    `;
    const dec2026 = parseVtSchoolBoardHtml(hartfordHtml, hartford, {
      sourceUrl: hartford.url,
      readOn: '2026-12-27',
    });
    expect(dec2026.rows.map((r) => r.holder?.full)).toEqual([
      'Avery Sample',
      'Robin Example',
      'Casey Brooks',
    ]);
    const apr2027 = parseVtSchoolBoardHtml(hartfordHtml, hartford, {
      sourceUrl: hartford.url,
      readOn: '2027-04-01',
    });
    expect(apr2027.rows.map((r) => r.holder?.full)).toEqual(['Robin Example', 'Casey Brooks']);
  });

  it('parses all saved real PII-redacted Vermont school board pages cleanly with zero menu words or town-glued surnames', async () => {
    const readText = async (file: string): Promise<string> => {
      const { bytes } = await readSavedSample(join(FIXTURES, file));
      return new TextDecoder('utf-8').decode(bytes);
    };
    const boardBy = (
      pred: (b: (typeof VT_SCHOOL_BOARD_SPECS)[number]) => boolean,
    ): (typeof VT_SCHOOL_BOARD_SPECS)[number] => {
      const found = VT_SCHOOL_BOARD_SPECS.find(pred);
      if (found === undefined) throw new Error('expected Vermont school board spec');
      return found;
    };

    const mmuusd = boardBy((b) => b.layout === 'mmuusd');
    const mmuusdRes = parseVtSchoolBoardHtml(await readText('mmuusd-board-members.html'), mmuusd, {
      sourceUrl: mmuusd.url,
      readOn: '2026-12-27',
    });
    expect(mmuusdRes.rows).toHaveLength(15);
    expect(mmuusdRes.unread).toEqual([]);
    expect(mmuusdRes.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(mmuusdRes.rows)).not.toMatch(/Facebook|Youtube|Preschool|Toolbar/i);

    const lsHtml = await readText('lamoillesouth-board.html');
    const elmore = boardBy((b) => b.unitKey === 'census:249462');
    const stowe = boardBy((b) => b.districtName === 'Stowe School District');
    const elmoreRes = parseVtSchoolBoardHtml(lsHtml, elmore, {
      sourceUrl: elmore.url,
      readOn: '2026-12-27',
    });
    const stoweRes = parseVtSchoolBoardHtml(lsHtml, stowe, {
      sourceUrl: stowe.url,
      readOn: '2026-12-27',
    });
    expect(elmoreRes.rows).toHaveLength(5);
    expect(stoweRes.rows).toHaveLength(5);
    for (const row of [...elmoreRes.rows, ...stoweRes.rows]) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.holder?.last).not.toMatch(/Stowe|Morristown|Elmore/i);
    }

    const mtnviews = boardBy((b) => b.layout === 'mtnviews');
    const mtnRes = parseVtSchoolBoardHtml(await readText('mtnviews-board-members.html'), mtnviews, {
      sourceUrl: mtnviews.url,
      readOn: '2026-12-27',
    });
    expect(mtnRes.rows).toHaveLength(18);
    expect(mtnRes.unread).toEqual([]);
    expect(mtnRes.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    const svsuHtml = await readText('svsu-boards.html');
    const mountAnthony = boardBy((b) => b.unitKey === 'census:118900');
    const swvt = boardBy((b) => b.unitKey === 'census:248828');
    const maRes = parseVtSchoolBoardHtml(svsuHtml, mountAnthony, {
      sourceUrl: mountAnthony.url,
      readOn: '2026-12-27',
    });
    const swRes = parseVtSchoolBoardHtml(svsuHtml, swvt, {
      sourceUrl: swvt.url,
      readOn: '2026-12-27',
    });
    expect(maRes.rows).toHaveLength(11);
    expect(swRes.rows).toHaveLength(8);
    expect([...maRes.rows, ...swRes.rows].every((r) => !rowCarriesContact(r))).toBe(true);

    const csdvt = boardBy((b) => b.layout === 'csdvt');
    const csdRes = parseVtSchoolBoardHtml(await readText('csdvt-board-members.html'), csdvt, {
      sourceUrl: csdvt.url,
      readOn: '2026-12-27',
    });
    expect(csdRes.rows).toHaveLength(5);
    expect(csdRes.unread).toEqual([]);
    expect(csdRes.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});
