import { describe, expect, it } from 'vitest';
import { s09Context } from '../../__fixtures__/s09/zz-s09.ts';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import { recordRawSnapshot } from '../../filings/raw-snapshot.ts';
import type { Fetcher, FetchRequest, FetchResult } from '../../lib/fetch/types.ts';
import { stateJudgeSeatsBatch2 } from '../../stages/local/state-judges-batch2.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  WA_COUNTY_PAGES,
  WA_COURTS,
  WA_SUPERIOR_COURT_SEAT_COUNTS,
  parseWaCountyCourtHtml,
  parseWaSuperiorBenchWithPositions,
  readWaCourts,
} from './wa-courts.ts';

describe('wa-courts', () => {
  it('extracts single-seat Superior Court and county District Court judges while ignoring administrators and phone cells', () => {
    const adams = WA_COUNTY_PAGES.find((p) => p.county === 'Adams');
    if (!adams) throw new Error('expected Adams county page');
    const html = `
      <table>
        <tr class="bgheader"><td colspan="3">Superior Court</td></tr>
        <tr><td>K. Avery Mercer, Judge</td><td></td><td>509-555-0100</td></tr>
        <tr><td>Robin Vance, Administrator</td><td></td><td>509-555-0101</td></tr>
        <tr class="bgheader"><td colspan="3">County Clerk</td></tr>
        <tr><td>Casey Hale, County Clerk</td><td></td><td>509-555-0102</td></tr>
        <tr class="bgheader"><td colspan="3">District Court</td></tr>
        <tr><td>Jordan B. Ellis, Judge</td><td></td><td>509-555-0103</td></tr>
        <tr><td>Morgan Tate, Commissioner</td><td></td><td>509-555-0104</td></tr>
      </table>
    `;
    const result = parseWaCountyCourtHtml(html, adams, {
      sourceUrl: 'https://www.courts.wa.gov/court_dir/orgs/124.html',
      readOn: '2026-12-22',
    });
    expect(result?.rows).toHaveLength(2);
    expect(
      result?.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      [null, 'Washington', 'Superior Court Judge, Adams County', 'K. Avery Mercer'],
      ['county', 'Adams County', 'Adams County District Court Judge', 'Jordan B. Ellis'],
    ]);
  });

  it('skips multi-seat Superior Court sections while retaining District Court judges', () => {
    const king = WA_COUNTY_PAGES.find((p) => p.county === 'King');
    if (!king) throw new Error('expected King county page');
    const html = `
      <table>
        <tr class="bgheader"><td colspan="3">Superior Court</td></tr>
        <tr><td>Taylor Brooks, Judge</td><td></td><td>206-555-0100</td></tr>
        <tr class="bgheader"><td colspan="3">District Court</td></tr>
        <tr><td>Quinn Foster, Presiding Judge</td><td></td><td>206-555-0101</td></tr>
      </table>
    `;
    const result = parseWaCountyCourtHtml(html, king, {
      sourceUrl: 'https://www.courts.wa.gov/court_dir/orgs/190.html',
      readOn: '2026-12-22',
    });
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows[0]?.officeTitle).toBe('King County District Court Judge');
    expect(result?.rows[0]?.holder?.full).toBe('Quinn Foster');
  });

  it('parses King County 58-seat Superior Court across courthouse and annex sections with joined positions', () => {
    expect(WA_SUPERIOR_COURT_SEAT_COUNTS['King']).toBe(58);
    const html = `
      <table>
        <tr class="bgheader"><td colspan="3">Superior Court</td></tr>
        <tr><td>Avery Stone, Presiding Judge</td><td></td><td>206-555-0100</td></tr>
        <tr><td>Jordan Reed, Commissioner</td><td></td><td>206-555-0101</td></tr>
        <tr class="bgheader"><td colspan="3">Maleng Regional Justice Center</td></tr>
        <tr><td>Casey Lin, Judge</td><td></td><td>206-555-0102</td></tr>
        <tr class="bgheader"><td colspan="3">Family Law Annex</td></tr>
        <tr><td>Robin Shaw, Judge</td><td></td><td>206-555-0103</td></tr>
        <tr><td>Casey Lin, Judge</td><td></td><td>206-555-0104</td></tr>
      </table>
    `;
    const positions = new Map([
      ['avery stone', 1],
      ['casey a. lin', 24],
      ['robin shaw', 58],
    ]);
    const rows = parseWaSuperiorBenchWithPositions(html, 'King', {
      sourceUrl: 'https://www.courts.wa.gov/court_dir/orgs/190.html',
      readOn: '2026-12-27',
      positionByJudgeName: positions,
    });
    expect(rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Superior Court Judge, King County, Position 1', 'Position 1', 'Avery Stone'],
      ['Superior Court Judge, King County, Position 24', 'Position 24', 'Casey Lin'],
      ['Superior Court Judge, King County, Position 58', 'Position 58', 'Robin Shaw'],
    ]);
  });

  it('wires King County and multi-seat Superior Court positions in readWaCourts from stored scheduled-race exports and seats them via stateJudgeSeatsBatch2', async () => {
    const bucket = createMemoryBucket();
    const csv2028 = Buffer.from(
      [
        '"District","Lead County","County","Office","Term","Incumbent","Filing Fee"',
        '"King County Superior Court","State","King","Judge Position 1","4-year Regular term, Nonpartisan","Avery Stone","$2,446.31"',
        '"King County Superior Court","State","King","Judge Position 24","4-year Regular term, Nonpartisan","Casey A. Lin","$2,446.31"',
        '"King County Superior Court","State","King","Judge Position 56","4-year Regular term, Nonpartisan","Robin Shaw","$2,446.31"',
        '"Benton, Franklin Superior Court","State","Benton, Franklin","Judge Position 2","4-year Regular term, Nonpartisan","Morgan Hale","$2,446.31"',
      ].join('\n'),
    );
    const bodyKey = 'raw/filings/WA/2026-12-27/wa-scheduled-races/200000Z-2028.csv';
    const written = await bucket.putBytes(bodyKey, csv2028, 'text/csv');
    await recordRawSnapshot(bucket, {
      bodyKey,
      url: 'https://voter.votewa.gov/ScheduledRaces.aspx?y=2028',
      fetchedAt: '2026-12-27T20:00:00.000Z',
      status: 200,
      etag: null,
      lastModified: null,
      sha256: written.sha256,
      bytes: written.bytes,
    });

    const pagesByUrl = new Map<string, string>([
      [
        'https://www.courts.wa.gov/court_dir/orgs/190.html',
        `<table>
          <tr class="bgheader"><td colspan="3">Superior Court</td></tr>
          <tr><td>Avery Stone, Presiding Judge</td><td></td><td>206-555-0100</td></tr>
          <tr class="bgheader"><td colspan="3">Maleng Regional Justice Center (MRJC)</td></tr>
          <tr><td>Casey Lin, Judge</td><td></td><td>206-555-0101</td></tr>
          <tr class="bgheader"><td colspan="3">Juvenile Court</td></tr>
          <tr><td>Robin Shaw, Judge</td><td></td><td>206-555-0102</td></tr>
          <tr class="bgheader"><td colspan="3">District Court</td></tr>
          <tr><td>Quinn Foster, Judge</td><td></td><td>206-555-0103</td></tr>
        </table>`,
      ],
      [
        'https://www.courts.wa.gov/court_dir/orgs/263.html',
        `<table>
          <tr class="bgheader"><td colspan="3">Superior Court</td></tr>
          <tr><td>Morgan Hale, Judge</td><td></td><td>509-555-0100</td></tr>
        </table>`,
      ],
      [
        'https://www.courts.wa.gov/court_dir/orgs/271.html',
        `<table>
          <tr class="bgheader"><td colspan="3">Superior Court</td></tr>
          <tr><td>Morgan Hale, Judge</td><td></td><td>509-555-0100</td></tr>
        </table>`,
      ],
    ]);

    const fetcher: Fetcher = {
      fetch: async (req: FetchRequest): Promise<FetchResult> => {
        const body = pagesByUrl.get(req.url);
        if (body === undefined) {
          return { kind: 'error', reason: 'http_status', status: 404 };
        }
        const bytes = Buffer.from(body, 'utf8');
        const cacheKey = `cache/${encodeURIComponent(req.url)}`;
        const stored = await bucket.putBytes(cacheKey, bytes, 'text/html');
        return {
          kind: 'ok',
          status: 200,
          finalUrl: req.url,
          contentType: 'text/html',
          cacheKey,
          sha256: stored.sha256,
          bytes: stored.bytes,
          etag: null,
          lastModified: null,
        };
      },
      download: () => Promise.resolve({ kind: 'error', reason: 'http_status', status: 404 }),
      stream: () => Promise.resolve({ kind: 'error', reason: 'http_status', status: 404 }),
    };
    const ctx = s09Context(bucket, fetcher, { now: '2026-12-27T21:00:00.000Z' });

    const result = await readWaCourts(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    // King County 3 sections (Pos 1, 24, 56) + King District Court + deduplicated Benton/Franklin Pos 2.
    expect(result.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['King County District Court Judge', null, 'Quinn Foster'],
      [
        'Superior Court Judge, Benton and Franklin Counties, Position 2',
        'Position 2',
        'Morgan Hale',
      ],
      ['Superior Court Judge, King County, Position 1', 'Position 1', 'Avery Stone'],
      ['Superior Court Judge, King County, Position 24', 'Position 24', 'Casey Lin'],
      ['Superior Court Judge, King County, Position 56', 'Position 56', 'Robin Shaw'],
    ]);

    // Verify zero-collision placement onto King County Superior Court template offices.
    const storedRead: RosterRead<StoredDirectories> = {
      state: 'WA',
      source: 'directories',
      read_on: '2026-12-27',
      read_at: '2026-12-27T21:00:00.000Z',
      payload: {
        outcomes: { [WA_COURTS.key]: 'ok' },
        rows: result.rows.map((r): DirectoryHolder => ({
          directory: r.directory,
          unit_name: r.unit.name,
          unit_kind: r.unit.kind,
          office_title: r.officeTitle,
          body_name: r.bodyName,
          seat: r.seat,
          name: r.holder?.full ?? null,
          first: r.holder?.first ?? null,
          middle: r.holder?.middle ?? null,
          last: r.holder?.last ?? null,
          suffix: r.holder?.suffix ?? null,
          role: r.role,
          term_start: r.termStart,
          term_end: r.termEnd,
          term_years: r.termYears,
          body_size: r.bodySize,
          meeting_schedule: r.meetingSchedule,
          unit_site: r.unitSite,
          body_page: r.bodyPage,
          source_url: r.sourceUrl,
          quote: r.quote,
          read_on: r.readOn,
        })),
      },
    };
    const makeKingOffice = (pos: number) =>
      office(`wa-superior-court-judge-king-county-position-${String(pos)}`, {
        jurisdiction_key: 'state:WA',
        office_type_id: 'trial-judge',
        title: `Superior Court Judge, King County, Position ${String(pos)}`,
        district_key: `wa:superior-court-king:position-${String(pos)}`,
        seats: 1,
        placeholder: false,
        partisan: false,
        term_years: 4,
      });
    const offices = [1, 24, 56].map(makeKingOffice);
    const holdings = stateJudgeSeatsBatch2({
      read: storedRead,
      now: new Date('2026-12-27T21:00:00.000Z'),
      refs: offices.map((o) =>
        officeRef(o.slug, {
          jurisdiction_key: o.jurisdiction_key,
          jurisdiction_kind: 'state',
          office_type_id: o.office_type_id,
          seats: o.seats,
          district_key: o.district_key,
          county_geoid: null,
        }),
      ),
      records: new Map(offices.map((o) => [o.slug, o])),
      units: [],
      blocked: new Set(),
    });
    expect(holdings.map((h) => [h.officeKey, h.seatLabel, h.name])).toEqual([
      ['wa-superior-court-judge-king-county-position-1', 'Position 1', 'Avery Stone'],
      ['wa-superior-court-judge-king-county-position-24', 'Position 24', 'Casey Lin'],
      ['wa-superior-court-judge-king-county-position-56', 'Position 56', 'Robin Shaw'],
    ]);
  });

  it('matches Superior Court bench positions across nickname and formal-name spellings without ambiguous collisions', () => {
    const html = `
      <table>
        <tr class="bgheader"><td colspan="2">Superior Court</td></tr>
        <tr><td>Mike Holloway, Judge</td></tr>
        <tr><td>Bill Carver, Presiding Judge</td></tr>
        <tr><td>Alex Rivera, Judge</td></tr>
      </table>
    `;
    const rows = parseWaSuperiorBenchWithPositions(html, 'Benton', {
      sourceUrl: 'https://www.courts.wa.gov/court_dir/orgs/123.html',
      readOn: '2026-12-28',
      positionByJudgeName: new Map([
        ['michael holloway', 2],
        ['william carver', 5],
        // Ambiguous: two different positions match "Alex Rivera" via nickname/initial.
        ['alexander rivera', 6],
        ['alexandra rivera', 7],
      ]),
    });
    expect(rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Position 2', 'Mike Holloway'],
      ['Position 5', 'Bill Carver'],
    ]);
  });
});
