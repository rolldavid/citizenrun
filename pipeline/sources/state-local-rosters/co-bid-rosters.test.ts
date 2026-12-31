import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  CO_BID_ROSTERS,
  CO_EXCLUDED_BIDS,
  CO_VERIFIED_BIDS,
  SOURCE_IDS,
  extractBidScopedLines,
  isExcludedCoBidOrRestrictedDistrict,
  parseCoBidAgendaText,
  parseCoBidElectionPdf,
  parseCoBidHtmlBoard,
  readCoBidRosters,
} from './co-bid-rosters.ts';
import { rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-29';

function mockCtx(routes: Readonly<Record<string, string | Uint8Array>>): RunContext {
  const fetcher: Fetcher = {
    fetch: vi.fn(),
    download: vi.fn(),
    stream: async (req, consume): Promise<StreamResult> => {
      const hit = routes[req.url];
      if (hit === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const buf = typeof hit === 'string' ? Buffer.from(hit, 'utf8') : Buffer.from(hit);
      const meta: StreamMeta = {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: buf.byteLength,
      };
      const outcome = await consume(Readable.from([buf]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: buf.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  return {
    runId: 'test-run',
    today: READ_ON,
    now: new Date('2026-12-29T12:00:00Z'),
    fetcher,
    bucket: { put: vi.fn(), getBytes: vi.fn() },
    log: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    },
  } as unknown as RunContext;
}

describe('co-bid-rosters', () => {
  it('registers the 23 verified elected BIDs plus Painted Prairie BIDs 1-2 and excludes appointed/landowner districts', () => {
    expect(SOURCE_IDS).toEqual([CO_BID_ROSTERS.key]);
    expect(CO_VERIFIED_BIDS).toHaveLength(25);
    expect(
      CO_VERIFIED_BIDS.some(
        (b) => b.name === 'Painted Prairie Business Improvement District No. 1',
      ),
    ).toBe(true);
    expect(
      CO_VERIFIED_BIDS.some(
        (b) => b.name === 'Painted Prairie Business Improvement District No. 2',
      ),
    ).toBe(true);

    // Downtown Denver BID (mayor-appointed) and Westray BID (unverified selection) stay excluded.
    expect(CO_EXCLUDED_BIDS.get('16022')).toBe('appointed_by_mayor');
    expect(CO_EXCLUDED_BIDS.get('67768')).toBe('selection_unverified');
    expect(
      isExcludedCoBidOrRestrictedDistrict('Downtown Denver Business Improvement District', '16022'),
    ).toBe(true);
    expect(
      isExcludedCoBidOrRestrictedDistrict('Westray Business Improvement District', '67768'),
    ).toBe(true);

    // Restricted landowner-only districts must remain excluded.
    expect(isExcludedCoBidOrRestrictedDistrict('Kiowa County Conservation District')).toBe(true);
    expect(
      isExcludedCoBidOrRestrictedDistrict(
        'Upper Black Squirrel Creek Groundwater Management District',
      ),
    ).toBe(true);
    expect(isExcludedCoBidOrRestrictedDistrict('Pioneer Cemetery District')).toBe(true);
    expect(isExcludedCoBidOrRestrictedDistrict('Berthoud Community Library District')).toBe(true);
  });

  it('isolates only the BID block on shared Metropolitan + BID agendas and preserves vacancies and starred 2029 checks', () => {
    const agendaText = [
      'NOTICE OF SPECIAL MEETING AND AGENDA',
      'November 11, 2026',
      'Fourth Street Crossing Metropolitan District',
      'Samuel Ortiz, President (May 2027)',
      'Vacant (May 2027)',
      'Fourth Street Crossing Business Improvement District',
      'Jordan Vance, President (May 2027) 123 Main St, 303-555-0142',
      'Elena Rostova, Secretary (May 2029) erostova@example.invalid',
      'Vacant, Treasurer (May 2029)*',
      'Marcus Chen, Director (May 2027)',
      'Priya Nair, Assistant Secretary (May 2029)',
    ].join('\n');

    const scoped = extractBidScopedLines(agendaText);
    expect(scoped.some((l) => l.includes('Samuel Ortiz'))).toBe(false);
    expect(scoped.some((l) => l.includes('Jordan Vance'))).toBe(true);

    const parsed = parseCoBidAgendaText(
      agendaText,
      {
        lgId: '67201',
        name: 'Fourth Street Crossing Business Improvement District',
        county: 'Summit',
        sharedMetroSite: true,
      },
      {
        sourceUrl: 'https://www.fourthstreetcrossingdistricts.com/files/agenda-2026-11-11.pdf',
        readOn: READ_ON,
      },
    );

    expect(parsed.rejectedReason).toBeNull();
    expect(parsed.asOf).toBe('2026-11-11');
    expect(parsed.namedCount).toBe(4);
    expect(parsed.vacantCount).toBe(1);
    expect(parsed.starredVacancy2029Count).toBe(1);
    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.some((r) => r.holder?.full === 'Samuel Ortiz')).toBe(false);

    const vacantRow = parsed.rows.find((r) => r.vacant === true);
    expect(vacantRow?.holder).toBeNull();
    expect(vacantRow?.termEnd).toBe('2029-05');
    expect(vacantRow?.electionYears).toEqual([2027]);

    for (const row of parsed.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('rejects stale 2025 agendas and ballot-issue-only special election certificates', () => {
    const staleAgenda = [
      'October 15, 2025',
      'Sample Business Improvement District',
      'Jordan Vance\tPresident\tMay 2027',
    ].join('\n');

    const stale = parseCoBidAgendaText(
      staleAgenda,
      { lgId: '67461', name: 'Windler Business Improvement District No. 1', county: 'Adams' },
      { sourceUrl: 'https://www.windlermetrodistrict.com/files/agenda-2025.pdf', readOn: READ_ON },
    );
    expect(stale.rejectedReason).toBe('stale_agenda_year');
    expect(stale.rows).toEqual([]);

    const ballotIssueOnly = [
      'Statement and Certificate of Special Election Results',
      'May 5, 2026',
      'Ballot Issue A — Property Tax Limit Waiver: 14 Yes, 2 No',
    ].join('\n');

    const negativeControl = parseCoBidElectionPdf(
      ballotIssueOnly,
      {
        lgId: 'painted-prairie-bid-1',
        name: 'Painted Prairie Business Improvement District No. 1',
        county: 'Adams',
      },
      {
        sourceUrl: 'https://www.paintedprairiemetrodistrict.com/files/special-2026.pdf',
        readOn: READ_ON,
      },
    );
    expect(negativeControl.rejectedReason).toBe('ballot_issue_only');
    expect(negativeControl.rows).toEqual([]);
  });

  it('parses Painted Prairie BID election certificates and shared HTML board tables without Metro bleed', () => {
    const certText = [
      'Painted Prairie Business Improvement District No. 1',
      'Canvass Board Statement and Certificate of Election Results',
      'May 6, 2025',
      'The following directors were declared elected:',
      'Devon Brooks to a 4-year term (2025-2029)',
      'Hannah Kim to a 4-year term (2025-2029)',
      'No candidates\t0\tMay 2027',
    ].join('\n');

    const cert = parseCoBidElectionPdf(
      certText,
      {
        lgId: 'painted-prairie-bid-1',
        name: 'Painted Prairie Business Improvement District No. 1',
        county: 'Adams',
      },
      {
        sourceUrl: 'https://www.paintedprairiemetrodistrict.com/elections',
        readOn: READ_ON,
      },
    );
    expect(cert.rejectedReason).toBeNull();
    expect(cert.namedCount).toBe(2);
    expect(cert.vacantCount).toBe(1);
    expect(cert.rows.map((r) => r.holder?.full ?? 'VACANT')).toEqual([
      'Devon Brooks',
      'Hannah Kim',
      'VACANT',
    ]);

    const sharedHtml = `
      <html><body>
        <h2>Painted Prairie Metropolitan Districts 1-12</h2>
        <table>
          <tr><th>Name</th><th>Office</th><th>Term</th></tr>
          <tr><td>Owen Brooks</td><td>President</td><td>May 2027</td></tr>
        </table>
        <h2>Painted Prairie Business Improvement District Nos. 1 and 2</h2>
        <table>
          <tr><th>Name</th><th>Office</th><th>Term</th></tr>
          <tr><td>Tessa Reid</td><td>President</td><td>May 2029</td></tr>
          <tr><td>Vacant</td><td>Director</td><td>May 2027</td></tr>
        </table>
      </body></html>
    `;
    const htmlParsed = parseCoBidHtmlBoard(
      sharedHtml,
      {
        lgId: 'painted-prairie-bid-2',
        name: 'Painted Prairie Business Improvement District No. 2',
        county: 'Adams',
        sharedMetroSite: true,
      },
      {
        sourceUrl: 'https://www.paintedprairiemetrodistrict.com/board-members',
        readOn: READ_ON,
      },
    );
    expect(htmlParsed.rejectedReason).toBeNull();
    expect(htmlParsed.rows).toHaveLength(2);
    expect(htmlParsed.rows.some((r) => r.holder?.full === 'Owen Brooks')).toBe(false);
    expect(htmlParsed.rows[0]?.holder?.full).toBe('Tessa Reid');
    expect(htmlParsed.rows[1]?.vacant).toBe(true);
  });

  it('runs readCoBidRosters end-to-end streaming in memory', async () => {
    const url = 'https://www.firstandmainbid.com/first-main-bid-board-members';
    const html = `
      <table>
        <tr><th>Name</th><th>Title</th><th>Term</th></tr>
        <tr><td>Caleb Foster</td><td>President</td><td>May 2027</td></tr>
        <tr><td>Nadia Patel</td><td>Treasurer</td><td>May 2029</td></tr>
      </table>
    `;
    const ctx = mockCtx({ [url]: html });
    const firstBid = CO_VERIFIED_BIDS[0];
    expect(firstBid).toBeDefined();
    const out = await readCoBidRosters(ctx, {
      entries: firstBid !== undefined ? [firstBid] : [],
    });
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.rows).toHaveLength(2);
      expect(out.rows.every((r) => r.selection === 'elected')).toBe(true);
      expect(out.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    }
  });
});
