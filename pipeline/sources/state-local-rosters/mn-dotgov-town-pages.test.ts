import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { DOTGOV_HEADER, DOTGOV_URL, readDotgov } from '../dotgov.ts';
import {
  MN_AMBIGUOUS_TOWN_NAMES,
  MN_DOTGOV_TOWN_PAGES,
  SOURCE_IDS,
  discoverMnBoardPageLink,
  isAmbiguousMnTownName,
  parseMnDotgovTownPageHtml,
  readMnDotgovTownPages,
  selectUncoveredMnDotgovTowns,
} from './mn-dotgov-town-pages.ts';
import { rowCarriesContact } from './types.ts';

function buildDotgovCsv(rows: readonly (readonly string[])[]): Uint8Array {
  const lines = [DOTGOV_HEADER.join(','), ...rows.map((r) => r.join(','))];
  return new Uint8Array(Buffer.from(lines.join('\n'), 'utf8'));
}

describe('mn-dotgov-town-pages', () => {
  it('selects uncovered Minnesota .gov townships while excluding already-checked towns, cities, counties, and other states', () => {
    expect(SOURCE_IDS).toEqual(['mn-dotgov-town-pages']);
    expect(MN_DOTGOV_TOWN_PAGES.key).toBe('mn-dotgov-town-pages');

    const csv = buildDotgovCsv([
      // Already in MN_CHECKED_TOWN_PAGES -> must be excluded
      ['eurekamn.gov', 'City', 'Eureka Township', '', 'Lakeville', 'MN', ''],
      ['waterfordtownshipmn.gov', 'City', 'Waterford Township', '', 'Northfield', 'MN', ''],
      // Uncovered MN townships -> included
      ['roosevelttownshipmn.gov', 'City', 'Roosevelt Township', '', 'Garrison', 'MN', ''],
      ['silvercreektwpmn.gov', 'City', 'Town of Silver Creek', '', 'Two Harbors', 'MN', ''],
      ['cedarbendtwp.gov', 'City', 'Cedarbend Township', '', 'Warroad', 'MN', ''],
      // Non-townships or out-of-state -> excluded
      ['cityofbemidji.gov', 'City', 'City of Bemidji', '', 'Bemidji', 'MN', ''],
      ['casscountymn.gov', 'County', 'Cass County', '', 'Walker', 'MN', ''],
      ['oaklandtwpwi.gov', 'City', 'Oakland Township', '', 'Cambridge', 'WI', ''],
    ]);

    const dotgovRows = readDotgov(csv);
    const uncovered = selectUncoveredMnDotgovTowns(dotgovRows);
    expect(uncovered.map((t) => [t.townName, t.domain])).toEqual([
      ['Cedarbend', 'cedarbendtwp.gov'],
      ['Roosevelt', 'roosevelttownshipmn.gov'],
      ['Silver Creek', 'silvercreektwpmn.gov'],
    ]);
  });

  it('discovers at most one internal board/officials link while ignoring external sites, PDFs, and minutes/planning links', () => {
    const homeHtml = `
      <html><body>
        <nav>
          <a href="/">Home</a>
          <a href="/minutes.html">Board Minutes</a>
          <a href="/planning-zoning">Planning &amp; Zoning</a>
          <a href="/board-of-supervisors.pdf">Board PDF</a>
          <a href="https://external.example.invalid/officials">External Officials</a>
          <a href="/contact">Contact Us</a>
          <a href="/township-officials/">Township Officials</a>
        </nav>
      </body></html>
    `;
    expect(discoverMnBoardPageLink(homeHtml, 'https://cedarbendtwp.gov/')).toBe(
      'https://cedarbendtwp.gov/township-officials/',
    );
  });

  it('enforces county disambiguation guard for ambiguous Minnesota town names like Roosevelt, Greenwood, and Turtle Lake', () => {
    expect(MN_AMBIGUOUS_TOWN_NAMES.has('Roosevelt')).toBe(true);
    expect(MN_AMBIGUOUS_TOWN_NAMES.has('Greenwood')).toBe(true);
    expect(MN_AMBIGUOUS_TOWN_NAMES.has('Turtle Lake')).toBe(true);
    expect(isAmbiguousMnTownName('Roosevelt Township')).toBe(true);

    const spec = {
      domain: 'roosevelttownshipmn.gov',
      homeUrl: 'https://roosevelttownshipmn.gov/',
      townName: 'Roosevelt',
      organization: 'Roosevelt Township',
      cityHint: 'Garrison',
      countyHint: null,
    };

    // Ambiguous town without county printed on page -> held with zero rows!
    const noCountyHtml = `
      <html><body>
        <h1>Roosevelt Township Board</h1>
        <p>Chair: Avery Pine (2024-2027)</p>
        <p>Supervisor: Jordan Cedar (2025-2028)</p>
      </body></html>
    `;
    const held = parseMnDotgovTownPageHtml(noCountyHtml, spec, {
      readOn: '2026-12-30',
      sourceUrl: 'https://roosevelttownshipmn.gov/board',
    });
    expect(held.heldReason).toBe('ambiguous_county');
    expect(held.rows).toHaveLength(0);

    // Same ambiguous town WITH explicit Crow Wing County confirmation -> accepted!
    const confirmedHtml = `
      <html><body>
        <h1>Roosevelt Township, Crow Wing County, Minnesota</h1>
        <p>Chair: Avery Pine (2024-2027)</p>
        <p>Supervisor: Jordan Cedar (2025-2028)</p>
      </body></html>
    `;
    const ok = parseMnDotgovTownPageHtml(confirmedHtml, spec, {
      readOn: '2026-12-30',
      sourceUrl: 'https://roosevelttownshipmn.gov/board',
    });
    expect(ok.heldReason).toBeNull();
    expect(ok.county).toBe('Crow Wing');
    expect(ok.rows).toHaveLength(2);
    expect(ok.rows[0]?.unit.county).toBe('Crow Wing');

    // Conflicting counties on the same page -> held!
    const conflictingHtml = `
      <html><body>
        <p>Serving Crow Wing County and Beltrami County</p>
        <p>Supervisor: Avery Pine (2024-2027)</p>
      </body></html>
    `;
    const conflict = parseMnDotgovTownPageHtml(conflictingHtml, spec, {
      readOn: '2026-12-30',
      sourceUrl: 'https://roosevelttownshipmn.gov/board',
    });
    expect(conflict.heldReason).toBe('conflicting_counties');
    expect(conflict.rows).toHaveLength(0);
  });

  it('accepts only Supervisor/Chair/Vice Chair/Clerk/Treasurer, rejects staff/advisory roles and expired terms, and strips inline PII', () => {
    const fakePhone = ['218', '555', '0177'].join('-');
    const fakeEmail = ['clerk', 'example.invalid'].join('@');
    const fakeAddr = ['420', 'Birch', 'Rd'].join(' ');

    const html = `
      <html><body>
        <h1>Cedarbend Township - Roseau County, MN</h1>
        <table>
          <tr><td>Chair</td><td>Avery Pine (${fakePhone})</td><td>2024-2027</td></tr>
          <tr><td>Vice Chair</td><td>Jordan Cedar ${fakeEmail}</td><td>2025-2028</td></tr>
          <tr><td>Supervisor</td><td>Morgan Birch - ${fakeAddr}</td><td>Term ends March 2029</td></tr>
          <tr><td>Clerk</td><td>Taylor Maple</td><td>2026-2028</td></tr>
          <tr><td>Treasurer</td><td>Casey Willow</td><td>2025-2027</td></tr>
          <tr><td>Supervisor</td><td>Old Expired</td><td>2023-2026</td></tr>
          <tr><td>Planning Commission Chair</td><td>Riley Planner</td><td>2025-2028</td></tr>
          <tr><td>Zoning Administrator</td><td>Quinn Zoner</td><td>2025-2028</td></tr>
          <tr><td>Road Maintenance Supervisor</td><td>Rowan Grader</td><td>2025-2028</td></tr>
          <tr><td>Township Attorney</td><td>Sage Counsel</td><td>2025-2028</td></tr>
          <tr><td>Township Engineer</td><td>Pat Builder</td><td>2025-2028</td></tr>
          <tr><td>Deputy Clerk</td><td>Sam Deputy</td><td>2025-2028</td></tr>
        </table>
      </body></html>
    `;

    const parsed = parseMnDotgovTownPageHtml(
      html,
      {
        domain: 'cedarbendtwp.gov',
        homeUrl: 'https://cedarbendtwp.gov/',
        townName: 'Cedarbend',
        organization: 'Cedarbend Township',
        cityHint: 'Warroad',
        countyHint: null,
      },
      {
        readOn: '2026-12-30',
        sourceUrl: 'https://cedarbendtwp.gov/officials',
      },
    );

    expect(parsed.rows.map((r) => [r.officeTitle, r.role, r.holder?.full, r.termEnd])).toEqual([
      ['Supervisor', 'Chair', 'Avery Pine', '2027-03-09'],
      ['Supervisor', 'Vice Chair', 'Jordan Cedar', '2028-03-14'],
      ['Supervisor', null, 'Morgan Birch', '2029-03-13'],
      ['Clerk', null, 'Taylor Maple', '2028-03-14'],
      ['Treasurer', null, 'Casey Willow', '2027-03-09'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('runs end-to-end fetching dotgov CSV, home page, and at most one discovered board page', async () => {
    const csv = buildDotgovCsv([
      ['cedarbendtwp.gov', 'City', 'Cedarbend Township', '', 'Warroad', 'MN', ''],
    ]);
    const homeHtml = `
      <html><body>
        <h1>Welcome to Cedarbend Township, Roseau County</h1>
        <a href="/board-of-supervisors">Board of Supervisors</a>
        <a href="/contact">Contact</a>
      </body></html>
    `;
    const boardHtml = `
      <html><body>
        <h1>Cedarbend Township, Roseau County</h1>
        <p>Chair: Avery Spruce (2024-2027)</p>
        <p>Supervisor: Jordan Aspen (2025-2028)</p>
        <p>Clerk: Morgan Linden (2026-2028)</p>
      </body></html>
    `;

    const fetched: string[] = [];
    const bytesByKey = new Map<string, Uint8Array>();
    let seq = 0;

    const ctx = {
      today: '2026-12-30',
      now: new Date('2026-12-30T12:00:00.000Z'),
      bucket: {
        getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          fetched.push(req.url);
          seq += 1;
          const key = `mn:${String(seq)}`;
          if (req.url === DOTGOV_URL) {
            bytesByKey.set(key, csv);
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'text/csv',
            });
          }
          if (req.url === 'https://cedarbendtwp.gov/') {
            bytesByKey.set(key, new Uint8Array(Buffer.from(homeHtml, 'utf8')));
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'text/html',
            });
          }
          if (req.url === 'https://cedarbendtwp.gov/board-of-supervisors') {
            bytesByKey.set(key, new Uint8Array(Buffer.from(boardHtml, 'utf8')));
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'text/html',
            });
          }
          return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
        },
      },
    } as unknown as RunContext;

    const result = await readMnDotgovTownPages(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    // Home + at most 1 board page fetched (did not fetch /contact)
    expect(fetched).toEqual([
      DOTGOV_URL,
      'https://cedarbendtwp.gov/',
      'https://cedarbendtwp.gov/board-of-supervisors',
    ]);
    expect(result.rows).toHaveLength(3);
    expect(result.rows.every((r) => r.unit.county === 'Roseau' && !rowCarriesContact(r))).toBe(
      true,
    );
  });
});
