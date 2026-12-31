import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  SD_FILING_CALENDAR_2027,
  SD_MINUTES_SEARCH_QUERIES,
  SD_PUBLIC_NOTICES_URL,
  SD_PUBLIC_NOTICE_MINUTES,
  SD_VACANCY_NOTICES,
  SD_VACANCY_SEARCH_QUERIES,
  SOURCE_IDS,
  isCurrentWinterVacancyNotice,
  parseSdMinutesGridHtml,
  parseSdMinutesPreviewText,
  parseSdMinutesUnit,
  parseSdVacancyGridHtml,
  parseSdVacancyNoticeText,
  parseSdVacancyUnit,
  readSdPublicNoticeMinutes,
  readSdVacancyNotices,
  sdJuneElectionDate,
  sdTownshipMeetingDate,
  sdVacancyTermEnd,
  validateSdFilingCalendar2027,
} from './sd-vacancy-notices.ts';
import { rowCarriesContact } from './types.ts';

const LANDING_HTML = `
<html><body>
<form action="./default.aspx" method="post">
  <input type="hidden" name="__VIEWSTATE" value="abc" />
  <input type="text" name="ctl00$ContentPlaceHolder1$as1$txtSearch" value="" />
  <input type="radio" name="ctl00$ContentPlaceHolder1$as1$rdoType" value="AND" checked="checked" />
</form>
</body></html>
`;

const GRID_HTML = `
<html><body>
<form action="./Search.aspx" method="post">
  <input type="hidden" name="__VIEWSTATE" value="xyz" />
  <table id="GridView1">
    <tr><td>Page 1 of 1 Pages</td></tr>
    <tr><td>
      <div>Prairie Press</div>
      <div>Saturday, December 26, 2026</div>
      <div>NOTICE OF VACANCY MUNICIPALITY OF ST LAWRENCE, SD The following offices will become vacant due to the expiration of the present term of the elective officer: Trustee, 3-year term Currently held by Avery Pine Circulation of nominating petitions may begin on January 29, 2027.</div>
      <div><a onclick="location.href='Details.aspx?SID=abc&amp;ID=101'">click 'view' to open the full text.</a></div>
    </td></tr>
    <tr><td>
      <div>Prairie Press</div>
      <div>Wednesday, December 23, 2026</div>
      <div>NOTICE OF VACANCY<br/>ON SCHOOL BOARD<br/>PRAIRIE VALLEY SCHOOL DISTRICT #38-3<br/>The following school board positions will become vacant due to the expiration of the present terms of office of the following school board members:<br/>Three (3) three-year terms—presently held by Jordan Maple, Ste ...</div>
      <div><a onclick="location.href='Details.aspx?SID=abc&amp;ID=102'">click 'view' to open the full text.</a></div>
    </td></tr>
    <tr><td>
      <div>Prairie Press</div>
      <div>Wednesday, December 23, 2026</div>
      <div>Notice of Vacancy Municipality of Martin, South Dakota The following Municipal Offices will become vacant due to the expiration of the present term of office of the elective officer. Mayor - one (2) year term (Incumbent Morgan Cedar) Martin City Council ...</div>
      <div><a onclick="location.href='Details.aspx?SID=abc&amp;ID=103'">click 'view' to open the full text.</a></div>
    </td></tr>
    <tr><td>
      <div>Prairie Press</div>
      <div>Friday, December 19, 2025</div>
      <div>NOTICE OF VACANCY MUNICIPALITY OF OLDTOWN, SD The following office will become vacant due to the expiration of the present term: Trustee, 3-year term Currently held by Expired Holder Circulation of nominating petitions may begin.</div>
      <div><a onclick="location.href='Details.aspx?SID=abc&amp;ID=104'">click 'view' to open the full text.</a></div>
    </td></tr>
  </table>
</form>
</body></html>
`;

function mockContext(today = '2026-12-27'): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  let seq = 0;
  return {
    today,
    now: new Date(`${today}T12:00:00.000Z`),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string; method?: string }) => {
        seq += 1;
        const key = `mock:${String(seq)}`;
        if (req.method === 'POST') {
          bytesByKey.set(key, new Uint8Array(Buffer.from(GRID_HTML, 'utf8')));
          return Promise.resolve({
            kind: 'ok',
            finalUrl: 'https://sdpublicnotices.com/(S(session1))/Search.aspx',
            status: 200,
            cacheKey: key,
            contentType: 'text/html',
          });
        }
        bytesByKey.set(key, new Uint8Array(Buffer.from(LANDING_HTML, 'utf8')));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: 'https://sdpublicnotices.com/(S(session1))/default.aspx',
          status: 200,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('sd-vacancy-notices', () => {
  it('computes exact statutory South Dakota spring/June election term-end dates and rejects off-season notices', () => {
    expect(sdTownshipMeetingDate(2027)).toBe('2027-03-02');
    expect(sdJuneElectionDate(2027)).toBe('2027-06-08');
    expect(sdJuneElectionDate(2026)).toBe('2026-06-02');

    expect(sdVacancyTermEnd('2026-12-23', 'city')).toBe('2027-06-08');
    expect(sdVacancyTermEnd('2027-01-12', 'school_district')).toBe('2027-06-08');
    expect(sdVacancyTermEnd('2026-12-20', 'township')).toBe('2027-03-02');
    expect(sdVacancyTermEnd('2026-07-15', 'city')).toBeNull();

    // Prior-winter notice (Dec 2025 -> term ended 2026-06-02) is rejected when read in Dec 2026.
    expect(isCurrentWinterVacancyNotice('2025-12-19', '2026-06-02', '2026-12-27')).toBe(false);
    // Current-winter notice (Dec 2026 -> term ends 2027-06-08) is accepted.
    expect(isCurrentWinterVacancyNotice('2026-12-23', '2027-06-08', '2026-12-27')).toBe(true);
    // Notice with explicit past expiration date is rejected.
    expect(
      isCurrentWinterVacancyNotice('2026-12-20', '2027-06-08', '2027-01-05', '2026-12-31'),
    ).toBe(false);
  });

  it('classifies municipalities, townships, and school districts while excluding water and advisory boards', () => {
    expect(parseSdVacancyUnit('NOTICE OF VACANCY MUNICIPALITY OF ST LAWRENCE, SD')).toEqual({
      name: 'St. Lawrence',
      kind: 'city',
      county: null,
    });
    expect(
      parseSdVacancyUnit('NOTICE OF VACANCY ON SCHOOL BOARD TEA AREA SCHOOL DISTRICT 41-5'),
    ).toEqual({
      name: 'Tea Area School District 41-5',
      kind: 'school_district',
      county: null,
    });
    expect(parseSdVacancyUnit('NOTICE OF VACANCY ALTON TOWNSHIP, BROOKINGS COUNTY, SD')).toEqual({
      name: 'Alton township',
      kind: 'township',
      county: 'Brookings County',
    });
    // Water development district that mentions a basin/county must be rejected cleanly.
    expect(
      parseSdVacancyUnit(
        'NOTICE OF VACANCY AND FILING DEADLINE Vermillion Basin Water Development District',
      ),
    ).toBeNull();
    expect(parseSdVacancyUnit('NOTICE OF VACANCY CITY OF PIERRE PLANNING COMMISSION')).toBeNull();
  });

  it('extracts sitting incumbents across all four SD notice phrasings and guards against ellipsis truncation and surnames', () => {
    // 1. Currently held by + seat + truncation rejection
    const muni = parseSdVacancyNoticeText(
      {
        text: 'NOTICE OF VACANCY MUNICIPALITY OF City of Pierre The following offices will become vacant due to the expiration of the present term of office of the elective officer: For the period of 3 year term: Commissioner Seat 1 (Currently held by Riley Birch) Commissioner Seat 2 (Currently held by Casey Tho ...',
        publishedDate: '2026-12-24',
        sourceUrl: SD_PUBLIC_NOTICES_URL,
      },
      '2026-12-27',
    );
    expect(muni.rows).toHaveLength(1);
    expect(muni.rows[0]).toMatchObject({
      unit: { state: 'SD', name: 'Pierre', kind: 'city' },
      officeTitle: 'City Commissioner',
      seat: 'Seat 1',
      holder: { full: 'Riley Birch', first: 'Riley', last: 'Birch' },
      termEnd: '2027-06-08',
    });

    // 2. School board "<Name> <N>-year term" list
    const school = parseSdVacancyNoticeText(
      {
        text: 'NOTICE OF VACANCY ON SCHOOL BOARD LENNOX SCHOOL DISTRICT #41-4 The following school board positions will become vacant due to the expiration of the present terms of office of the following school board members: Taylor Spruce 3-year term Morgan Elm 3-year term Circulation of nominating petitions',
        publishedDate: '2026-12-24',
        sourceUrl: SD_PUBLIC_NOTICES_URL,
      },
      '2026-12-27',
    );
    expect(school.rows.map((r) => [r.unit.name, r.holder?.full, r.termYears, r.termEnd])).toEqual([
      ['Lennox School District 41-4', 'Taylor Spruce', 3, '2027-06-08'],
      ['Lennox School District 41-4', 'Morgan Elm', 3, '2027-06-08'],
    ]);

    // 3. "<Seat> - <Term> – <Name>" phrasing
    const wall = parseSdVacancyNoticeText(
      {
        text: 'NOTICE OF VACANCY ON SCHOOL BOARD WALL SCHOOL DISTRICT NO. 51-5 The following school board positions will become vacant due to the expiration of the present terms of office of the following school board members: Member-At-Large - Three Year Term – Quinn Willow',
        publishedDate: '2026-12-24',
        sourceUrl: SD_PUBLIC_NOTICES_URL,
      },
      '2026-12-27',
    );
    expect(wall.rows).toHaveLength(1);
    expect(wall.rows[0]).toMatchObject({
      seat: 'At-Large',
      holder: { full: 'Quinn Willow' },
      termYears: 3,
      termEnd: '2027-06-08',
    });

    // 4. Township supervisor notice with March termEnd
    const twp = parseSdVacancyNoticeText(
      {
        text: 'NOTICE OF VACANCY ALTON TOWNSHIP, BROOKINGS COUNTY, SD The following township offices will become vacant due to expiration of present term: Supervisor, 3-year term Presently held by Sam Oak. Clerk, 1-year term Incumbent: Pat Ash.',
        publishedDate: '2026-12-22',
        sourceUrl: 'https://example.sd.gov/notices/alton-township',
      },
      '2026-12-27',
    );
    expect(twp.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Alton township', 'Township Supervisor', 'Sam Oak', '2027-03-02'],
      ['Alton township', 'Township Clerk', 'Pat Ash', '2027-03-02'],
    ]);

    // 5. Surname-only notice is rejected cleanly
    const surnameOnly = parseSdVacancyNoticeText(
      {
        text: 'NOTICE OF VACANCY ON SCHOOL BOARD HARRISBURG SCHOOL DISTRICT NO. 41-2 The following school board positions will become vacant due to the expiration of the present terms of the following school board members. One (1), three-year term for school board member Hutton. Circulation of nominating petitions',
        publishedDate: '2026-12-25',
        sourceUrl: SD_PUBLIC_NOTICES_URL,
      },
      '2026-12-27',
    );
    expect(surnameOnly.rows).toEqual([]);
  });

  it('parses ASPX GridView search previews and runs end-to-end through RunContext with zero stale rows or contact PII', async () => {
    const parsedGrid = parseSdVacancyGridHtml(GRID_HTML, {
      sourceUrl: SD_PUBLIC_NOTICES_URL,
      readOn: '2026-12-27',
    });
    expect(parsedGrid.noticesRead).toBe(4);
    // Prior-winter Dec 2025 notice is skipped; truncated "Ste ..." is skipped; 3 valid winter 2026-27 incumbents kept.
    expect(
      parsedGrid.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['St. Lawrence', 'Town Trustee', 'Avery Pine', '2027-06-08'],
      ['Prairie Valley School District 38-3', 'School Board Member', 'Jordan Maple', '2027-06-08'],
      ['Martin', 'Mayor', 'Morgan Cedar', '2027-06-08'],
    ]);
    expect(parsedGrid.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    const read = await readSdVacancyNotices(mockContext('2026-12-27'), {
      queries: ['notice of vacancy'],
      maxPagesPerQuery: 1,
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SD_VACANCY_NOTICES.key);
    expect(read.rows).toHaveLength(3);
    expect(read.counts.droppedContact).toBe(0);
  });

  it('exports both source IDs, includes will become vacant query, and documents/validates SD_FILING_CALENDAR_2027', () => {
    expect(SOURCE_IDS).toEqual(['sd-vacancy-notices', 'sd-public-notice-minutes']);
    expect(SD_VACANCY_SEARCH_QUERIES).toContain('will become vacant');
    expect(SD_MINUTES_SEARCH_QUERIES).toEqual([
      'town of',
      'town board',
      'trustees',
      'members present',
      'school board members present',
    ]);
    expect(SD_PUBLIC_NOTICE_MINUTES.key).toBe('sd-public-notice-minutes');

    expect(SD_FILING_CALENDAR_2027.june).toEqual({
      electionDate: '2027-06-08',
      municipalityPetitionStart: '2027-02-08',
      schoolPetitionStart: '2027-01-01',
      filingDeadlineDate: '2027-03-16',
      filingDeadlineTime: '17:00',
    });
    expect(SD_FILING_CALENDAR_2027.november).toEqual({
      electionDate: '2027-11-02',
      municipalityPetitionStart: '2027-07-02',
      schoolPetitionStart: '2027-06-01',
      filingDeadlineDate: '2027-08-17',
      filingDeadlineTime: '17:00',
    });

    // School notice printing municipal Feb 8 start date is flagged and corrected to Jan 1.
    const schoolBadDate = validateSdFilingCalendar2027('school_district', 'june', '2027-02-08');
    expect(schoolBadDate).toMatchObject({
      mismatch: true,
      expectedPetitionStart: '2027-01-01',
      correctedPetitionStart: '2027-01-01',
      filingDeadlineDate: '2027-03-16',
      filingDeadlineTime: '17:00',
    });

    // Town notice printing July 2 on the Nov 2 cycle matches cleanly.
    const townNovOk = validateSdFilingCalendar2027('town', 'november', '2027-07-02');
    expect(townNovOk).toMatchObject({
      mismatch: false,
      expectedPetitionStart: '2027-07-02',
      filingDeadlineDate: '2027-08-17',
    });
  });

  it('parses SD public-notice minutes grid previews while rejecting truncation, surnames, staff/guests, and school/town collisions', () => {
    const fakePhone = ['605', '555', '0144'].join('-');
    const fakeEmail = ['finance', 'example.invalid'].join('@');

    // School district with explicit district number 49-1 never collides with Town of Baltic.
    expect(
      parseSdMinutesUnit('Baltic School District 49-1 School Board Regular Meeting Minutes'),
    ).toEqual({
      name: 'Baltic School District 49-1',
      kind: 'school_district',
      county: null,
    });
    // Unnumbered school board notice is held rather than colliding with a town.
    expect(parseSdMinutesUnit('Baltic School Board Regular Meeting Minutes')).toBeNull();
    // Town of Baltic classifies as town.
    expect(parseSdMinutesUnit('Town of Baltic Board of Trustees Regular Meeting')).toEqual({
      name: 'Baltic',
      kind: 'town',
      county: null,
    });

    const minutesGridHtml = `
      <html><body>
      <form action="./Search.aspx" method="post">
        <input type="hidden" name="__VIEWSTATE" value="m1" />
        <table id="GridView1">
          <tr><td>Page 1 of 1 Pages</td></tr>
          <tr><td>
            <div>Minnehaha Messenger</div>
            <div>Thursday, December 17, 2026</div>
            <div>TOWN OF BALTIC Regular Meeting Minutes. Trustees present: President Avery Pine, Jordan Cedar, Morgan Birch. Also present: Finance Officer Casey Clerk (${fakePhone}, ${fakeEmail}), Guests: Taylor Visitor, Smith.</div>
            <div><a onclick="location.href='Details.aspx?SID=abc&amp;ID=501'">click 'view' to open the full text.</a></div>
          </td></tr>
          <tr><td>
            <div>Minnehaha Messenger</div>
            <div>Thursday, December 17, 2026</div>
            <div>BALTIC SCHOOL DISTRICT 49-1 School Board Minutes. Members present: Quinn Willow, Rowan Spruce, Sage Elm, Dak ...</div>
            <div><a onclick="location.href='Details.aspx?SID=abc&amp;ID=502'">click 'view' to open the full text.</a></div>
          </td></tr>
          <tr><td>
            <div>Brookings Ledger</div>
            <div>Wednesday, December 16, 2026</div>
            <div>ELKTON SCHOOL DISTRICT 06-1 Regular Meeting. School board members present: Riley Oak, Pat Ash, Superintendent Sam Admin, Business Manager Alex Staff.</div>
            <div><a onclick="location.href='Details.aspx?SID=abc&amp;ID=503'">click 'view' to open the full text.</a></div>
          </td></tr>
        </table>
      </form>
      </body></html>
    `;

    const parsed = parseSdMinutesGridHtml(minutesGridHtml, {
      sourceUrl: SD_PUBLIC_NOTICES_URL,
      readOn: '2026-12-27',
    });
    expect(parsed.noticesRead).toBe(3);
    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.role, r.holder?.full]),
    ).toEqual([
      ['town', 'Baltic', 'Town Trustee', 'President', 'Avery Pine'],
      ['town', 'Baltic', 'Town Trustee', null, 'Jordan Cedar'],
      ['town', 'Baltic', 'Town Trustee', null, 'Morgan Birch'],
      [
        'school_district',
        'Baltic School District 49-1',
        'School Board Member',
        null,
        'Quinn Willow',
      ],
      [
        'school_district',
        'Baltic School District 49-1',
        'School Board Member',
        null,
        'Rowan Spruce',
      ],
      ['school_district', 'Baltic School District 49-1', 'School Board Member', null, 'Sage Elm'],
      ['school_district', 'Elkton School District 06-1', 'School Board Member', null, 'Riley Oak'],
      ['school_district', 'Elkton School District 06-1', 'School Board Member', null, 'Pat Ash'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Single-word surnames only preview produces zero rows.
    const surnamesOnly = parseSdMinutesPreviewText(
      {
        text: 'Town of Revillo Board of Trustees. Members present: Olson, Nelson, Hanson.',
        publishedDate: '2026-12-18',
        sourceUrl: SD_PUBLIC_NOTICES_URL,
      },
      '2026-12-27',
    );
    expect(surnamesOnly.rows).toEqual([]);
  });

  it('runs readSdPublicNoticeMinutes using grid previews only without ever opening Details.aspx', async () => {
    const minutesGridHtml = `
      <html><body>
      <form action="./Search.aspx" method="post">
        <input type="hidden" name="__VIEWSTATE" value="m2" />
        <table id="GridView1">
          <tr><td>Page 1 of 1 Pages</td></tr>
          <tr><td>
            <div>Grant Gazette</div>
            <div>Thursday, December 17, 2026</div>
            <div>Town of Stockholm Town Board Regular Meeting. Members present: Avery Maple, Jordan Birch, Taylor Cedar. Guests: Visitor Person.</div>
            <div><a onclick="location.href='Details.aspx?SID=xyz&amp;ID=808'">click 'view' to open the full text.</a></div>
          </td></tr>
        </table>
      </form>
      </body></html>
    `;

    const seenUrls: string[] = [];
    const bytesByKey = new Map<string, Uint8Array>();
    let seq = 0;
    const ctx = {
      today: '2026-12-27',
      now: new Date('2026-12-27T12:00:00.000Z'),
      bucket: {
        getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string; method?: string }) => {
          seenUrls.push(req.url);
          seq += 1;
          const key = `m:${String(seq)}`;
          if (req.method === 'POST') {
            bytesByKey.set(key, new Uint8Array(Buffer.from(minutesGridHtml, 'utf8')));
            return Promise.resolve({
              kind: 'ok',
              finalUrl: 'https://sdpublicnotices.com/(S(s1))/Search.aspx',
              status: 200,
              cacheKey: key,
              contentType: 'text/html',
            });
          }
          bytesByKey.set(key, new Uint8Array(Buffer.from(LANDING_HTML, 'utf8')));
          return Promise.resolve({
            kind: 'ok',
            finalUrl: 'https://sdpublicnotices.com/(S(s1))/default.aspx',
            status: 200,
            cacheKey: key,
            contentType: 'text/html',
          });
        },
      },
    } as unknown as RunContext;

    const read = await readSdPublicNoticeMinutes(ctx, {
      queries: ['town of'],
      maxPagesPerQuery: 1,
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe('sd-public-notice-minutes');
    expect(seenUrls.some((u) => u.includes('Details.aspx'))).toBe(false);
    expect(read.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Stockholm', 'Avery Maple'],
      ['Stockholm', 'Jordan Birch'],
      ['Stockholm', 'Taylor Cedar'],
    ]);
  });
});
