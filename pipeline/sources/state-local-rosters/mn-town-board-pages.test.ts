import { describe, expect, it } from 'vitest';
import {
  MN_CHECKED_TOWN_PAGES,
  MN_STANDALONE_TOWN_PAGES,
  MN_TOWN_BOARD_PAGES,
  SOURCE_IDS,
  parseMnTownBoardPage,
} from './mn-town-board-pages.ts';

describe('mn-town-board-pages', () => {
  it('registers all 45 checked towns (14 standalone) without out-of-state namesake domains', () => {
    expect(SOURCE_IDS).toEqual(['mn-town-board-pages']);
    expect(/^mn-\d{5}-townships$/u.test(MN_TOWN_BOARD_PAGES.key)).toBe(false);
    expect(MN_CHECKED_TOWN_PAGES).toHaveLength(45);
    expect(MN_STANDALONE_TOWN_PAGES.map((p) => p.town)).toEqual([
      'Castle Rock',
      'Marshan',
      'Eureka',
      'Waterford',
      'Ida',
      'Shafer',
      'Canosia',
      'Solway',
      'Midway',
      'Cherry',
      'McDavitt',
      'Ellsburg',
      'Gnesen',
      'Pokegama',
    ]);
    // St. Louis County Midway (168396) is listed, never Cottonwood County Midway (167871).
    expect(MN_CHECKED_TOWN_PAGES.find((p) => p.town === 'Midway')?.censusKey).toBe('census:168396');
    expect(MN_CHECKED_TOWN_PAGES.some((p) => p.censusKey === 'census:167871')).toBe(false);
    // Gnesen appoints clerk & treasurer; Pokegama has a five-member board.
    expect(MN_CHECKED_TOWN_PAGES.find((p) => p.town === 'Gnesen')).toMatchObject({
      electedClerk: false,
      electedTreasurer: false,
    });
    expect(MN_CHECKED_TOWN_PAGES.find((p) => p.town === 'Pokegama')).toMatchObject({
      censusKey: 'census:129022',
      boardSeats: 5,
      electedClerk: false,
      electedTreasurer: false,
    });
    // Out-of-state namesake domains must never appear in the catalog.
    expect(
      MN_CHECKED_TOWN_PAGES.some(
        (p) => p.url.includes('ravennatownship.com') || p.url.includes('franconiatownship.org'),
      ),
    ).toBe(false);
  });

  it('reads Castle Rock 5-seat board, skips appointed clerk/treasurer and planning members', () => {
    const castleRock = MN_STANDALONE_TOWN_PAGES.find((p) => p.town === 'Castle Rock');
    expect(castleRock).toBeDefined();
    if (castleRock === undefined) return;
    const html = `
      <table>
        <tr><td>Chair</td><td>Alice Anderson</td><td>Term ends 2027</td></tr>
        <tr><td>Vice Chair</td><td>Bob Baker</td><td>Term ends 2027</td></tr>
        <tr><td>Supervisor</td><td>Carol Clark</td><td>Term ends 2028</td></tr>
        <tr><td>Supervisor</td><td>David Davis</td><td>Term ends 2029</td></tr>
        <tr><td>Supervisor</td><td>Elena Evans</td><td>Term ends 2029</td></tr>
        <tr><td>Clerk</td><td>Appointed Staff</td><td>Appointed</td></tr>
        <tr><td>Treasurer</td><td>Appointed Finance</td><td>Appointed</td></tr>
        <tr><td>Planning Commission Chair</td><td>Frank Planning</td><td>2028</td></tr>
      </table>
    `;
    const rows = parseMnTownBoardPage(html, castleRock, '2026-12-26');
    expect(rows.map((r) => [r.officeTitle, r.role, r.holder?.full, r.termEnd])).toEqual([
      ['Supervisor', 'Chair', 'Alice Anderson', '2027-03-09'],
      ['Supervisor', 'Vice Chair', 'Bob Baker', '2027-03-09'],
      ['Supervisor', null, 'Carol Clark', '2028-03-14'],
      ['Supervisor', null, 'David Davis', '2029-03-13'],
      ['Supervisor', null, 'Elena Evans', '2029-03-13'],
    ]);
  });

  it('preserves Eureka December 2028/2030 terms and never emits 2027-03-09 for Eureka', () => {
    const eureka = MN_STANDALONE_TOWN_PAGES.find((p) => p.town === 'Eureka');
    expect(eureka).toBeDefined();
    if (eureka === undefined) return;
    const html = `
      <ul>
        <li>Chair: Grace Hall (Term expires December 2028)</li>
        <li>Supervisor: Henry Irving (Term expires December 2028)</li>
        <li>Supervisor: Irene Jones (Term expires December 2030)</li>
        <li>Supervisor: Jack Kelly (Term expires December 2030)</li>
        <li>Supervisor: Karen Lewis (Term expires December 2030)</li>
      </ul>
    `;
    const rows = parseMnTownBoardPage(html, eureka, '2026-12-26');
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.termEnd !== '2027-03-09')).toBe(true);
    expect(rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Grace Hall', '2028-12-31'],
      ['Henry Irving', '2028-12-31'],
      ['Irene Jones', '2030-12-31'],
      ['Jack Kelly', '2030-12-31'],
      ['Karen Lewis', '2030-12-31'],
    ]);
  });

  it('skips deputies, maintenance/road supervisors, ended terms, stale 2025-2026 clerk headings, and impossible March 2030 terms', () => {
    const marshan = MN_STANDALONE_TOWN_PAGES.find((p) => p.town === 'Marshan');
    expect(marshan).toBeDefined();
    if (marshan === undefined) return;
    const marshanHtml = `
      <p>Supervisor: Mark Nelson (2024-2027)</p>
      <p>Supervisor: Nancy Olson (2025-2028)</p>
      <p>Supervisor: Paul Peterson (2026-2029)</p>
      <p>Clerk: Quinn Rogers (2026-2028)</p>
      <p>Deputy Clerk: Skip Deputy (2026-2028)</p>
      <p>Road Supervisor: Skip Road (2027)</p>
      <p>Maintenance Supervisor: Skip Maint (2027)</p>
      <p>Treasurer: Rachel Smith (2025-2027)</p>
      <p>Interim Treasurer: Skip Interim</p>
    `;
    const marshanRows = parseMnTownBoardPage(marshanHtml, marshan, '2026-12-26');
    expect(marshanRows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Supervisor', 'Mark Nelson', '2027-03-09'],
      ['Supervisor', 'Nancy Olson', '2028-03-14'],
      ['Supervisor', 'Paul Peterson', '2029-03-13'],
      ['Clerk', 'Quinn Rogers', '2028-03-14'],
      ['Treasurer', 'Rachel Smith', '2027-03-09'],
    ]);

    // Ended terms (2023-2026) are skipped (North Star guard).
    const northStar = MN_CHECKED_TOWN_PAGES.find((p) => p.town === 'North Star');
    expect(northStar).toBeDefined();
    if (northStar === undefined) return;
    const northStarRows = parseMnTownBoardPage(
      `<p>Supervisor: Active One (2025-2028)</p><p>Supervisor: Expired Two (2023-2026)</p>`,
      northStar,
      '2026-12-26',
    );
    expect(northStarRows.map((r) => r.holder?.full)).toEqual(['Active One']);

    // Money Creek headed 2025-2026 holds the clerk.
    const moneyCreek = MN_CHECKED_TOWN_PAGES.find((p) => p.town === 'Money Creek');
    expect(moneyCreek).toBeDefined();
    if (moneyCreek === undefined) return;
    const moneyCreekRows = parseMnTownBoardPage(
      `<h1>2025-2026 Township Officers</h1><p>Supervisor: Active Sup</p><p>Clerk: Old Clerk</p>`,
      moneyCreek,
      '2026-12-26',
    );
    expect(moneyCreekRows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Supervisor', 'Active Sup'],
    ]);

    // Impossible "March 2030" term on a 3-year March board is skipped (North Branch guard).
    const northBranch = MN_CHECKED_TOWN_PAGES.find((p) => p.town === 'North Branch');
    expect(northBranch).toBeDefined();
    if (northBranch === undefined) return;
    const northBranchRows = parseMnTownBoardPage(
      `<p>Supervisor: Valid Sup (March 2028)</p><p>Supervisor: Bad Term (March 2030)</p>`,
      northBranch,
      '2026-12-26',
    );
    expect(northBranchRows.map((r) => r.holder?.full)).toEqual(['Valid Sup']);
  });

  it('supports scoped <img alt> fallback for Miltona-style pages, preserves seat labels (A-E / 1-5), handles combined Clerk/Treasurer without double-counting, and respects section boundaries (CR-54)', () => {
    const miltonaPage = {
      county: 'Douglas',
      town: 'Miltona',
      censusKey: 'census:167910',
      url: 'https://miltonatownship.example.org/board',
      boardSeats: 3 as const,
      electedClerk: false,
      electedTreasurer: false,
      electionSchedule: 'march' as const,
      standalone: true,
    };
    const miltonaHtml = `
      <main>
        <h1>Township Board of Supervisors</h1>
        <img src="/img/group.jpg" alt="Board photo" />
        <img src="/img/s1.jpg" alt="Chair Seat A: Avery Quill" />
        <img src="/img/s2.jpg" alt="Supervisor Seat B: Blake Marrow" />
        <img src="/img/s3.jpg" alt="Supervisor Seat C: Casey Vale" />
        <img src="/img/clerk.jpg" alt="Clerk/Treasurer: Appointed Staff" />
        <h2>Road Supervision</h2>
        <img src="/img/road.jpg" alt="Supervisor Seat D: Road Crew" />
      </main>
    `;
    const miltonaRows = parseMnTownBoardPage(miltonaHtml, miltonaPage, '2026-12-30');
    expect(miltonaRows.map((r) => [r.officeTitle, r.role, r.seat, r.holder?.full])).toEqual([
      ['Supervisor', 'Chair', 'Seat A', 'Avery Quill'],
      ['Supervisor', null, 'Seat B', 'Blake Marrow'],
      ['Supervisor', null, 'Seat C', 'Casey Vale'],
    ]);

    // Combined Clerk/Treasurer and numeric seats + section boundary exclusion.
    const combinedPage = {
      county: 'St. Louis',
      town: 'Fixture',
      censusKey: 'census:999999',
      url: 'https://fixturetwp.example.org/officers',
      boardSeats: 5 as const,
      electedClerk: true,
      electedTreasurer: true,
      electionSchedule: 'march' as const,
      standalone: true,
    };
    const combinedHtml = `
      <main>
        <h1>Town Officers</h1>
        <p>Supervisor 1: Dana North (2025-2028)</p>
        <p>Supervisor 2: Emery Lane (2026-2029)</p>
        <p>Chair Seat 3: Finley Harper (2024-2027)</p>
        <p>Clerk/Treasurer: Gray Mercer (2026-2028)</p>
        <p>Clerk: Gray Mercer (2026-2028)</p>
        <p>Treasurer: Gray Mercer (2026-2028)</p>
        <h2>Committees</h2>
        <p>Supervisor: Should Exclude Committee</p>
        <h2>Deputies</h2>
        <p>Clerk: Should Exclude Deputy</p>
      </main>
    `;
    const combinedRows = parseMnTownBoardPage(combinedHtml, combinedPage, '2026-12-30');
    expect(combinedRows.map((r) => [r.officeTitle, r.role, r.seat, r.holder?.full])).toEqual([
      ['Supervisor', null, 'Seat 1', 'Dana North'],
      ['Supervisor', null, 'Seat 2', 'Emery Lane'],
      ['Supervisor', 'Chair', 'Seat 3', 'Finley Harper'],
      ['Clerk-Treasurer', null, null, 'Gray Mercer'],
    ]);
  });
});
