import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_CDD_SITES,
  FL_CDD_SITES_KEY,
  extractFlCddSupervisors,
  flCddSitesDailyWindow,
  loadFlCddBoards,
  parseFlCddBoardHtml,
  parseFlCddMeetingsHtml,
  parseTermEnd,
  readFlCddSites,
  type FlCddBoardEntry,
} from './fl-cdd-sites.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');

function makeMockCtx(
  pages: Readonly<Record<string, string>>,
  today = '2026-12-27',
): { readonly ctx: RunContext; readonly requestedUrls: string[] } {
  const requestedUrls: string[] = [];
  const ctx = {
    today,
    now: new Date(`${today}T12:00:00.000Z`),
    bucket: {
      getBytes: (key: string) => {
        const body = pages[key];
        return Promise.resolve(body === undefined ? null : new TextEncoder().encode(body));
      },
    },
    fetcher: {
      fetch: (req: { readonly url: string }) => {
        requestedUrls.push(req.url);
        const body = pages[req.url];
        if (body === undefined) {
          return Promise.resolve({ kind: 'http_error', url: req.url, status: 404 });
        }
        return Promise.resolve({
          kind: 'ok',
          url: req.url,
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          cacheKey: req.url,
        });
      },
    },
  } as unknown as RunContext;
  return { ctx, requestedUrls };
}

describe('fl-cdd-sites', () => {
  it('associates post-name seat and expiration lines with the preceding supervisor and stops at staff', () => {
    const html = `
      <div>
        <p>Board of Supervisors</p>
        <p>Ann Bell, Chairman</p>
        <p>Expires: 11/2028</p>
        <p>Seat #1</p>
        <p>Vacant, Assistant Secretary</p>
        <p>Expires: 11/2030</p>
        <p>Seat #2</p>
        <p>Bo Carr, Vice Chair</p>
        <p>Expires: 11/2030</p>
        <p>Seat #3</p>
        <p>District Services</p>
        <p>John Manager, District Manager</p>
      </div>`;

    const extracted = extractFlCddSupervisors(html);
    expect(extracted.vacantCount).toBe(1);
    expect(extracted.supervisors.map((s) => [s.name, s.seat, s.termEnd])).toEqual([
      ['Ann Bell', 1, '2028-11'],
      ['Bo Carr', 3, '2030-11'],
    ]);
  });

  it('handles pre-seat numbered layout, drops terms older than one year, retains recently ended terms, and isolates voter seats', () => {
    const html = `
      <div>
        <p>Board of Supervisors</p>
        <p>1</p>
        <p>Ann Bell</p>
        <p>Chair</p>
        <p>Term Expiration: November 2028</p>
        <p>2</p>
        <p>Bo Carr</p>
        <p>Assistant Secretary</p>
        <p>Term Expiration: November 2025</p>
        <p>3</p>
        <p>Clara Diaz</p>
        <p>Supervisor</p>
        <p>Appointed</p>
        <p>Term Expiration: November 2026</p>
        <p>4</p>
        <p>Dan Lee</p>
        <p>Supervisor</p>
        <p>Term Expiration: November 2028</p>
        <p>District Staff</p>
      </div>`;

    const result = parseFlCddBoardHtml(html, {
      districtName: 'Parkland Community Development District',
      county: 'Broward',
      sourceUrl: 'https://parklandcdd.net/about.php',
      readOn: '2027-01-05',
      voterSeats: new Set([1, 2, 3]), // Seat 4 is landowner-elected -> held!
    });

    expect(result.heldLandownerCount).toBe(1);
    expect(result.heldExpiredCount).toBe(1);
    expect(result.rows.map((r) => [r.holder?.full, r.seat, r.selection, r.termEnd])).toEqual([
      ['Ann Bell', 'Seat 1', 'elected', '2028-11'],
      ['Clara Diaz', 'Seat 3', 'appointed', '2026-11'],
    ]);
  });

  it('parses dash ranges, standalone dates, dot separators, and rejects ZIP codes or start-only dates', () => {
    expect(parseTermEnd('11/24 - 11/2028')).toEqual({ year: 2028, iso: '2028-11' });
    expect(parseTermEnd('11/2026 - 11/2030')).toEqual({ year: 2030, iso: '2030-11' });
    expect(parseTermEnd('Nov 2024 - Nov 2028')).toEqual({ year: 2028, iso: '2028-11' });
    expect(parseTermEnd('Nov 2026 - 2030')).toEqual({ year: 2030, iso: '2030-11' });
    expect(parseTermEnd('November 2024 to November 2028')).toEqual({ year: 2028, iso: '2028-11' });
    expect(parseTermEnd('4-Year Term: 2024-2028')).toEqual({ year: 2028, iso: '2028' });
    expect(parseTermEnd('Appointed 04/2025 - 11/2028')).toEqual({ year: 2028, iso: '2028-11' });
    expect(parseTermEnd('Thru 11/2028')).toEqual({ year: 2028, iso: '2028-11' });
    expect(parseTermEnd('Exp. 11/2028')).toEqual({ year: 2028, iso: '2028-11' });
    expect(parseTermEnd('Term Expires: 11.2028')).toEqual({ year: 2028, iso: '2028-11' });
    expect(parseTermEnd('Term Expires: Nov – 2030')).toEqual({ year: 2030, iso: '2030-11' });
    expect(parseTermEnd('Term Expires: 2030')).toEqual({ year: 2030, iso: '2030' });
    expect(parseTermEnd('GE - 11/2028')).toEqual({ year: 2028, iso: '2028-11' });
    expect(parseTermEnd('11/2030')).toEqual({ year: 2030, iso: '2030-11' });
    expect(parseTermEnd('Nov 2030')).toEqual({ year: 2030, iso: '2030-11' });
    expect(parseTermEnd('2030', { allowBareYear: true })).toEqual({ year: 2030, iso: '2030' });

    // Must reject ZIP codes, addresses, fiscal years, ordinances, and start-only dates
    expect(parseTermEnd('Lake Mary, FL 32746')).toBeNull();
    expect(parseTermEnd('Fiscal Year 2026-2027')).toBeNull();
    expect(parseTermEnd('Sarasota County Ordinance No. 2010-070')).toBeNull();
    expect(parseTermEnd('Elected: 11/05/2024')).toBeNull();
    expect(parseTermEnd('Appointed: 08/17/26')).toBeNull();
    expect(parseTermEnd('Re-elected 11/2024')).toBeNull();
  });

  it('recovers quoted/parenthesized nicknames, parenthetical roles, and refuses titles as names', () => {
    const html = `
      <div>
        <h2>Board of Supervisors</h2>
        <p>Eugene "Skip" Carney, Vice Chairman</p>
        <p>Term Expires: November 2028</p>
        <p>Seat #1</p>
        <p>James (Jim) Klinck</p>
        <p>Seat #2</p>
        <p>Nov 2026 - Nov 2030</p>
        <p>Anthony Snyder (Chair)</p>
        <p>Seat #3</p>
        <p>Thru 11/2028</p>
        <p>Vice Chairperson</p>
        <p>Seat #4</p>
        <p>Term Expires: 11/2028</p>
        <p>District Manager</p>
        <p>Jane Staff</p>
      </div>`;

    const extracted = extractFlCddSupervisors(html);
    expect(extracted.supervisors.map((s) => [s.name, s.seat, s.termEnd])).toEqual([
      ['Eugene "Skip" Carney', 1, '2028-11'],
      ['James (Jim) Klinck', 2, '2030-11'],
      ['Anthony Snyder', 3, '2028-11'],
    ]);
  });

  it('enforces the Fla. Stat. § 190.006 landowner-elected guard and holds undated recent-cycle seats', () => {
    const html = `
      <div>
        <h2>Board of Supervisors</h2>
        <p>Seat #1</p><p>Alice Ward</p><p>Chair</p><p>11/2024 - 11/2028</p>
        <p>Seat #2</p><p>Bob Chen</p><p>Supervisor</p><p>LOE - 11/2028</p>
        <p>Seat #3</p><p>Carla Ruiz</p><p>Supervisor</p>
        <p>Seat #4</p><p>David Park</p><p>Supervisor</p>
      </div>`;

    // Landowner-only district (0 voter seats): holds every supervisor
    const landownerOnly = parseFlCddBoardHtml(html, {
      districtName: 'Village Community Development District 15',
      county: 'Sumter County',
      sourceUrl: 'https://www.districtgov.org/districts/residential/fifteen/',
      readOn: '2026-12-27',
      voterSeats: new Set(),
    });
    expect(landownerOnly.rows).toEqual([]);
    expect(landownerOnly.heldLandownerCount).toBe(4);

    // Mixed district: Seat 2 explicitly marked LOE (landowner), Seat 3 undated voted 2024 (safe),
    // Seat 4 undated voted 2026 (held because 2026 cycle completed without a printed post-2026 term)
    const mixed = parseFlCddBoardHtml(html, {
      districtName: 'Sample Mixed Community Development District',
      county: 'Pasco County',
      sourceUrl: 'https://example.org/elections',
      readOn: '2026-12-27',
      voterSeats: new Set([1, 2, 3, 4]),
      seatElectionYears: { '1': 2024, '2': 2024, '3': 2024, '4': 2026 },
    });
    expect(mixed.heldLandownerCount).toBe(1);
    expect(mixed.heldExpiredCount).toBe(1);
    expect(mixed.rows.map((r) => [r.holder?.full, r.seat, r.termEnd])).toEqual([
      ['Alice Ward', 'Seat 1', '2028-11'],
      ['Carla Ruiz', 'Seat 3', null],
    ]);
  });

  it('parses real Hawks Point fixture (Seat | Member | Position | Term before-name table + dash terms)', async () => {
    const { bytes, meta } = await readSavedSample(
      join(FIXTURES, 'fl-cdd-hawks-point-elections.html'),
    );
    const html = new TextDecoder('utf-8').decode(bytes);
    const result = parseFlCddBoardHtml(html, {
      districtName: 'Hawks Point Community Development District',
      county: 'Hillsborough County',
      sourceUrl: meta.url,
      readOn: '2026-12-27',
      voterSeats: new Set([1, 2, 3, 4, 5]),
    });

    expect(result.droppedContact).toBe(0);
    expect(result.rows.map((r) => [r.seat, r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Seat 1', 'David Reeves', 'Assistant Secretary', '2028-11'],
      ['Seat 2', 'Caryn Williams', 'Chairwoman', '2030-11'],
      ['Seat 3', 'Russell Wadsworth', 'Assistant Secretary', '2028-11'],
      ['Seat 4', 'Arnitra Gollett', 'Assistant Secretary', '2030-11'],
      ['Seat 5', 'Mary Ann Korte', 'Vice Chairwoman', '2030-11'],
    ]);
  });

  it('parses real Estancia at Wiregrass fixture (Seat-before-name + standalone MM/YYYY cells)', async () => {
    const { bytes, meta } = await readSavedSample(
      join(FIXTURES, 'fl-cdd-estancia-wiregrass-board.html'),
    );
    const html = new TextDecoder('utf-8').decode(bytes);
    const result = parseFlCddBoardHtml(html, {
      districtName: 'Estancia at Wiregrass Community Development District',
      county: 'Pasco County',
      sourceUrl: meta.url,
      readOn: '2026-12-27',
      voterSeats: new Set([1, 2, 3, 4, 5]),
    });

    expect(result.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Seat 1', 'Tami Taylor', '2028-11'],
      ['Seat 2', 'Keith Pringle', '2030-11'],
      ['Seat 3', 'Brian Ostrowski', '2028-11'],
      ['Seat 4', 'Randy Garrison', '2028-11'],
      ['Seat 5', 'Luke Richardson', '2030-11'],
    ]);
  });

  it('parses real Champions Reserve fixture (bare seat after name, two date columns, refuses Date Elected header)', async () => {
    const { bytes, meta } = await readSavedSample(
      join(FIXTURES, 'fl-cdd-champions-reserve-board.html'),
    );
    const html = new TextDecoder('utf-8').decode(bytes);
    const result = parseFlCddBoardHtml(html, {
      districtName: "Champion's Reserve Community Development District",
      county: 'Polk County',
      sourceUrl: meta.url,
      readOn: '2026-12-27',
      voterSeats: new Set([1, 2, 3, 4, 5]),
    });

    expect(result.vacantCount).toBe(1);
    expect(result.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Seat 1', 'Kyle Davis', '2028-11'],
      ['Seat 2', 'Kevin Heidinger', '2028-11'],
      ['Seat 4', 'Terry Alfrey', '2030-11'],
      ['Seat 5', 'Shawna Davis', '2030-11'],
    ]);
  });

  it('parses real Blackburn Creek fixture (Name Seat N inline, refuses Vice Chairperson as name)', async () => {
    const { bytes, meta } = await readSavedSample(
      join(FIXTURES, 'fl-cdd-blackburn-creek-board.html'),
    );
    const html = new TextDecoder('utf-8').decode(bytes);
    const result = parseFlCddBoardHtml(html, {
      districtName: 'Blackburn Creek Cdd',
      county: 'Sarasota County',
      sourceUrl: meta.url,
      readOn: '2026-12-27',
      voterSeats: new Set([1, 2, 3, 4, 5]),
    });

    expect(result.rows.map((r) => [r.seat, r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Seat 1', 'Michael Sprout', 'Vice Chairperson', '2028-11'],
      ['Seat 2', 'Kevin Johnson', 'Assistant Secretary', '2030-11'],
      ['Seat 3', 'Phil Davis', 'Assistant Secretary', '2030-11'],
      ['Seat 4', 'Tom Ratsky', 'Assistant Secretary', '2030-11'],
      ['Seat 5', 'Kirk Fegley', 'Chairperson', '2028-11'],
    ]);
  });

  it('splits real Brooks of Bonita Springs shared RRI fixture by district heading and enforces the 1-year term-end reader floor', async () => {
    const { bytes, meta } = await readSavedSample(join(FIXTURES, 'fl-cdd-brooks-bonita-rri.html'));
    const html = new TextDecoder('utf-8').decode(bytes);

    // On 2026-12-27, 2026-11 terms are within the 1-year reader floor and pass through to stage 9.
    const brooks1Recent = parseFlCddBoardHtml(html, {
      districtName: 'Brooks of Bonita Springs Community Development District',
      county: 'Lee County',
      sourceUrl: meta.url,
      readOn: '2026-12-27',
      voterSeats: new Set([1, 2, 3, 4, 5]),
    });
    expect(brooks1Recent.supervisors).toHaveLength(5);
    expect(brooks1Recent.heldExpiredCount).toBe(0);
    expect(brooks1Recent.rows).toHaveLength(5);

    // Once >1 year past 2026-11 (2028-01-01), the 11/2026 seats drop past the reader floor.
    const brooks1 = parseFlCddBoardHtml(html, {
      districtName: 'Brooks of Bonita Springs Community Development District',
      county: 'Lee County',
      sourceUrl: meta.url,
      readOn: '2028-01-01',
      voterSeats: new Set([1, 2, 3, 4, 5]),
    });
    expect(brooks1.supervisors).toHaveLength(5);
    expect(brooks1.heldExpiredCount).toBe(2);
    expect(brooks1.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Seat 1', 'Edward A. Franklin', '2028-11'],
      ['Seat 2', 'James A. Merritt', '2028-11'],
      ['Seat 3', 'Charles Orlando', '2028-11'],
    ]);

    const brooks2 = parseFlCddBoardHtml(html, {
      districtName: 'Brooks of Bonita Springs II Community Development District',
      county: 'Lee County',
      sourceUrl: meta.url,
      readOn: '2028-01-01',
      voterSeats: new Set([1, 2, 3, 4, 5]),
    });
    expect(brooks2.supervisors).toHaveLength(5);
    expect(brooks2.heldExpiredCount).toBe(3);
    expect(brooks2.rows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Seat 1', 'Lynn Bunting', '2028-11'],
      ['Seat 2', 'Kenneth Gould', '2028-11'],
    ]);
  });

  it('loads all 163 checked Florida CDD boards from data/fl-cdd-boards.json and excludes wrong-body hosts', async () => {
    const boards = await loadFlCddBoards();
    expect(boards).toHaveLength(163);
    expect(new Set(boards.map((b) => b.censusKey)).size).toBe(163);

    const activeOpen = boards.filter((b) => !b.inCountyTable && b.voterSeats.length > 0);
    const landownerOnly = boards.filter((b) => b.voterSeats.length === 0);
    const countyTable = boards.filter((b) => b.inCountyTable);
    expect(activeOpen).toHaveLength(129);
    expect(landownerOnly).toHaveLength(3);
    expect(countyTable).toHaveLength(31);

    // Excluded out-of-state / wrong-body hosts must never appear in the checked board table
    const hosts = new Set(boards.map((b) => new URL(b.url).hostname.toLowerCase()));
    expect(hosts.has('www.lakeshorecdd.org')).toBe(false);
    expect(hosts.has('www.meadowpointecdd.com')).toBe(false);
    expect(hosts.has('www.meadowpointe4cdd.org')).toBe(false);
    expect(hosts.has('centurygardenscdd.org')).toBe(false);
    expect(hosts.has('www.southdadecdd.com')).toBe(false);
  });

  it('triggers daily refresh window only in November of even-numbered election years', () => {
    expect(flCddSitesDailyWindow('2026-11-01')).toBe(true);
    expect(flCddSitesDailyWindow('2026-11-30')).toBe(true);
    expect(flCddSitesDailyWindow('2028-11-15')).toBe(true);
    expect(flCddSitesDailyWindow('2026-10-31')).toBe(false);
    expect(flCddSitesDailyWindow('2026-12-01')).toBe(false);
    expect(flCddSitesDailyWindow('2027-11-10')).toBe(false);
  });

  it('reads active boards via readFlCddSites, skips landowner-only and county-table boards, and deduplicates shared URLs', async () => {
    const { bytes: hawksBytes } = await readSavedSample(
      join(FIXTURES, 'fl-cdd-hawks-point-elections.html'),
    );
    const { bytes: brooksBytes } = await readSavedSample(
      join(FIXTURES, 'fl-cdd-brooks-bonita-rri.html'),
    );
    const hawksHtml = new TextDecoder('utf-8').decode(hawksBytes);
    const brooksHtml = new TextDecoder('utf-8').decode(brooksBytes);

    const sampleBoards: readonly FlCddBoardEntry[] = [
      {
        censusKey: 'census:219631',
        districtName: 'Hawks Point Community Development District',
        county: 'Hillsborough County',
        url: 'https://www.hawkspointcdd.org/elections',
        voterSeats: [1, 2, 3, 4, 5],
        seatElectionYears: { '1': 2024, '2': 2026, '3': 2024, '4': 2026, '5': 2026 },
        inCountyTable: false,
      },
      {
        censusKey: 'census:251798',
        districtName: 'Village Community Development District 15',
        county: 'Sumter County',
        url: 'https://www.districtgov.org/districts/residential/fifteen/',
        voterSeats: [],
        seatElectionYears: {},
        inCountyTable: false,
      },
      {
        censusKey: 'census:196830',
        districtName: 'Brooks of Bonita Springs Community Development District',
        county: 'Lee County',
        url: 'https://brookscdds.net/rri',
        voterSeats: [1, 2, 3, 4, 5],
        seatElectionYears: { '1': 2024, '2': 2024, '3': 2024, '4': 2026, '5': 2026 },
        inCountyTable: true,
      },
      {
        censusKey: 'census:196831',
        districtName: 'Brooks of Bonita Springs II Community Development District',
        county: 'Lee County',
        url: 'https://brookscdds.net/rri',
        voterSeats: [1, 2, 3, 4, 5],
        seatElectionYears: { '1': 2024, '2': 2024, '3': 2026, '4': 2026, '5': 2026 },
        inCountyTable: true,
      },
    ];

    // Default mode: skips landowner-only (0 voterSeats) and county-table boards
    const { ctx, requestedUrls } = makeMockCtx({
      'https://www.hawkspointcdd.org/elections': hawksHtml,
      'https://brookscdds.net/rri': brooksHtml,
    });
    const openRead = await readFlCddSites(ctx, { boards: sampleBoards });
    expect(openRead.kind).toBe('ok');
    if (openRead.kind !== 'ok') return;
    expect(openRead.directory).toBe(FL_CDD_SITES_KEY);
    expect(FL_CDD_SITES.key).toBe(FL_CDD_SITES_KEY);
    expect(requestedUrls).toEqual(['https://www.hawkspointcdd.org/elections']);
    expect(openRead.rows).toHaveLength(5);

    // With includeCountyTable: true, fetches brookscdds.net/rri only once for both districts
    const { ctx: allCtx, requestedUrls: allUrls } = makeMockCtx({
      'https://www.hawkspointcdd.org/elections': hawksHtml,
      'https://brookscdds.net/rri': brooksHtml,
    });
    const allRead = await readFlCddSites(allCtx, {
      boards: sampleBoards,
      includeCountyTable: true,
    });
    expect(allRead.kind).toBe('ok');
    if (allRead.kind !== 'ok') return;
    expect(allUrls).toEqual([
      'https://www.hawkspointcdd.org/elections',
      'https://brookscdds.net/rri',
    ]);
    expect(allRead.rows).toHaveLength(15); // 5 Hawks Point + 5 Brooks I + 5 Brooks II (within 1-year reader floor)
  });

  it('parses SchoolStatus /meetings pages, keeping budget workshops and dropping cancelled meetings', () => {
    const html = `
      <div>
        <h2>Upcoming Meetings</h2>
        <div><span>Jan</span><span>14</span><p>Regular Board of Supervisors Meeting</p><p>Clubhouse Ballroom</p><p>6:00 PM</p></div>
        <div><span>Feb</span><span>11</span><p>Budget Workshop</p><p>Community Center</p><p>5:30 PM</p></div>
        <div><span>Mar</span><span>11</span><p>Regular Meeting - Cancelled</p><p>Clubhouse Ballroom</p><p>6:00 PM</p></div>
      </div>`;

    const meetings = parseFlCddMeetingsHtml(html, {
      sourceUrl: 'https://www.lacollinacdd.com/meetings',
      defaultYear: 2027,
    });
    expect(meetings).toEqual([
      {
        date: '2027-01-14',
        title: 'Regular Board of Supervisors Meeting',
        location: 'Clubhouse Ballroom',
        time: '6:00 PM',
        sourceUrl: 'https://www.lacollinacdd.com/meetings',
      },
      {
        date: '2027-02-11',
        title: 'Budget Workshop',
        location: 'Community Center',
        time: '5:30 PM',
        sourceUrl: 'https://www.lacollinacdd.com/meetings',
      },
    ]);
  });

  it('polls distinct FL CDD hosts concurrently via runHostPool while keeping same-host URLs serial', async () => {
    const html = `<div><h2>Board of Supervisors</h2><p>Avery Vance, Chair</p><p>Seat 1</p><p>Expires 11/2028</p></div>`;
    let active = 0;
    let peakActive = 0;
    const activeByHost = new Map<string, number>();
    let sameHostOverlap = false;

    const boards = [
      {
        censusKey: 'census:120101',
        districtName: 'Alpha CDD',
        county: 'Hillsborough',
        url: 'https://alpha-cdd.example.invalid/board',
        voterSeats: [1],
        seatElectionYears: {},
        inCountyTable: false,
      },
      {
        censusKey: 'census:120102',
        districtName: 'Beta CDD',
        county: 'Hillsborough',
        url: 'https://beta-cdd.example.invalid/board',
        voterSeats: [1],
        seatElectionYears: {},
        inCountyTable: false,
      },
      {
        censusKey: 'census:120103',
        districtName: 'Gamma CDD',
        county: 'Hillsborough',
        url: 'https://alpha-cdd.example.invalid/board-2',
        voterSeats: [1],
        seatElectionYears: {},
        inCountyTable: false,
      },
    ];

    const bytes = new TextEncoder().encode(html);
    const ctx = {
      today: '2026-12-27',
      now: new Date('2026-12-27T12:00:00Z'),
      fetcher: {
        async fetch(req: { readonly url: string }) {
          const host = new URL(req.url).hostname;
          active += 1;
          peakActive = Math.max(peakActive, active);
          const hostCount = (activeByHost.get(host) ?? 0) + 1;
          activeByHost.set(host, hostCount);
          if (hostCount > 1) sameHostOverlap = true;
          await new Promise((resolve) => setTimeout(resolve, 15));
          activeByHost.set(host, (activeByHost.get(host) ?? 1) - 1);
          active -= 1;
          return {
            kind: 'ok' as const,
            cacheKey: req.url,
            finalUrl: req.url,
            status: 200,
            bytes: bytes.byteLength,
          };
        },
      },
      bucket: {
        getBytes: () => Promise.resolve(bytes),
      },
    };

    const read = await readFlCddSites(ctx as unknown as Parameters<typeof readFlCddSites>[0], {
      boards,
      maxInFlight: 8,
    });
    expect(read.kind).toBe('ok');
    expect(peakActive).toBeGreaterThanOrEqual(2);
    expect(sameHostOverlap).toBe(false);
    if (read.kind === 'ok') {
      expect(read.rows.map((r) => r.unit.name)).toEqual(['Alpha CDD', 'Beta CDD', 'Gamma CDD']);
    }
  });
});
