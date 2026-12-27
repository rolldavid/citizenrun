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
    const laggingTarget = IL_COUNTY_BOARD_TARGETS.find((t) => t.county === 'Grundy');
    if (laggingTarget === undefined) throw new Error('missing Grundy target');
    const freshHtml = `
      <html><body>
        <table>
          <tr><td>District 1</td><td>Taylor Winner</td><td>Term expires 2030</td></tr>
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
    expect(verified.rows).toHaveLength(1);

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

  it('cross-checks parsed rows against November 2026 winners and holds any page missing a winner', () => {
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

  it('streams pages through readIlCountyBoards and enforces winner cross-checks end-to-end', async () => {
    const subset = IL_COUNTY_BOARD_TARGETS.filter(
      (t) => t.county === 'Alexander' || t.county === 'Grundy',
    );
    const ctx = mockMultiPageCtx({
      'https://alexandercounty.illinois.gov/county-board/': `
        <html><body><table>
          <tr><td>Commissioner</td><td>Alex Rivera</td></tr>
          <tr><td>Commissioner</td><td>Jamie Brooks</td></tr>
        </table></body></html>`,
      'https://www.grundycountyil.gov/government/county_board.php': `
        <html><body><table>
          <tr><td>District 1</td><td>Taylor Winner</td></tr>
        </table></body></html>`,
    });

    const winners = new Map([
      ['Alexander', [{ name: 'Alex Rivera' }]],
      ['Grundy', [{ name: 'Taylor Winner', seat: 'District 1' }]],
    ]);

    const read = await readIlCountyBoards(ctx, { targets: subset, winnersByCounty: winners });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(3);
    expect(read.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(read.rows.map((r) => `${r.unit.name}:${r.holder?.full ?? ''}`)).toEqual([
      'Alexander:Alex Rivera',
      'Alexander:Jamie Brooks',
      'Grundy:Taylor Winner',
    ]);
  });
});
