import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IL_BOARD_HANDOVER_DATE,
  IL_COUNTY_BOARDS,
  IL_COUNTY_BOARD_TARGETS,
  crossCheckCountyBoardWithWinners,
  parseIlCountyBoardHtml,
  readIlCountyBoards,
} from './il-county-boards.ts';
import type { IlCountyBoardTarget } from './il-county-boards.ts';
import { rowCarriesContact } from './types.ts';

function mockMultiPageCtx(pages: Readonly<Record<string, string>>): RunContext {
  return {
    today: '2026-12-27',
    fetcher: {
      stream: async (
        req: { readonly url: string },
        consumer: (
          body: AsyncIterable<Uint8Array>,
          meta: Record<string, unknown>,
        ) => Promise<'done' | 'abort'>,
      ) => {
        const html = pages[req.url];
        if (html === undefined) {
          return {
            kind: 'failed',
            url: req.url,
            finalUrl: req.url,
            status: 404,
            error: 'not_found',
          };
        }
        const bytes = new TextEncoder().encode(html);
        async function* gen(): AsyncGenerator<Uint8Array> {
          await Promise.resolve();
          yield bytes;
        }
        const outcome = await consumer(gen(), {
          url: req.url,
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          contentLength: bytes.byteLength,
          etag: null,
          lastModified: null,
        });
        return {
          kind: 'streamed',
          url: req.url,
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          bytes: bytes.byteLength,
          aborted: outcome === 'abort',
          etag: null,
          lastModified: null,
        };
      },
    },
  } as unknown as RunContext;
}

describe('Illinois 45 county board pages reader', () => {
  it('registers exactly 45 unique official Illinois county board targets with valid sizes', () => {
    expect(IL_COUNTY_BOARD_TARGETS).toHaveLength(45);
    const counties = new Set(IL_COUNTY_BOARD_TARGETS.map((t) => t.county));
    const urls = new Set(IL_COUNTY_BOARD_TARGETS.map((t) => t.url));
    const censusKeys = new Set(IL_COUNTY_BOARD_TARGETS.map((t) => t.censusKey));
    expect(counties.size).toBe(45);
    expect(urls.size).toBe(45);
    expect(censusKeys.size).toBe(45);
    for (const target of IL_COUNTY_BOARD_TARGETS) {
      expect(target.url.startsWith('https://')).toBe(true);
      expect(target.expectedSeats).toBeGreaterThanOrEqual(3);
      expect(target.expectedSeats).toBeLessThanOrEqual(29);
    }
    expect(IL_COUNTY_BOARDS.hosts).toHaveLength(45);
    expect(IL_BOARD_HANDOVER_DATE).toBe('2026-12-07');
  });

  it('extracts table-based county boards with zero PII and drops committee sections and staff', () => {
    const target: IlCountyBoardTarget = {
      county: 'Bond',
      censusKey: 'census:162120',
      url: 'https://bondcountyil.gov/bond-county-board/',
      expectedSeats: 5,
    };
    const html = `
      <html><body>
        <main>
          <h2>Bond County Board</h2>
          <table>
            <tr><th>District</th><th>Member</th><th>Contact</th><th>Term</th></tr>
            <tr><td>District 1</td><td>Alice Mercer (R) - Chairman</td><td>alice@bond.gov (618) 555-0101 123 Main St, Greenville, IL 62246</td><td>2026-2030</td></tr>
            <tr><td>District 2</td><td>Brian Holloway (R)</td><td>brian@bond.gov</td><td>2024-2028</td></tr>
            <tr><td>District 3</td><td>Carla Bennett (D)</td><td>(618) 555-0103</td><td>2026-2030</td></tr>
            <tr><td>District 4</td><td>David Foster (R)</td><td>PO Box 42</td><td>2024-2028</td></tr>
            <tr><td>District 5</td><td>Elena Morales (R)</td><td>elena@bond.gov</td><td>2026-2030</td></tr>
            <tr><td>Staff</td><td>Pat Clerk - Clerk to the Board</td><td>clerk@bond.gov</td><td></td></tr>
          </table>
          <h3>Board Committees 2024-2026</h3>
          <p><strong>Frank Committee</strong></p>
        </main>
      </body></html>
    `;

    const outcome = parseIlCountyBoardHtml(html, target, {
      sourceUrl: target.url,
      readOn: '2026-12-27',
    });

    expect(outcome.status).toBe('ok');
    expect(outcome.rows).toHaveLength(5);
    expect(outcome.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(outcome.rows.map((r) => r.seat)).toEqual([
      'District 1',
      'District 2',
      'District 3',
      'District 4',
      'District 5',
    ]);
    const chair = outcome.rows.find((r) => r.seat === 'District 1');
    expect(chair?.role).toBe('Chair');
    expect(chair?.party).toBe('Republican');
    expect(chair?.termEnd).toBe('2030');
    expect(chair?.quote).not.toMatch(/@|555|Main St|62246/);
  });

  it('enforces strict seat-cap guard so no county board ever emits more names than seats', () => {
    const target: IlCountyBoardTarget = {
      county: 'Massac',
      censusKey: 'census:124847',
      url: 'https://massaccountyil.gov/county-commissioner/',
      expectedSeats: 3,
    };
    const overflowHtml = `
      <html><body>
        <article class="card"><h3>Alice Mercer</h3><p>Commissioner</p></article>
        <article class="card"><h3>Brian Holloway</h3><p>Commissioner</p></article>
        <article class="card"><h3>Carla Bennett</h3><p>Commissioner</p></article>
        <article class="card"><h3>David Foster</h3><p>Commissioner</p></article>
      </body></html>
    `;

    const outcome = parseIlCountyBoardHtml(overflowHtml, target, {
      sourceUrl: target.url,
      readOn: '2026-12-27',
    });

    expect(outcome.status).toBe('over_capacity');
    expect(outcome.parsedCount).toBe(4);
    expect(outcome.expectedSeats).toBe(3);
    expect(outcome.rows).toEqual([]);
  });

  it('separates countywide-elected Chair on separateChair counties so district seats stay within capacity', () => {
    const target: IlCountyBoardTarget = {
      county: 'DuPage',
      censusKey: 'census:201614',
      url: 'https://www.dupagecounty.gov/government/county_board/county_board_members/index.php',
      expectedSeats: 2,
      separateChair: true,
    };
    const html = `
      <html><body>
        <div class="card"><h3>Deborah Countywide</h3><p>County Board Chair</p></div>
        <div class="card"><h3>Jordan First</h3><p>District 1</p></div>
        <div class="card"><h3>Morgan Second</h3><p>District 2</p></div>
      </body></html>
    `;

    const outcome = parseIlCountyBoardHtml(html, target, {
      sourceUrl: target.url,
      readOn: '2026-12-27',
    });

    expect(outcome.status).toBe('ok');
    expect(outcome.rows).toHaveLength(2);
    expect(outcome.rows.map((r) => r.holder?.full)).toEqual(['Jordan First', 'Morgan Second']);
  });

  it('holds lagging counties unless verified against November 2026 winners, and holds expired pre-handover pages', () => {
    const laggingTarget: IlCountyBoardTarget = {
      county: 'Grundy',
      censusKey: 'census:124842',
      url: 'https://www.grundycountyil.gov/government/county_board.php',
      expectedSeats: 3,
      requiresWinnerVerification: true,
    };
    const freshHtml = `
      <html><body>
        <table>
          <tr><td>District 1</td><td>Taylor Winner</td><td>Term expires 2030</td></tr>
          <tr><td>District 2</td><td>Jordan Second</td><td>Term expires 2028</td></tr>
          <tr><td>District 3</td><td>Morgan Third</td><td>Term expires 2030</td></tr>
        </table>
      </body></html>
    `;

    const unverified = parseIlCountyBoardHtml(freshHtml, laggingTarget, {
      sourceUrl: laggingTarget.url,
      readOn: '2026-12-27',
    });
    expect(unverified.status).toBe('lagging_unverified');
    expect(unverified.rows).toEqual([]);

    const verified = parseIlCountyBoardHtml(freshHtml, laggingTarget, {
      sourceUrl: laggingTarget.url,
      readOn: '2026-12-27',
      winnerVerified: true,
    });
    expect(verified.status).toBe('ok');
    expect(verified.rows).toHaveLength(3);

    const expiredHtml = `
      <html><body>
        <table>
          <tr><td>District 1</td><td>Jordan Smith</td><td>Term expires 2026</td></tr>
        </table>
      </body></html>
    `;
    const stale = parseIlCountyBoardHtml(
      expiredHtml,
      {
        county: 'Putnam',
        censusKey: 'census:162159',
        url: 'https://www.putnamil.gov/government/county_board/index.php',
        expectedSeats: 5,
      },
      {
        sourceUrl: 'https://www.putnamil.gov/government/county_board/index.php',
        readOn: '2026-12-27',
      },
    );
    expect(stale.status).toBe('stale_page');
    expect(stale.rows).toEqual([]);
  });

  it('cross-checks parsed rows against November 2026 winners, treats empty winners as unverified, and holds any page missing a winner', () => {
    const target: IlCountyBoardTarget = {
      county: 'Alexander',
      censusKey: 'census:162119',
      url: 'https://alexandercounty.illinois.gov/county-board/',
      expectedSeats: 3,
    };
    const html = `
      <html><body>
        <table>
          <tr><td>Commissioner</td><td>Alex Rivera</td><td>2026-2030</td></tr>
          <tr><td>Commissioner</td><td>Jamie Brooks</td><td>2024-2028</td></tr>
          <tr><td>Commissioner</td><td>Sam Carter</td><td>2024-2028</td></tr>
        </table>
      </body></html>
    `;
    const parsed = parseIlCountyBoardHtml(html, target, {
      sourceUrl: target.url,
      readOn: '2026-12-27',
    });
    expect(parsed.status).toBe('ok');

    // Empty winner list MUST NEVER verify a county board page.
    const emptyCheck = crossCheckCountyBoardWithWinners(parsed.rows, []);
    expect(emptyCheck.verified).toBe(false);
    expect(emptyCheck.rows).toEqual([]);

    const okCheck = crossCheckCountyBoardWithWinners(parsed.rows, [{ name: 'Alex Rivera' }]);
    expect(okCheck.verified).toBe(true);
    expect(okCheck.matchedWinners).toBe(1);
    expect(okCheck.rows).toHaveLength(3);

    const missingCheck = crossCheckCountyBoardWithWinners(parsed.rows, [
      { name: 'Morgan DefeatedIncumbentWinner' },
    ]);
    expect(missingCheck.verified).toBe(false);
    expect(missingCheck.missingWinners).toHaveLength(1);
    expect(missingCheck.rows).toEqual([]);
  });

  it('keeps ASP.NET <form> pages, refuses menu phrases, separates <br> Term glue, parses Last First, stops before County Clerk, suppresses expired-card headings, and refuses partial scrapes', () => {
    // 1. ASP.NET <form> wrapper (St. Clair pattern) must NOT be stripped.
    const aspTarget: IlCountyBoardTarget = {
      county: 'St. Clair',
      censusKey: 'census:162161',
      url: 'https://www.stclaircountyil.gov/board',
      expectedSeats: 3,
      separateChair: true,
    };
    const aspHtml = `
      <html><body>
        <form id="aspnetForm" method="post" action="board.aspx">
          <table>
            <tr><th>District</th><th>Member</th></tr>
            <tr><td>County Board Chairman</td><td>Mark Kern</td></tr>
            <tr><td>District 1</td><td>Alice Mercer</td></tr>
            <tr><td>District 2</td><td>Brian Holloway</td></tr>
            <tr><td>District 3</td><td>Carla Bennett</td></tr>
          </table>
        </form>
      </body></html>
    `;
    const aspOut = parseIlCountyBoardHtml(aspHtml, aspTarget, {
      sourceUrl: aspTarget.url,
      readOn: '2026-12-27',
    });
    expect(aspOut.status).toBe('ok');
    expect(aspOut.rows.map((r) => `${r.seat ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
      'District 1:Alice Mercer',
      'District 2:Brian Holloway',
      'District 3:Carla Bennett',
    ]);

    // 2. Menu/UI words ("District Map", "Accessibility Toolbar") are rejected (Marion pattern).
    const marionTarget: IlCountyBoardTarget = {
      county: 'Marion',
      censusKey: 'census:204262',
      url: 'https://marioncountyil.gov/county-board/',
      expectedSeats: 3,
    };
    const marionHtml = `
      <html><body>
        <div class="toolbar"><h3>Accessibility Toolbar</h3></div>
        <div class="links"><p>District Map</p><p>Contact Us</p></div>
        <div class="card"><h3>Alice Mercer</h3><p>District 1</p></div>
        <div class="card"><h3>Brian Holloway</h3><p>District 2</p></div>
        <div class="card"><h3>Carla Bennett</h3><p>District 3</p></div>
      </body></html>
    `;
    const marionOut = parseIlCountyBoardHtml(marionHtml, marionTarget, {
      sourceUrl: marionTarget.url,
      readOn: '2026-12-27',
    });
    expect(marionOut.status).toBe('ok');
    expect(marionOut.rows.map((r) => r.holder?.full)).toEqual([
      'Alice Mercer',
      'Brian Holloway',
      'Carla Bennett',
    ]);

    // 3. <br> / block boundaries never glue "Term" onto last names (Boone pattern), and Last, First parses (Jefferson pattern).
    const booneTarget: IlCountyBoardTarget = {
      county: 'Boone',
      censusKey: 'census:201613',
      url: 'https://www.boonecountyil.gov/government/county_board_members.php',
      expectedSeats: 3,
    };
    const booneHtml = `
      <html><body>
        <table>
          <tr><th>District</th><th>Member</th></tr>
          <tr><td>District 1</td><td>Alice Mercer<br>Term: 2024-2028</td></tr>
          <tr><td>District 2</td><td>Holloway, Brian<br>Term: 2026-2030</td></tr>
          <tr><td>District 3</td><td>Bennett, Carla A.<div>Term Expires 2030</div></td></tr>
        </table>
      </body></html>
    `;
    const booneOut = parseIlCountyBoardHtml(booneHtml, booneTarget, {
      sourceUrl: booneTarget.url,
      readOn: '2026-12-27',
    });
    expect(booneOut.status).toBe('ok');
    expect(booneOut.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Alice Mercer', '2028'],
      ['Brian Holloway', '2030'],
      ['Carla A. Bennett', '2030'],
    ]);

    // 4. Shelby pattern: Chair/Vice Chair kept, County Clerk after District 11 excluded, and
    // expired 2022-2026 card heading NEVER re-adds the refused expired member.
    const shelbyTarget: IlCountyBoardTarget = {
      county: 'Shelby',
      censusKey: 'census:184901',
      url: 'https://www.shelbycounty-il.gov/coboard.aspx',
      expectedSeats: 5,
    };
    const shelbyHtml = `
      <html><body>
        <form id="form1">
          <h3>District 1</h3>
          <div class="card"><h4>Alice Mercer</h4><p>Board Chairman</p><p>Term: 2024-2028</p></div>
          <div class="card"><h4>Expired Member</h4><p>Term: 2022-2026</p></div>
          <h3>District 2</h3>
          <div class="card"><h4>Brian Holloway</h4><p>Vice Chairman</p><p>Term: 2026-2030</p></div>
          <h3>District 11</h3>
          <div class="card"><h4>Carla Bennett</h4><p>Board Member</p><p>Term: 2026-2030</p></div>
          <div class="card"><h4>Jessica Clerkperson</h4><p>County Clerk</p></div>
        </form>
      </body></html>
    `;
    const shelbyOut = parseIlCountyBoardHtml(shelbyHtml, shelbyTarget, {
      sourceUrl: shelbyTarget.url,
      readOn: '2026-12-27',
    });
    expect(shelbyOut.status).toBe('ok');
    expect(shelbyOut.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['District 1', 'Alice Mercer', 'Chair'],
      ['District 11', 'Carla Bennett', null],
      ['District 2', 'Brian Holloway', 'Vice Chair'],
    ]);

    // 5. Partial/broken scrape with far fewer names than seats is refused as under_capacity.
    const partialOut = parseIlCountyBoardHtml(
      `<html><body><table>
        <tr><td>District 1</td><td>Alice Mercer</td><td>2026-2030</td></tr>
        <tr><td>District 2</td><td>Brian Holloway</td><td>2026-2030</td></tr>
      </table></body></html>`,
      {
        county: 'Jefferson',
        censusKey: 'census:124843',
        url: 'https://www.jeffersoncounty.illinois.gov/county_board/index.php',
        expectedSeats: 13,
      },
      {
        sourceUrl: 'https://www.jeffersoncounty.illinois.gov/county_board/index.php',
        readOn: '2026-12-27',
      },
    );
    expect(partialOut.status).toBe('under_capacity');
    expect(partialOut.parsedCount).toBe(2);
    expect(partialOut.rows).toEqual([]);
  });

  it('streams pages through readIlCountyBoards and enforces winner cross-checks end-to-end', async () => {
    const subset: readonly IlCountyBoardTarget[] = [
      {
        county: 'Alexander',
        censusKey: 'census:162119',
        url: 'https://alexandercounty.illinois.gov/county-board/',
        expectedSeats: 3,
      },
      {
        county: 'Grundy',
        censusKey: 'census:124842',
        url: 'https://www.grundycountyil.gov/government/county_board.php',
        expectedSeats: 3,
        requiresWinnerVerification: true,
      },
    ];
    const ctx = mockMultiPageCtx({
      'https://alexandercounty.illinois.gov/county-board/': `
        <html><body><table>
          <tr><td>Commissioner</td><td>Alex Rivera</td></tr>
          <tr><td>Commissioner</td><td>Jamie Brooks</td></tr>
        </table></body></html>`,
      'https://www.grundycountyil.gov/government/county_board.php': `
        <html><body><table>
          <tr><td>District 1</td><td>Taylor Winner</td></tr>
          <tr><td>District 2</td><td>Jordan Second</td></tr>
        </table></body></html>`,
    });

    const winners = new Map([
      ['Alexander', [{ name: 'Alex Rivera' }]],
      ['Grundy', [{ name: 'Taylor Winner', seat: 'District 1' }]],
    ]);

    const read = await readIlCountyBoards(ctx, { targets: subset, winnersByCounty: winners });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(4);
    expect(read.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(read.rows.map((r) => `${r.unit.name}:${r.holder?.full ?? ''}`)).toEqual([
      'Alexander:Alex Rivera',
      'Alexander:Jamie Brooks',
      'Grundy:Taylor Winner',
      'Grundy:Jordan Second',
    ]);

    // Without certified winners, readIlCountyBoards refuses to publish unverified boards.
    const unverifiedRead = await readIlCountyBoards(ctx, { targets: subset });
    expect(unverifiedRead.kind).toBe('format');
  });
});
