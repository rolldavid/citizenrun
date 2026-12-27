import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { classifyDirectoryRole, matchDirectoryUnit } from '../../stages/local/directory-match.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  DOUGLAS_2025_HELD_GIDS,
  DOUGLAS_CANVASS_2026_URL,
  DOUGLAS_FILING_WATCH_2026_URL,
  DOUGLAS_NEWS_URL,
  DOUGLAS_OATH_2025_URL,
  DOUGLAS_OATH_OF_OFFICE_URL,
  DOUGLAS_OFFICES_UP_2026_URL,
  KINGSBURY_BOARD_URL,
  NV_DOUGLAS_GID_READERS,
  NV_DOUGLAS_GID_SOURCES,
  NV_DOUGLAS_OATH_2027,
  NV_DOUGLAS_OATH_AND_CANVASS,
  NV_DOUGLAS_UNOPPOSED_2026,
  SOURCE_IDS,
  canonicalDouglasGidName,
  confirmUnopposedWithOathList,
  findDouglas2027SwearingInNewsUrl,
  flipDouglasLastFirst,
  parseDouglas2026OfficesUp,
  parseDouglasCanvass2026Items,
  parseDouglasOathOfOfficePage,
  parseDouglasSwearingInHtml,
  parseDouglasUnopposedFilingItems,
  parseKingsburyBoardPage,
  readDouglasOath2027,
} from './nv-douglas-gids.ts';
import type { PdfGlyphItem } from './nv-douglas-gids.ts';

const DAY = '2026-12-26';

function glyphLine(y: number, entries: readonly (readonly [number, string])[]): PdfGlyphItem[] {
  return entries.map(([x, str]) => ({ x, y, str, width: str.length * 5 }));
}

function officesUpHtmlFixture(): string {
  return `<!doctype html><html><body>
    <h4>General Improvement District Offices</h4>
    <table class="election-table">
      <thead><tr><th>District / Office</th><th>Partisan Status</th><th>Term Length</th><th>Term Years</th></tr></thead>
      <tbody>
        <tr><td>Cave Rock GID (Seat 1)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Cave Rock GID (Seat 2)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Cave Rock GID (Seat 3)</td><td>Non-Partisan</td><td>Two-Year Term</td><td>2027-2028</td></tr>
        <tr><td>Elk Point Sanitation District (Seat 1)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Elk Point Sanitation District (Seat 2)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Indian Hills GID (Seat 1)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Indian Hills GID (Seat 2)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Indian Hills GID (Seat 3)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Round Hill GID (Seat 1)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Round Hill GID (Seat 2)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Round Hill GID (Seat 3)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Tahoe-Douglas District (Seat 1)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Tahoe-Douglas District (Seat 2)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Zephyr Heights GID (Seat 1)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Zephyr Heights GID (Seat 2)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Zephyr Heights GID (Seat 3)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Zephyr Heights GID (Seat 4)</td><td>Non-Partisan</td><td>Two-Year Term</td><td>2027-2028</td></tr>
        <tr><td>Zephyr Knolls GID (Seat 1)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
        <tr><td>Douglas County Mosquito Abatement District (Seat 1)</td><td>Non-Partisan</td><td>Four-Year Term</td><td>2027-2030</td></tr>
      </tbody>
    </table>
  </body></html>`;
}

describe('Douglas County NV GID roster adapters', () => {
  it('registers all three sources and readers with distinct keys and URLs', () => {
    expect(SOURCE_IDS).toEqual([
      'nv-douglas-unopposed-2026',
      'nv-douglas-oath-and-canvass',
      'nv-douglas-oath-2027',
    ]);
    expect(NV_DOUGLAS_GID_SOURCES).toHaveLength(3);
    expect(NV_DOUGLAS_GID_READERS).toHaveLength(3);
    expect(new Set(NV_DOUGLAS_GID_SOURCES.map((s) => s.url)).size).toBe(3);
  });

  it('normalizes Douglas GID labels and ballot Last, First names', () => {
    expect(canonicalDouglasGidName('Cave Rock GID (Seat 1)')).toBe(
      'Cave Rock Estates General Improvement District',
    );
    expect(canonicalDouglasGidName('Tahoe-Douglas District')).toBe('Tahoe Douglas Sewer District');
    expect(canonicalDouglasGidName('Logan Creek GID')).toBe(
      'Logan Creek Estates General Improvement District',
    );
    expect(canonicalDouglasGidName('Douglas County Mosquito Abatement District')).toBeNull();
    expect(canonicalDouglasGidName('Tahoe-Douglas Fire Protection District')).toBeNull();

    expect(flipDouglasLastFirst('Andriacchi, Doreen')).toBe('Doreen Andriacchi');
    expect(flipDouglasLastFirst('Larrouy, Jr., Julian')).toBe('Julian Larrouy, Jr.');
    expect(flipDouglasLastFirst('Gonzalez, Wynona “Shelly”')).toBe('Wynona "Shelly" Gonzalez');
  });

  it('parses 2026 offices-up table and counts four-year vs mixed two-year GID seats', () => {
    const officesUp = parseDouglas2026OfficesUp(officesUpHtmlFixture());
    expect(officesUp).not.toBeNull();
    expect(officesUp?.get('Cave Rock Estates General Improvement District')).toEqual({
      seatsUp: 3,
      fourYearSeats: 2,
      twoYearSeats: 1,
      hasTwoYearSeat: true,
    });
    expect(officesUp?.get('Round Hill General Improvement District')).toEqual({
      seatsUp: 3,
      fourYearSeats: 3,
      twoYearSeats: 0,
      hasTwoYearSeat: false,
    });
    expect(officesUp?.get('Tahoe Douglas Sewer District')).toEqual({
      seatsUp: 2,
      fourYearSeats: 2,
      twoYearSeats: 0,
      hasTwoYearSeat: false,
    });
    // Mosquito abatement is not a modeled GID and is excluded.
    expect(officesUp?.has('Douglas County Mosquito Abatement District')).toBe(false);
  });

  it('parses March 13, 2026 filing watch unopposed GIDs, joins wrapped names, skips contested races, and strips all contact columns', () => {
    const officesUp = parseDouglas2026OfficesUp(officesUpHtmlFixture());
    if (officesUp === null) throw new Error('expected officesUp');

    const page1: PdfGlyphItem[] = [
      ...glyphLine(760, [[59, '2026 Douglas County Candidate Watch']]),
      ...glyphLine(740, [[59, 'COUNTYWIDE OFFICES']]),
      ...glyphLine(720, [[59, 'Douglas County Assessor (Partisan, Four-Year Term)']]),
      ...glyphLine(700, [
        [72, 'Candidate Name'],
        [211, 'Phone Number'],
        [370, 'Email Address/Website'],
      ]),
      ...glyphLine(680, [
        [75, 'Tholen, Trent'],
        [216, '775-555-0100'],
        [355, 'private@example.com'],
      ]),
      ...glyphLine(640, [[59, 'GENERAL IMPROVEMENT DISTRICT OFFICES']]),
      // Cave Rock: 2 filers for 3 seats (mixed 2-yr/4-yr -> termEnd null)
      ...glyphLine(610, [[59, 'Cave Rock GID (Non-Partisan, Two-Year and Four-Year Term)']]),
      ...glyphLine(590, [
        [72, 'Candidate Name'],
        [211, 'Phone Number'],
        [370, 'Email Address/Website'],
      ]),
      ...glyphLine(570, [
        [67, 'Dernbach, Richard'],
        [242, '--------'],
        [429, '--------'],
      ]),
      ...glyphLine(550, [
        [88, 'Smart, Mike'],
        [242, '--------'],
        [429, '--------'],
      ]),
      // Elk Point: 2 filers for 2 seats (wrapped name + private phone/email dropped!)
      ...glyphLine(510, [[59, 'Elk Point Sanitation District (Non-Partisan, Four-Year Term)']]),
      ...glyphLine(490, [
        [72, 'Candidate Name'],
        [211, 'Phone Number'],
        [370, 'Email Address/Website'],
      ]),
      ...glyphLine(470, [
        [86, 'Andriacchi,'],
        [216, '(775) 555-0199'],
        [355, 'fixture.person@example.com'],
      ]),
      ...glyphLine(452, [[94, 'Doreen']]),
      ...glyphLine(430, [
        [80, 'Oneto, Bradley'],
        [242, '--------'],
        [429, '--------'],
      ]),
      // Indian Hills: 4 filers > 3 seats -> CONTESTED -> MUST BE SKIPPED
      ...glyphLine(390, [[59, 'Indian Hills GID (Non-Partisan, Four-Year Term)']]),
      ...glyphLine(370, [
        [72, 'Candidate Name'],
        [211, 'Phone Number'],
        [370, 'Email Address/Website'],
      ]),
      ...glyphLine(350, [[82, 'Dement, Lynn']]),
      ...glyphLine(330, [[80, 'Garcia, Robert']]),
      ...glyphLine(310, [[85, 'Jones, Nancy']]),
      ...glyphLine(290, [[81, 'Stulac, Robert']]),
      // Round Hill: 3 filers for 3 seats -> phone/email strictly dropped!
      ...glyphLine(250, [[59, 'Round Hill GID (Non-Partisan, Four-Year Term)']]),
      ...glyphLine(230, [
        [72, 'Candidate Name'],
        [211, 'Phone Number'],
        [370, 'Email Address/Website'],
      ]),
      ...glyphLine(210, [
        [77, 'Buck, Joshua D.'],
        [216, '775-555-0144'],
        [355, 'roundhill.private@example.net'],
      ]),
      ...glyphLine(190, [[77, 'Harris, Hunter']]),
      ...glyphLine(170, [[77, 'Manning, Jay D.']]),
      // Zephyr Heights: wrapped middle initial + mixed term
      ...glyphLine(130, [[59, 'Zephyr Heights GID (Non-Partisan, Two-Year and Four-Year Term)']]),
      ...glyphLine(110, [
        [72, 'Candidate Name'],
        [211, 'Phone Number'],
        [370, 'Email Address/Website'],
      ]),
      ...glyphLine(90, [[77, 'Andrews, Edmund']]),
      ...glyphLine(72, [[94, 'L.']]),
      // Zephyr Knolls: 0 filers -> skipped
      ...glyphLine(50, [[59, 'Zephyr Knolls GID (Non-Partisan, Two-Year and Four-Year Term)']]),
      ...glyphLine(30, [
        [72, 'Candidate Name'],
        [211, 'Phone Number'],
        [370, 'Email Address/Website'],
      ]),
    ];

    const result = parseDouglasUnopposedFilingItems(
      [page1],
      officesUp,
      DAY,
      DOUGLAS_FILING_WATCH_2026_URL,
    );
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(NV_DOUGLAS_UNOPPOSED_2026.key);
    expect(result.counts.droppedContact).toBe(0);
    expect(
      result.rows.map((r) => [r.unit.name, r.holder?.full, r.termStart, r.termEnd, r.termYears]),
    ).toEqual([
      [
        'Cave Rock Estates General Improvement District',
        'Richard Dernbach',
        '2027-01-04',
        null,
        null,
      ],
      ['Cave Rock Estates General Improvement District', 'Mike Smart', '2027-01-04', null, null],
      ['Elk Point Sanitation District', 'Doreen Andriacchi', '2027-01-04', '2031-01-06', 4],
      ['Elk Point Sanitation District', 'Bradley Oneto', '2027-01-04', '2031-01-06', 4],
      ['Round Hill General Improvement District', 'Joshua D. Buck', '2027-01-04', '2031-01-06', 4],
      ['Round Hill General Improvement District', 'Hunter Harris', '2027-01-04', '2031-01-06', 4],
      ['Round Hill General Improvement District', 'Jay D. Manning', '2027-01-04', '2031-01-06', 4],
      [
        'Zephyr Heights General Improvement District',
        'Edmund L. Andrews',
        '2027-01-04',
        null,
        null,
      ],
    ]);

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('555-01');
    expect(serialized).not.toContain('example.com');
    expect(serialized).not.toContain('example.net');
    expect(looksPersonal(serialized)).toBe(false);
  });

  it('settles Kingsbury from its board page, drops departed trustees, and holds Elk Point, Skyland, and Logan Creek 2025 terms', () => {
    const kgidHtml = `<!doctype html><html><body>
      <table><tbody>
        <tr><td>Chair</td><td>Ed Johns</td><td>ed@example.org</td></tr>
        <tr><td>Vice Chair</td><td>Sara Nelson</td><td>sara@example.org</td></tr>
        <tr><td>Secretary/Treasurer</td><td>Cindy Trigg</td><td>cindy@example.org</td></tr>
        <tr><td>Trustee</td><td>Jessica Grime</td><td>jessica@example.org</td></tr>
        <tr><td>Trustee</td><td>John Shearer</td><td>john@example.org</td></tr>
      </tbody></table>
    </body></html>`;
    const kgidBoard = parseKingsburyBoardPage(kgidHtml);
    expect(kgidBoard?.map((m) => [m.holder.full, m.role])).toEqual([
      ['Ed Johns', 'Chair'],
      ['Sara Nelson', 'Vice Chair'],
      ['Cindy Trigg', 'Secretary/Treasurer'],
      ['Jessica Grime', null],
      ['John Shearer', null],
    ]);
    expect(JSON.stringify(kgidBoard)).not.toContain('example.org');

    const oath2025Html = `<!doctype html><html><body>
      <p><b>Douglas County Commissioners</b></p>
      <p>Danny Tarkanian, Commissioner District 1</p>
      <p><b>Cave Rock GID</b></p>
      <p>Mark Holmlund, Cave Rock GID</p>
      <p>Perry Muhr, Cave Rock GID</p>
      <p><b>Elk Point Sanitation District</b></p>
      <p>Bradley Oneto, Elk Point Sanitation District</p>
      <p>Kylie Gerken, Elk Point Sanitation District</p>
      <p>Doreen Andriacchi, Elk Point Sanitation District</p>
      <p>Anne Harry, Elk Point Sanitation District</p>
      <p>Robert Felton, Elk Point Sanitation District</p>
      <p><b>Kingsbury GID</b></p>
      <p>Greg Felton, Kingsbury GID</p>
      <p>Ed Johns, Kingsbury GID</p>
      <p>Sara Nelson, Kingsbury GID</p>
      <p><b>Logan Creek GID</b></p>
      <p>Mary Martineau, Logan Creek GID</p>
      <p>Michael Holcomb, Logan Creek GID</p>
      <p><b>Round Hill GID</b></p>
      <p>Gregg Rossi, Round Hill GID</p>
      <p>Darin Ray Smith, Round Hill GID</p>
      <p><b>Skyland GID</b></p>
      <p>Dana Englekirk, Skyland GID</p>
      <p>Scott Sullivan, Skyland GID</p>
      <p>Nancy Beaulieu, Skyland GID</p>
      <p>Janine Nyre, Skyland GID</p>
      <p>Karl Ney, Skyland GID</p>
      <p><b>Town of Minden</b></p>
      <p>Mimi Moss, Town of Minden</p>
    </body></html>`;

    expect([...DOUGLAS_2025_HELD_GIDS].sort()).toEqual([
      'Elk Point Sanitation District',
      'Logan Creek Estates General Improvement District',
      'Skyland General Improvement District',
    ]);

    const parsed = parseDouglasSwearingInHtml(oath2025Html, {
      directory: NV_DOUGLAS_OATH_AND_CANVASS.key,
      cycle: '2025',
      day: DAY,
      sourceUrl: DOUGLAS_OATH_2025_URL,
      kingsburyBoard: kgidBoard,
    });
    expect(parsed.ok).toBe(true);
    // 12 held from Elk Point (5) + Logan Creek (2) + Skyland (5), plus 1 departed Kingsbury (Greg Felton).
    expect(parsed.heldCount).toBe(13);
    expect(parsed.rows.map((r) => [r.unit.name, r.holder?.full, r.termStart, r.termEnd])).toEqual([
      [
        'Cave Rock Estates General Improvement District',
        'Mark Holmlund',
        '2025-01-06',
        '2029-01-01',
      ],
      ['Cave Rock Estates General Improvement District', 'Perry Muhr', '2025-01-06', '2029-01-01'],
      ['Kingsbury General Improvement District', 'Ed Johns', '2025-01-06', '2029-01-01'],
      ['Kingsbury General Improvement District', 'Sara Nelson', '2025-01-06', '2029-01-01'],
      ['Round Hill General Improvement District', 'Gregg Rossi', '2025-01-06', '2029-01-01'],
      ['Round Hill General Improvement District', 'Darin Ray Smith', '2025-01-06', '2029-01-01'],
    ]);

    // If Kingsbury's board page is unavailable, hold all Kingsbury 2025 oath rows rather than seating departed members.
    const withoutKgid = parseDouglasSwearingInHtml(oath2025Html, {
      directory: NV_DOUGLAS_OATH_AND_CANVASS.key,
      cycle: '2025',
      day: DAY,
      sourceUrl: DOUGLAS_OATH_2025_URL,
      kingsburyBoard: null,
    });
    expect(
      withoutKgid.rows.some((r) => r.unit.name === 'Kingsbury General Improvement District'),
    ).toBe(false);
  });

  it('parses certified November 2026 canvass PDF for contested GIDs and refuses unofficial or tied contests', () => {
    const coverPage = [
      ...glyphLine(700, [[50, 'ABSTRACT OF VOTES CAST']]),
      ...glyphLine(680, [[50, 'I, Amy Burgans, do hereby certify the foregoing statement.']]),
    ];
    const summaryPage = [
      ...glyphLine(750, [[20, 'Election Summary Report']]),
      ...glyphLine(700, [[20, 'OLIVER PARK GENERAL IMPROVEMENT DISTRICT (Vote for 2)']]),
      ...glyphLine(660, [
        [20, 'Barabe, Timothy'],
        [157, 'NP'],
        [529, '72'],
        [566, '21.43%'],
      ]),
      ...glyphLine(640, [
        [20, 'Higgins, Elizabeth'],
        [157, 'NP'],
        [529, '95'],
        [566, '28.27%'],
      ]),
      ...glyphLine(620, [
        [20, 'Rippinger, Dan'],
        [157, 'NP'],
        [529, '80'],
        [566, '23.81%'],
      ]),
      ...glyphLine(600, [
        [20, 'Rusk, Sharon'],
        [157, 'NP'],
        [529, '89'],
        [566, '26.49%'],
      ]),
      ...glyphLine(580, [
        [20, 'Total Votes'],
        [525, '336'],
      ]),
      // Kingsbury: Vote for 3 (mixed term -> termEnd null)
      ...glyphLine(520, [[20, 'KINGSBURY GENERAL IMPROVEMENT DISTRICT (Vote for 3)']]),
      ...glyphLine(500, [
        [20, 'Shearer, John'],
        [157, 'NP'],
        [525, '545'],
        [566, '24.56%'],
      ]),
      ...glyphLine(480, [
        [20, 'Keller, Bob'],
        [157, 'NP'],
        [525, '477'],
        [566, '21.50%'],
      ]),
      ...glyphLine(460, [
        [20, 'Nelson, John'],
        [157, 'NP'],
        [525, '362'],
        [566, '16.31%'],
      ]),
      ...glyphLine(440, [
        [20, 'Trigg, Cynthia M.'],
        [157, 'NP'],
        [525, '349'],
        [566, '15.73%'],
      ]),
      ...glyphLine(420, [
        [20, 'Total Votes'],
        [519, '1,733'],
      ]),
      // Tied at cutoff -> refused!
      ...glyphLine(360, [[20, 'INDIAN HILLS GENERAL IMPROVEMENT DISTRICT (Vote for 1)']]),
      ...glyphLine(340, [
        [20, 'Jones, Nancy'],
        [157, 'NP'],
        [525, '500'],
        [566, '50.00%'],
      ]),
      ...glyphLine(320, [
        [20, 'Stulac, Robert'],
        [157, 'NP'],
        [525, '500'],
        [566, '50.00%'],
      ]),
      ...glyphLine(300, [
        [20, 'Total Votes'],
        [519, '1,000'],
      ]),
    ];

    const parsed = parseDouglasCanvass2026Items(
      [coverPage, summaryPage],
      DAY,
      DOUGLAS_CANVASS_2026_URL,
    );
    expect(parsed.ok).toBe(true);
    expect(parsed.rows.map((r) => [r.unit.name, r.holder?.full, r.termStart, r.termEnd])).toEqual([
      ['Oliver Park General Improvement District', 'Elizabeth Higgins', '2027-01-04', '2031-01-06'],
      ['Oliver Park General Improvement District', 'Sharon Rusk', '2027-01-04', '2031-01-06'],
      ['Kingsbury General Improvement District', 'John Shearer', '2027-01-04', null],
      ['Kingsbury General Improvement District', 'Bob Keller', '2027-01-04', null],
      ['Kingsbury General Improvement District', 'John Nelson', '2027-01-04', null],
    ]);

    // Unofficial election-night canvass is rejected outright.
    const unofficialCover = [
      ...glyphLine(700, [[50, 'UNOFFICIAL ELECTION NIGHT RESULTS']]),
      ...glyphLine(680, [[50, 'ABSTRACT OF VOTES CAST do hereby certify']]),
    ];
    expect(
      parseDouglasCanvass2026Items([unofficialCover, summaryPage], DAY, DOUGLAS_CANVASS_2026_URL)
        .ok,
    ).toBe(false);
  });

  it('handles the 2027 oath-of-office reader hook cleanly before publication and confirms unopposed names once published', async () => {
    const prePublishOathHtml = `<!doctype html><html><body>
      <h1>Oath of Office for Elected Officials</h1>
      <p>Monday, January 4, 2027, 10:30 a.m. CVIC Hall, Minden.</p>
    </body></html>`;
    const prePublishNewsHtml = `<!doctype html><html><body>
      <a href="/news/recent-news/2026_holiday_hours">Holiday Hours</a>
    </body></html>`;

    expect(parseDouglasOathOfOfficePage(prePublishOathHtml)).toEqual({
      ceremonyDate: '2027-01-04',
      linkedRosterUrl: null,
      hasInlineRoster: false,
    });
    expect(findDouglas2027SwearingInNewsUrl(prePublishNewsHtml)).toBeNull();

    const makeStreamFetcher = (pages: Readonly<Record<string, string>>): Fetcher => {
      const bucket = createMemoryBucket();
      return {
        ...fakeFetcher(bucket, {}),
        async stream(request: FetchRequest, consume) {
          const html = pages[request.url];
          if (html === undefined) {
            return { kind: 'error', status: 404, reason: 'http_status' };
          }
          const bytes = Buffer.from(html, 'utf8');
          const outcome = await consume(Readable.from([bytes]), {
            contentType: 'text/html; charset=utf-8',
            status: 200,
            contentLength: bytes.length,
            contentRange: null,
            lastModified: null,
            etag: null,
          });
          return {
            kind: 'streamed',
            finalUrl: request.url,
            status: 200,
            bytes: bytes.length,
            aborted: outcome === 'abort',
          };
        },
      };
    };

    const bucket1 = createMemoryBucket();
    const ctx1 = fixtureContext({
      bucket: bucket1,
      fetcher: makeStreamFetcher({
        [DOUGLAS_OATH_OF_OFFICE_URL]: prePublishOathHtml,
        [DOUGLAS_NEWS_URL]: prePublishNewsHtml,
      }),
      now: new Date(DAY),
    });
    const before = await readDouglasOath2027(ctx1);
    expect(before.kind).toBe('ok');
    if (before.kind !== 'ok') return;
    expect(before.directory).toBe(NV_DOUGLAS_OATH_2027.key);
    expect(before.rows).toHaveLength(0);
    expect(bucket1.keys()).toEqual([]);

    // Once the 2027 swearing-in ceremony news post appears, the hook fetches and parses it.
    const postUrl =
      'https://www.douglascountynv.gov/news/recent-news/2027_douglas_county_official_swearing_in_ceremony';
    const postPublishNewsHtml = `<!doctype html><html><body>
      <a href="/news/recent-news/2027_douglas_county_official_swearing_in_ceremony">2027 Douglas County Official Swearing-In Ceremony</a>
    </body></html>`;
    const post2027Html = `<!doctype html><html><body>
      <p><b>Cave Rock GID</b></p>
      <p>Richard Dernbach, Cave Rock GID</p>
      <p>Mike Smart, Cave Rock GID</p>
      <p><b>Elk Point Sanitation District</b></p>
      <p>Doreen Andriacchi, Elk Point Sanitation District</p>
      <p>Bradley Oneto, Elk Point Sanitation District</p>
    </body></html>`;

    const bucket2 = createMemoryBucket();
    const ctx2 = fixtureContext({
      bucket: bucket2,
      fetcher: makeStreamFetcher({
        [DOUGLAS_OATH_OF_OFFICE_URL]: prePublishOathHtml,
        [DOUGLAS_NEWS_URL]: postPublishNewsHtml,
        [postUrl]: post2027Html,
      }),
      now: new Date('2027-01-04'),
    });
    const after = await readDouglasOath2027(ctx2);
    expect(after.kind).toBe('ok');
    if (after.kind !== 'ok') return;
    expect(after.rows.map((r) => [r.unit.name, r.holder?.full, r.termStart])).toEqual([
      ['Cave Rock Estates General Improvement District', 'Richard Dernbach', '2027-01-04'],
      ['Cave Rock Estates General Improvement District', 'Mike Smart', '2027-01-04'],
      ['Elk Point Sanitation District', 'Doreen Andriacchi', '2027-01-04'],
      ['Elk Point Sanitation District', 'Bradley Oneto', '2027-01-04'],
    ]);
    expect(bucket2.keys()).toEqual([]);

    // Confirm unopposed-elected rows against the 2027 oath list.
    const officesUp = parseDouglas2026OfficesUp(officesUpHtmlFixture());
    if (officesUp === null) throw new Error('expected officesUp');
    const unopposed = parseDouglasUnopposedFilingItems(
      [
        [
          ...glyphLine(700, [[59, '2026 Douglas County Candidate Watch']]),
          ...glyphLine(660, [[59, 'GENERAL IMPROVEMENT DISTRICT OFFICES']]),
          ...glyphLine(620, [[59, 'Cave Rock GID (Non-Partisan, Two-Year and Four-Year Term)']]),
          ...glyphLine(600, [[72, 'Candidate Name']]),
          ...glyphLine(580, [[72, 'Dernbach, Richard']]),
          ...glyphLine(560, [[72, 'Smart, Mike']]),
          ...glyphLine(520, [[59, 'Round Hill GID (Non-Partisan, Four-Year Term)']]),
          ...glyphLine(500, [[72, 'Candidate Name']]),
          ...glyphLine(480, [[72, 'Buck, Joshua D.']]),
        ],
      ],
      officesUp,
      DAY,
    );
    expect(unopposed.kind).toBe('ok');
    if (unopposed.kind !== 'ok') return;
    const confirmation = confirmUnopposedWithOathList(unopposed.rows, after.rows);
    expect(confirmation.confirmed.map((r) => r.holder?.full)).toEqual([
      'Richard Dernbach',
      'Mike Smart',
    ]);
    expect(confirmation.unconfirmed.map((r) => r.holder?.full)).toEqual(['Joshua D. Buck']);
    expect(confirmation.additional.map((r) => r.holder?.full)).toEqual([
      'Doreen Andriacchi',
      'Bradley Oneto',
    ]);
  });

  it('matches canonical Douglas County GID rows cleanly through directory-match unit and role resolution', () => {
    const censusUnits = [
      {
        source_key: 'census:152105',
        kind: 'special_district' as const,
        name: 'CAVE ROCK ESTATES GENERAL IMPROVEMENT DISTRICT',
        county: 'Douglas',
      },
      {
        source_key: 'census:130700',
        kind: 'special_district' as const,
        name: 'EAST FORK SWIMMING POOL DISTRICT',
        county: 'Douglas',
      },
      {
        source_key: 'census:130701',
        kind: 'special_district' as const,
        name: 'ELK POINT SANITATION DISTRICT',
        county: 'Douglas',
      },
      {
        source_key: 'census:152097',
        kind: 'special_district' as const,
        name: 'KINGSBURY GENERAL IMPROVEMENT DISTRICT',
        county: 'Douglas',
      },
      {
        source_key: 'census:152103',
        kind: 'special_district' as const,
        name: 'LOGAN CREEK ESTATES GENERAL IMPROVEMENT DISTRICT',
        county: 'Douglas',
      },
      {
        source_key: 'census:152101',
        kind: 'special_district' as const,
        name: 'ROUND HILL GENERAL IMPROVEMENT DISTRICT',
        county: 'Douglas',
      },
      {
        source_key: 'census:130705',
        kind: 'special_district' as const,
        name: 'TAHOE DOUGLAS SEWER DISTRICT',
        county: 'Douglas',
      },
    ];
    for (const unit of censusUnits) {
      const canonical = canonicalDouglasGidName(unit.name);
      expect(canonical).not.toBeNull();
      const matched = matchDirectoryUnit(
        {
          unit_name: canonical ?? '',
          unit_kind: 'special_district',
          unit_county: 'Douglas',
        },
        censusUnits,
      );
      expect(matched).toBe(unit.source_key);
    }
    expect(
      classifyDirectoryRole(
        { office_title: 'Board of Trustees', body_name: 'Board of Trustees', role: null },
        'special_district',
      ),
    ).toBe('member');
  });

  it('exports the expected official source URLs', () => {
    expect(DOUGLAS_FILING_WATCH_2026_URL).toContain('031326');
    expect(DOUGLAS_OFFICES_UP_2026_URL).toContain('2026-county-offices-up-for-election');
    expect(DOUGLAS_OATH_2025_URL).toContain('2025_douglas_county_official_swearing-_in_ceremony');
    expect(DOUGLAS_CANVASS_2026_URL).toContain('GE26%20Canvass%20Final%20Documents.pdf');
    expect(KINGSBURY_BOARD_URL).toBe('https://www.kgid.org/board-members');
  });
});
