import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import type { ParsedListingRow } from './census-gus.ts';
import { parseColumnSearchResponse } from './notice-portals.ts';
import {
  COLUMN_TEXT_LIMIT,
  MO_FILING_NOTICES_STATE_KEY,
  buildMoColumnSearchBody,
  censusListingRowToMoUnit,
  extractMoFilingFeeCents,
  extractMoFilingNotice,
  guardMergedColumnContests,
  mergeMoNoticeFacts,
  parseMoAspxListHtml,
  parseMoBallotContests,
  parseMoColumnSearchJson,
  parseMoCountyHints,
  portalNoticeToMoRaw,
  runMoFilingNoticesDaily,
  selectMoNoticeForUnit,
} from './mo-public-notices.ts';
import type { MoCensusUnit } from './mo-public-notices.ts';

const SAMPLE_MO_UNITS: readonly MoCensusUnit[] = [
  { censusId: '107580', kind: 'muni', name: 'VANDALIA', county: 'AUDRAIN' },
  { censusId: '107603', kind: 'muni', name: 'LIBERTY', county: 'CLAY' },
  { censusId: '107711', kind: 'muni', name: 'MAPLEWOOD', county: 'ST LOUIS' },
  { censusId: '201001', kind: 'school', name: 'BLUE SPRINGS R-IV', county: 'JACKSON' },
  { censusId: '202001', kind: 'muni', name: 'SPRINGFIELD', county: 'GREENE' },
  { censusId: '202002', kind: 'muni', name: 'SPRINGFIELD', county: 'LINCOLN' },
  { censusId: '290001', kind: 'muni', name: 'UNITY VILLAGE', county: 'JACKSON' },
  { censusId: '290002', kind: 'muni', name: 'LEADINGTON', county: 'ST FRANCOIS' },
  {
    censusId: '290003',
    kind: 'ambulance',
    name: 'ANDREW COUNTY AMBULANCE DISTRICT',
    county: 'ANDREW',
  },
  { censusId: '290004', kind: 'twp', name: 'LOCUST CREEK TOWNSHIP', county: 'LINN' },
  { censusId: '290005', kind: 'twp', name: 'FAIRVIEW TOWNSHIP', county: 'LIVINGSTON' },
  {
    censusId: '290006',
    kind: 'transportation',
    name: 'THIRTY-NINTH STREET TRANSPORTATION DEVELOPMENT DISTRICT',
    county: 'JACKSON',
  },
  { censusId: '290007', kind: 'muni', name: 'INDEPENDENCE', county: 'JACKSON' },
  { censusId: '290008', kind: 'muni', name: 'GRAIN VALLEY', county: 'JACKSON' },
  { censusId: '290009', kind: 'muni', name: 'STE. GENEVIEVE', county: 'STE GENEVIEVE' },
  { censusId: '290010', kind: 'muni', name: 'BONNE TERRE', county: 'ST FRANCOIS' },
  { censusId: '290011', kind: 'muni', name: 'SAVANNAH', county: 'ANDREW' },
  {
    censusId: '290012',
    kind: 'fire',
    name: 'MONROE CITY AREA FIRE PROTECTION DISTRICT',
    county: 'MONROE',
  },
  { censusId: '290013', kind: 'muni', name: 'MONROE CITY', county: 'MONROE' },
];

describe('mo-public-notices ASPX list & Column API helpers', () => {
  it('builds valid Column API search bodies without OR operators', () => {
    const body = buildMoColumnSearchBody({
      words: 'candidacy OR filing',
      startMs: 1_764_000_000_000,
      endMs: 1_766_592_000_000,
      page: 1,
    });
    expect(body.search).toBe('candidacy  filing'.replace(/\s+/g, ' ').trim());
    expect(body.search).not.toContain('OR');
    expect(body.allFilters).toEqual([
      { publishedtimestamp: { from: 1_764_000_000_000, to: 1_766_592_000_000 } },
      { state: ['Missouri'] },
    ]);
    expect(body.pageSize).toBe(1000);
  });

  it('parses mopublicnotices.com GridView1 previews without following Details.aspx links', () => {
    const html = `
      <html><body>
        <table id="GridView1">
          <tr><td>
            <a href="Details.aspx?SID=abc&amp;ID=12345">View</a>
            Vandalia Leader
            Thursday, December 10, 2026
            NOTICE OF FILING FOR CANDIDACY City of Vandalia, Audrain County, Missouri will hold a general municipal election on April 6, 2027.
            click 'view' to open the full text.
          </td></tr>
        </table>
      </body></html>
    `;
    const rows = parseMoAspxListHtml(html);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: 'mo_aspx_list',
      newspaper: 'Vandalia Leader',
      publishedDate: '2026-12-10',
    });
    expect(rows[0]?.text).toContain('City of Vandalia');
  });

  it('parses Column API JSON hits including lowercase newspapername and noticetype fields', () => {
    const payload = {
      results: [
        {
          id: 'col-99',
          newspapername: 'Lake Gazette',
          noticetype: 'Notice of Election',
          county: 'Marion, Monroe, and Ralls',
          publishedtimestamp: Date.parse('2026-12-31T00:00:00Z'),
          text: 'NOTICE OF CANDIDATE FILING: City of Liberty, Clay County, Missouri general municipal election on April 6, 2027.',
        },
      ],
    };
    const notices = parseMoColumnSearchJson(payload);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      source: 'column_api',
      noticeId: 'col-99',
      newspaper: 'Lake Gazette',
      noticeType: 'Notice of Election',
      countyHint: 'Marion, Monroe, and Ralls',
      publishedDate: '2026-12-31',
    });
    expect(parseMoCountyHints('Marion, Monroe, and Ralls')).toEqual(['MARION', 'MONROE', 'RALLS']);
  });
});

describe('mo-public-notices fee parsing (fee_cents)', () => {
  it('parses numeric, parenthetical, word-only, and explicit zero filing fees', () => {
    expect(extractMoFilingFeeCents('Filing Fee of $5.00.')).toBe(500);
    expect(
      extractMoFilingFeeCents(
        'The filing fee for each elective office shall be $25.00 payable by check.',
      ),
    ).toBe(2500);
    expect(extractMoFilingFeeCents('Filing fee is $3.00.')).toBe(300);
    expect(
      extractMoFilingFeeCents('at the time of filing pay a five dollar ($5) filing fee.'),
    ).toBe(500);
    expect(
      extractMoFilingFeeCents(
        'The completed Declaration of Candidacy form and $5 filing fee shall be delivered.',
      ),
    ).toBe(500);
    expect(
      extractMoFilingFeeCents(
        'file a Declaration of Candidacy and pay a one hundred-dollar ($100.00) filing fee per R.S.Mo.',
      ),
    ).toBe(10000);
    expect(
      extractMoFilingFeeCents('together with a filing fee of one hundred dollars ($100.00).'),
    ).toBe(10000);
    expect(
      extractMoFilingFeeCents('a filing fee of twenty-five dollars ($25.00) is to be paid.'),
    ).toBe(2500);
    expect(
      extractMoFilingFeeCents(
        'A one hundred ($100.00) dollar filing fee must be paid to the District.',
      ),
    ).toBe(10000);
    expect(
      extractMoFilingFeeCents('A Ten ($10.00) dollar filing fee must be paid to the district.'),
    ).toBe(1000);
    expect(extractMoFilingFeeCents('A fifty dollar filing fee is required.')).toBe(5000);
    expect(extractMoFilingFeeCents('There are no filing fees.')).toBe(0);
    expect(extractMoFilingFeeCents('4. No filing fees required.')).toBe(0);
  });

  it('ignores non-filing dollar amounts, tax boilerplate, and OCR statute symbols', () => {
    expect(
      extractMoFilingFeeCents('Board members are compensated $200 per monthly meeting.'),
    ).toBeNull();
    expect(
      extractMoFilingFeeCents(
        'corporate officer of any fee office that owes any taxes to the State of Missouri.',
      ),
    ).toBeNull();
    expect(
      extractMoFilingFeeCents(
        'Applicants are advised that all City taxes and municipal user fees must be paid.',
      ),
    ).toBeNull();
    expect(
      extractMoFilingFeeCents(
        'paid all fees assessed against them by the Missouri Ethics Commission.',
      ),
    ).toBeNull();
    expect(
      extractMoFilingFeeCents('continued tax rate of 35 cents on the hundred dollars valuation.'),
    ).toBeNull();
    expect(extractMoFilingFeeCents('Resident taxpayer of the district $162.291, RSMO.')).toBeNull();
    expect(extractMoFilingFeeCents('by paying the prescribed fee at that time.')).toBeNull();
  });
});

describe('mo-public-notices extraction, non-standard closing days, and unit scoping', () => {
  it('extracts seats, wards, regular and short/unexpired terms, custom opening date, and filing place', () => {
    const res = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Vandalia Leader',
        countyHint: 'Audrain',
        publishedDate: '2026-12-10',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text: [
          'PUBLIC NOTICE OF FILING FOR CANDIDACY',
          'The City of Vandalia, Audrain County, Missouri will hold a General Municipal Election on April 6, 2027.',
          'Candidate filing opens December 8, 2026 and closes January 5, 2027.',
          'Offices to be filled: one (1) Alderman from each of Wards 1, 2, and 3 for a two-year term; and one (1) Alderman Ward 2 for a one-year unexpired term.',
          'Declarations of candidacy will be accepted at the Office of the City Clerk, City Hall, 8:00 a.m. to 5:00 p.m. Monday through Friday.',
        ].join(' '),
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );

    expect(res.accepted).toBe(true);
    if (!res.accepted) return;
    expect(res.fact.censusId).toBe('107580');
    expect(res.fact.unitName).toBe('VANDALIA');
    expect(res.fact.electionDate).toBe('2027-04-06');
    expect(res.fact.filingOpenDate).toBe('2026-12-08');
    expect(res.fact.filingCloseDate).toBe('2027-01-05');
    expect(res.fact.customOpeningDate).toBe(true);
    expect(res.fact.customClosingDate).toBe(false);
    expect(res.fact.feeCents).toBeNull();
    expect(res.fact.seats.filter((s) => !s.isShortTerm)).toHaveLength(3);
    expect(
      res.fact.seats.some(
        (s) => s.wardOrDistrict === 'Ward 2' && s.isShortTerm && s.termYears === 1,
      ),
    ).toBe(true);
    expect(res.fact.placeToFile?.location).toContain('Office of the City Clerk');
    expect(res.fact.placeToFile?.hours).toContain('8:00 a.m. to 5:00 p.m.');
  });

  it('extracts non-standard closing days for cities, ambulance districts, and transportation districts', () => {
    const unity = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Examiner',
        countyHint: 'Jackson',
        publishedDate: '2026-12-15',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'NOTICE OF FILING DATES OF ELECTED OFFICES FOR THE TOWN OF UNITY VILLAGE ' +
          'Monday through Friday, beginning at 8:00 a.m. on December 10, 2026, through 5:00 p.m. on January 7, 2027, excluding holidays. ' +
          'The elected offices for filing as a candidate are: five (5) Trustees who shall hold their offices for a term of one (1) year. ' +
          'Election Day is April 6, 2027.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(unity.accepted).toBe(true);
    if (unity.accepted) {
      expect(unity.fact.censusId).toBe('290001');
      expect(unity.fact.filingOpenDate).toBe('2026-12-10');
      expect(unity.fact.filingCloseDate).toBe('2027-01-07');
      expect(unity.fact.customOpeningDate).toBe(true);
      expect(unity.fact.customClosingDate).toBe(true);
      expect(unity.fact.closingDateCappedToStatute).toBe(false);
    }

    const leadington = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Daily Journal',
        countyHint: 'St. Francois',
        publishedDate: '2026-11-26',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'ELECTION NOTICE CITY OF LEADINGTON, MO ' +
          'Notice is hereby given that candidate filing for the offices of two (2) Aldermen and Mayor, each for a two-year term, ' +
          'for the April 6, 2027, Municipal Election will open December 15, 2026, at 8:00 a.m. and close January 6, 2027, at 5:00 p.m.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(leadington.accepted).toBe(true);
    if (leadington.accepted) {
      expect(leadington.fact.censusId).toBe('290002');
      expect(leadington.fact.electionDate).toBe('2027-04-06');
      expect(leadington.fact.filingOpenDate).toBe('2026-12-15');
      expect(leadington.fact.filingCloseDate).toBe('2027-01-06');
      expect(leadington.fact.customClosingDate).toBe(true);
    }

    const andrewAmb = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Savannah Reporter',
        countyHint: 'Andrew',
        publishedDate: '2026-12-10',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'Notice of Election The Andrew County Ambulance District will hold an election for one Board Member position from District #2 ' +
          'and one Board Member from District #5, each serving a 3-year term at the General Municipal Election Held Tuesday April 6, 2027. ' +
          'The first day to file a Declaration of Candidacy is Tuesday, December 15, 2026, at 8:00am. ' +
          'Filing will remain open through January 6, 2027, at 5:00pm. File at the District Office, 206 N Third St., Savannah, MO.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(andrewAmb.accepted).toBe(true);
    if (andrewAmb.accepted) {
      expect(andrewAmb.fact.censusId).toBe('290003');
      expect(andrewAmb.fact.unitKind).toBe('ambulance');
      expect(andrewAmb.fact.filingCloseDate).toBe('2027-01-06');
      expect(andrewAmb.fact.customClosingDate).toBe(true);
    }

    const tdd = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Examiner',
        countyHint: 'Jackson',
        publishedDate: '2026-12-05',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'THE THIRTY-NINTH STREET TRANSPORTATION DEVELOPMENT DISTRICT NOTICE OF ELECTION ' +
          'There will be an election within the District on April 6, 2027, to elect one director for a three-year term. ' +
          'A Declaration of Candidacy form may be picked up at the City of Independence. ' +
          'Prospective candidates must pay a five dollar ($5) filing fee. ' +
          'The opening date for a prospective candidate to file his or her Declaration of Candidacy is 8:00 a.m. on December 15, 2026, ' +
          'and the closing date for filing is 5:00 p.m. on January 19, 2027.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(tdd.accepted).toBe(true);
    if (tdd.accepted) {
      // Must match the transportation district in the heading, NOT the City of Independence.
      expect(tdd.fact.censusId).toBe('290006');
      expect(tdd.fact.unitKind).toBe('transportation');
      expect(tdd.fact.filingOpenDate).toBe('2026-12-15');
      expect(tdd.fact.filingCloseDate).toBe('2027-01-19');
      expect(tdd.fact.customClosingDate).toBe(true);
      expect(tdd.fact.feeCents).toBe(500);
    }
  });

  it('caps township January 26 certification notices to the earlier statutory filing close while preserving printed date', () => {
    const fairview = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Chillicothe Constitution-Tribune',
        countyHint: 'Livingston',
        publishedDate: '2026-12-11',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'Notice is hereby given that the Fairview Township of Livingston County Missouri will as of 8:00 a.m.., ' +
          'December 15, 2026, open filing until January 26, 2027, at 5:00 p.m., for the purpose of electing 2 Board Members. ' +
          'A Municipal Election will be held on April 6, 2027.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(fairview.accepted).toBe(true);
    if (!fairview.accepted) return;
    expect(fairview.fact.censusId).toBe('290005');
    expect(fairview.fact.unitKind).toBe('twp');
    expect(fairview.fact.filingOpenDate).toBe('2026-12-15');
    expect(fairview.fact.filingCloseDate).toBe('2027-01-05');
    expect(fairview.fact.noticeClosingDate).toBe('2027-01-26');
    expect(fairview.fact.closingDateCappedToStatute).toBe(true);
    expect(fairview.fact.customClosingDate).toBe(false);
  });

  it('enforces strict unit scoping: district heading beats office city, omnibus notices rejected, and notices win only for their own unit', () => {
    const fire = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Lake Gazette',
        countyHint: 'Marion, Monroe, and Ralls',
        publishedDate: '2026-12-31',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'ELECTION NOTICE Notice is hereby given to the qualified voters in the Monroe City Area Fire Protection District ' +
          'that an election will be held on Tuesday, April 6, 2027, for the purpose of electing two directors. ' +
          'Candidates may file their declaration of candidacy beginning on Tuesday, December 15, 2026. ' +
          'The deadline is at 5:00 PM on Tuesday, January 5, 2027. ' +
          'Candidates are to file at the Monroe City Fire Department, 135 E. Summer, City of Monroe City, Missouri.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(fire.accepted).toBe(true);
    if (!fire.accepted) return;
    expect(fire.fact.censusId).toBe('290012');
    expect(fire.fact.unitKind).toBe('fire');
    // Unit-scoping guard: wins for its own Census unit only, never for the City of Monroe City or another unit.
    expect(selectMoNoticeForUnit('290012', [fire.fact])?.censusId).toBe('290012');
    expect(selectMoNoticeForUnit('290013', [fire.fact])).toBeNull();
    expect(selectMoNoticeForUnit('107580', [fire.fact])).toBeNull();

    // Multi-unit county-clerk omnibus notices must not attach to just one district.
    const omnibus = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'The Missourian',
        countyHint: 'Franklin',
        publishedDate: '2026-12-02',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'NOTICE OF OFFICES FOR WHICH CANDIDATES ARE TO BE NOMINATED AT THE 2027 GENERAL MUNICIPAL ELECTION COUNTY OF FRANKLIN ' +
          'The filings for the following offices will take place in the office of Tim Baker, Franklin County Clerk: ' +
          'New Haven Ambulance District-2 Directors; St Clair Ambulance District-2 Directors; Union Road District-1 Commissioner.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(omnibus.accepted).toBe(false);
    if (!omnibus.accepted) expect(omnibus.reason).toBe('multi_unit_omnibus_notice');
  });

  it('rejects stale notices carrying a prior election year (April 2026 during 2027 cycle)', () => {
    const res = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Vandalia Leader',
        countyHint: 'Audrain',
        publishedDate: '2026-12-10',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text: 'Notice of Election: City of Vandalia, Audrain County, Missouri general municipal election on April 7, 2026.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(res.accepted).toBe(false);
    if (!res.accepted) expect(res.reason).toBe('stale_election_year');
  });

  it('rejects malformed or ambiguous unit names instead of attaching them to the wrong Census unit', () => {
    const garbage = extractMoFilingNotice(
      {
        source: 'mo_aspx_list',
        newspaper: 'Test Paper',
        publishedDate: '2026-12-10',
        sourceUrl: 'https://www.mopublicnotices.com/default.aspx',
        text: 'Notice of Candidate Filing for city of general municipal election on April 6, 2027.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(garbage.accepted).toBe(false);
    if (!garbage.accepted) expect(garbage.reason).toBe('invalid_unit_name');

    // Ambiguous city name with no county hint must be held, not guessed!
    const ambiguous = extractMoFilingNotice(
      {
        source: 'mo_aspx_list',
        newspaper: 'Regional Paper',
        publishedDate: '2026-12-10',
        sourceUrl: 'https://www.mopublicnotices.com/default.aspx',
        text: 'Notice of Candidate Filing: City of Springfield general municipal election on April 6, 2027. Two council members for 4-year terms.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(ambiguous.accepted).toBe(false);
    if (!ambiguous.accepted) expect(ambiguous.reason).toBe('ambiguous_census_unit');
  });

  it('strips personal emails, phones, residential addresses, and PO boxes before storing facts', () => {
    const res = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'The Countian',
        countyHint: 'St. Louis',
        publishedDate: '2026-12-03',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'NOTICE OF FILING: City of Maplewood, St. Louis County, Missouri municipal election on April 6, 2027. ' +
          'One (1) Mayor for a four-year term. Declarations of candidacy will be accepted at Maplewood City Hall, ' +
          'clerk.personal@example.com, (314) 555-0199, P.O. Box 42, residing at 742 Evergreen Terrace.',
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );

    expect(res.accepted).toBe(true);
    expect(res.strippedPiiCount).toBeGreaterThanOrEqual(4);
    const serialized = JSON.stringify(res);
    expect(serialized).not.toMatch(
      /clerk\.personal@example\.com|555-0199|P\.O\.\s*Box\s+42|742\s+Evergreen/i,
    );
  });

  it('flags 9,000-character Column truncation and preserves last-good facts on failed reads', () => {
    const longPadding = 'a '.repeat(COLUMN_TEXT_LIMIT / 2);
    const res = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Courier Tribune (MO)',
        countyHint: 'Clay',
        publishedDate: '2026-12-09',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text: `NOTICE OF CANDIDATE FILING: City of Liberty, Clay County, Missouri general municipal election on April 6, 2027. One (1) Council Member Ward 1 for a four-year term. ${longPadding}`,
      },
      { censusUnits: SAMPLE_MO_UNITS, targetElectionYear: 2027 },
    );
    expect(res.accepted).toBe(true);
    if (!res.accepted) return;
    expect(res.fact.truncatedAtLimit).toBe(true);

    // Failed read (null) preserves existing facts intact.
    expect(mergeMoNoticeFacts([res.fact], null)).toEqual([res.fact]);
    expect(mergeMoNoticeFacts([res.fact], [])).toEqual([res.fact]);
  });
});

describe('mo-public-notices Andrew County two-column guard', () => {
  it('stops a contest with zero names and the immediately following contest when two columns run together', () => {
    const andrewSampleBallot = [
      'City of Savannah',
      'Mayor',
      'Two-Year Term',
      'Vote for One',
      'Jane Carter',
      'Write-In',
      // Two columns ran together: Amazonia Mayor has no candidate names under it,
      // and Amazonia's candidates spilled under Fillmore Mayor next!
      'City of Amazonia',
      'Mayor',
      'Vote for One',
      'City of Fillmore',
      'Mayor',
      'Vote for One',
      'Robert Miller',
      'Susan Brooks',
      'Thomas Reed',
      'Write-In',
      'Savannah R-III School District',
      'Board Member',
      'Three-Year Term',
      'Vote for Two',
      'Alice Dawson',
      'David Grant',
      'Write-In',
    ].join('\n');

    const guarded = parseMoBallotContests(andrewSampleBallot);
    expect(guarded.accepted).toHaveLength(2);
    expect(guarded.accepted[0]).toMatchObject({
      unitName: 'City of Savannah',
      officeTitle: 'Mayor',
      candidates: ['Jane Carter'],
    });
    expect(guarded.accepted[1]).toMatchObject({
      unitName: 'Savannah R-III School District',
      officeTitle: 'Board Member',
      candidates: ['Alice Dawson', 'David Grant'],
    });

    expect(guarded.stopped).toHaveLength(2);
    expect(guarded.stopped[0]).toMatchObject({
      reason: 'empty_contest_column_merge',
      contest: { unitName: 'City of Amazonia', officeTitle: 'Mayor', candidates: [] },
    });
    expect(guarded.stopped[1]).toMatchObject({
      reason: 'follows_empty_contest_column_merge',
      contest: {
        unitName: 'City of Fillmore',
        officeTitle: 'Mayor',
        candidates: ['Robert Miller', 'Susan Brooks', 'Thomas Reed'],
      },
    });
  });

  it('stops consecutive empty contests and the non-empty contest immediately following the run', () => {
    const guarded = guardMergedColumnContests([
      { id: 'c1', candidates: ['Alice One'] },
      { id: 'c2', candidates: [] },
      { id: 'c3', candidates: [] },
      { id: 'c4', candidates: ['Bob Spill', 'Carol Spill'] },
      { id: 'c5', candidates: ['Dan Clean'] },
    ]);
    expect(guarded.accepted.map((c) => c.id)).toEqual(['c1', 'c5']);
    expect(guarded.stopped.map((s) => [s.contest.id, s.reason])).toEqual([
      ['c2', 'empty_contest_column_merge'],
      ['c3', 'empty_contest_column_merge'],
      ['c4', 'follows_empty_contest_column_merge'],
    ]);
  });
});

describe('mo-public-notices daily caller and Census listing mapper', () => {
  it('fetches Missouri Column queries, persists fee_cents, preserves last-good rows on failure, and triggers 3-day stale alarm', async () => {
    const bucket = createMemoryBucket();
    const responsesBySearch = new Map<string, Record<string, unknown>>([
      [
        'candidacy',
        {
          success: true,
          page: { current: 1, total_pages: 1, total_results: 2, size: 1000 },
          results: [
            {
              id: 'mo-gv',
              newspapername: 'Examiner',
              noticetype: 'Notice of Election',
              county: 'Jackson',
              state: 'Missouri',
              publishedtimestamp: Date.parse('2026-12-03T00:00:00Z'),
              text:
                'NOTICE OF ELECTION FILING City of Grain Valley, Jackson County, Missouri. ' +
                'An election will be held on Tuesday, April 6, 2027 to elect One Alderman Ward 1 for a two-year term. ' +
                'Filing starting at 8:00 a.m., Tuesday, December 15, 2026, and ending at 5:00 p.m., Tuesday, January 5, 2027. ' +
                'Filing Fee of $5.00.',
            },
            {
              id: 'mo-uv',
              newspapername: 'Examiner',
              noticetype: 'Notice of Election',
              county: 'Jackson',
              state: 'Missouri',
              publishedtimestamp: Date.parse('2026-12-15T00:00:00Z'),
              text:
                'NOTICE OF FILING DATES OF ELECTED OFFICES FOR THE TOWN OF UNITY VILLAGE ' +
                'beginning at 8:00 a.m. on December 10, 2026, through 5:00 p.m. on January 7, 2027. ' +
                'Five (5) Trustees for a term of one (1) year. Election Day is April 6, 2027.',
            },
          ],
        },
      ],
      [
        'filing april 6, 2027',
        {
          success: true,
          page: { current: 1, total_pages: 1, total_results: 2, size: 1000 },
          results: [
            // Duplicate ID from first query should deduplicate cleanly.
            {
              id: 'mo-gv',
              newspapername: 'Examiner',
              county: 'Jackson',
              state: 'Missouri',
              publishedtimestamp: Date.parse('2026-12-03T00:00:00Z'),
              text:
                'NOTICE OF ELECTION FILING City of Grain Valley, Jackson County, Missouri. ' +
                'An election will be held on Tuesday, April 6, 2027 to elect One Alderman Ward 1 for a two-year term. ' +
                'Filing starting at 8:00 a.m., Tuesday, December 15, 2026, and ending at 5:00 p.m., Tuesday, January 5, 2027. ' +
                'Filing Fee of $5.00.',
            },
            {
              id: 'mo-sav',
              newspapername: 'Savannah Reporter',
              county: 'Andrew',
              state: 'Missouri',
              publishedtimestamp: Date.parse('2026-12-03T00:00:00Z'),
              text:
                'NOTICE OF ANNUAL ELECTION IN THE CITY OF SAVANNAH, MISSOURI ' +
                'Regular annual election on Tuesday, April 6, 2027. Mayor Two-year term. ' +
                'Filing fee is $3.00. Filing will begin Tuesday, December 15, 2026 at 8:00 a.m. and will end Tuesday, January 5, 2027 at 5:00 p.m.',
            },
          ],
        },
      ],
    ]);

    let seq = 0;
    const okFetcher: Fetcher = {
      async fetch(req: FetchRequest): Promise<FetchResult> {
        const body = JSON.parse(Buffer.from(req.body ?? new Uint8Array()).toString('utf8')) as {
          search: string;
        };
        const payload = responsesBySearch.get(body.search) ?? { results: [] };
        seq += 1;
        const key = `cache/raw/mo-daily-${String(seq)}.json`;
        await bucket.putBytes(
          key,
          new Uint8Array(Buffer.from(JSON.stringify(payload), 'utf8')),
          'application/json',
        );
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          sha256: '0'.repeat(64),
          bytes: 512,
          cacheKey: key,
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };

    const first = await runMoFilingNoticesDaily(
      { fetcher: okFetcher, bucket },
      {
        censusUnits: SAMPLE_MO_UNITS,
        targetElectionYear: 2027,
        today: '2026-12-26',
      },
    );
    expect(first.ok).toBe(true);
    expect(first.staleAlarm).toBe(false);
    expect(first.queriesRun).toBe(2);
    expect(first.uniqueRaw).toBe(3);
    expect(first.accepted).toBe(3);
    expect(first.totalStoredRows).toBe(3);
    expect(first.customClosingCount).toBe(1);
    expect(first.feeExtractedCount).toBe(2);
    expect(first.rows.find((r) => r.census_id === '290008')?.fee_cents).toBe(500);
    expect(first.rows.find((r) => r.census_id === '290011')?.fee_cents).toBe(300);
    expect(first.rows.find((r) => r.census_id === '290001')?.filing_close_date).toBe('2027-01-07');
    expect(await bucket.head(MO_FILING_NOTICES_STATE_KEY)).not.toBeNull();

    // Failed fetch 1 day later preserves all 3 rows and does NOT fire the 3-day stale alarm yet.
    const failingFetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };
    const nextDay = await runMoFilingNoticesDaily(
      { fetcher: failingFetcher, bucket },
      {
        censusUnits: SAMPLE_MO_UNITS,
        targetElectionYear: 2027,
        today: '2026-12-27',
      },
    );
    expect(nextDay.ok).toBe(false);
    expect(nextDay.staleAlarm).toBe(false);
    expect(nextDay.totalStoredRows).toBe(3);

    // Failed fetch 4 days later preserves all 3 rows AND raises the 3-day stale alarm.
    const staleDay = await runMoFilingNoticesDaily(
      { fetcher: failingFetcher, bucket },
      {
        censusUnits: SAMPLE_MO_UNITS,
        targetElectionYear: 2027,
        today: '2026-12-30',
      },
    );
    expect(staleDay.ok).toBe(false);
    expect(staleDay.staleAlarm).toBe(true);
    expect(staleDay.totalStoredRows).toBe(3);
  });

  it('maps active Missouri Census GUS rows to MoCensusUnit and filters non-MO or county rows', () => {
    const base: ParsedListingRow = {
      tab: 'General Purpose',
      pid6: '290001',
      unit_name: 'GRAIN VALLEY CITY',
      unit_type: '2 - MUNICIPAL',
      title: null,
      city: 'GRAIN VALLEY',
      state: 'MO',
      zip: '64029',
      web_address: null,
      political_code_description: 'CITY',
      population: 15000,
      population_source_year: 2020,
      fips_state: '29',
      fips_county: '095',
      fips_place: '28324',
      county_area_name: 'Jackson',
      active: true,
      function_name: null,
      school_enrollment: null,
      enrollment_year: null,
      school_level_description: null,
      parent_pid6: null,
      parent_unit_name: null,
    };

    expect(censusListingRowToMoUnit(base)).toEqual({
      censusId: '290001',
      kind: 'muni',
      name: 'GRAIN VALLEY CITY',
      county: 'Jackson',
    });
    expect(
      censusListingRowToMoUnit({
        ...base,
        tab: 'Special District',
        unit_name: 'ANDREW COUNTY AMBULANCE DISTRICT',
        unit_type: '4 - SPECIAL DISTRICT',
        function_name: 'Hospitals',
      })?.kind,
    ).toBe('ambulance');
    expect(
      censusListingRowToMoUnit({
        ...base,
        tab: 'Special District',
        unit_name: 'THIRTY-NINTH STREET TRANSPORTATION DEVELOPMENT DISTRICT',
        unit_type: '4 - SPECIAL DISTRICT',
        function_name: 'Highways',
      })?.kind,
    ).toBe('transportation');
    expect(censusListingRowToMoUnit({ ...base, state: 'KS', fips_state: '20' })).toBeNull();
    expect(censusListingRowToMoUnit({ ...base, unit_type: '1 - COUNTY' })).toBeNull();
    expect(censusListingRowToMoUnit({ ...base, active: false })).toBeNull();
  });
});

describe('mo-public-notices live saved sample and real-notice edge-case guards', () => {
  it('parses the saved official Missouri Column API excerpt with exact dates, caps, fees, and omnibus rejection', async () => {
    const fixturePath = join(
      import.meta.dirname,
      '__fixtures__',
      'mo-public-notices',
      'mo-column-2027-excerpt.json',
    );
    const { bytes } = await readSavedSample(fixturePath);
    const payload: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
    const parsed = parseColumnSearchResponse(payload);
    expect(parsed.notices).toHaveLength(11);

    const units: readonly MoCensusUnit[] = [
      ...SAMPLE_MO_UNITS,
      { censusId: '290020', kind: 'twp', name: 'YELLOW CREEK TOWNSHIP', county: 'LINN' },
      {
        censusId: '290021',
        kind: 'fire',
        name: 'PACIFIC FIRE PROTECTION DISTRICT',
        county: 'FRANKLIN',
      },
      { censusId: '290022', kind: 'muni', name: 'IRONTON', county: 'IRON' },
      {
        censusId: '290023',
        kind: 'ambulance',
        name: 'STE GENEVIEVE COUNTY AMBULANCE DISTRICT',
        county: 'STE GENEVIEVE',
      },
    ];

    const byId = new Map(
      parsed.notices.map((n) => [
        n.noticeId,
        extractMoFilingNotice(portalNoticeToMoRaw(n), {
          censusUnits: units,
          targetElectionYear: 2027,
        }),
      ]),
    );

    const unity = byId.get('6dXRwh8nGYz6EJkXaEoW-0');
    expect(unity?.accepted).toBe(true);
    if (unity?.accepted) {
      expect(unity.fact.unitName).toBe('UNITY VILLAGE');
      expect(unity.fact.filingOpenDate).toBe('2026-12-10');
      expect(unity.fact.filingCloseDate).toBe('2027-01-07');
      expect(unity.fact.customClosingDate).toBe(true);
    }

    const leadington = byId.get('h3g0j5TZDxv0zwwYbDgB-0');
    expect(leadington?.accepted).toBe(true);
    if (leadington?.accepted) {
      expect(leadington.fact.unitName).toBe('LEADINGTON');
      expect(leadington.fact.filingOpenDate).toBe('2026-12-15');
      expect(leadington.fact.filingCloseDate).toBe('2027-01-06');
      expect(leadington.fact.customClosingDate).toBe(true);
    }

    const andrew = byId.get('7P2D6StXsAof6jzG55Sa-0');
    expect(andrew?.accepted).toBe(true);
    if (andrew?.accepted) {
      expect(andrew.fact.unitName).toBe('ANDREW COUNTY AMBULANCE DISTRICT');
      expect(andrew.fact.filingCloseDate).toBe('2027-01-06');
      expect(andrew.fact.customClosingDate).toBe(true);
    }

    const fairview = byId.get('iTw5K76javUOXKq9lijY-0');
    expect(fairview?.accepted).toBe(true);
    if (fairview?.accepted) {
      expect(fairview.fact.unitName).toBe('FAIRVIEW TOWNSHIP');
      expect(fairview.fact.filingCloseDate).toBe('2027-01-05');
      expect(fairview.fact.noticeClosingDate).toBe('2027-01-26');
      expect(fairview.fact.closingDateCappedToStatute).toBe(true);
    }

    const yellowCreek = byId.get('cNYrcvJOpOmDfGpmmCtf-0');
    expect(yellowCreek?.accepted).toBe(true);
    if (yellowCreek?.accepted) {
      expect(yellowCreek.fact.unitName).toBe('YELLOW CREEK TOWNSHIP');
      // Newspaper typo "December 15, 2027" is after the April 2027 election and must be nulled.
      expect(yellowCreek.fact.filingOpenDate).toBeNull();
      expect(yellowCreek.fact.filingCloseDate).toBe('2027-01-05');
      expect(yellowCreek.fact.noticeClosingDate).toBe('2027-01-26');
      expect(yellowCreek.fact.closingDateCappedToStatute).toBe(true);
    }

    const tdd = byId.get('IpYjv952GJk00M42PhO4-0');
    expect(tdd?.accepted).toBe(true);
    if (tdd?.accepted) {
      expect(tdd.fact.unitKind).toBe('transportation');
      expect(tdd.fact.filingCloseDate).toBe('2027-01-19');
      expect(tdd.fact.feeCents).toBe(500);
    }

    const grainValley = byId.get('33uvsSGTYENJOJtwhLGN-0');
    expect(grainValley?.accepted).toBe(true);
    if (grainValley?.accepted) {
      expect(grainValley.fact.unitName).toBe('GRAIN VALLEY');
      expect(grainValley.fact.filingCloseDate).toBe('2027-01-05');
      expect(grainValley.fact.feeCents).toBe(500);
    }

    const steGen = byId.get('UUnHq8pHKBVsww7OaWKc-0');
    expect(steGen?.accepted).toBe(true);
    if (steGen?.accepted) {
      expect(steGen.fact.unitName).toBe('STE. GENEVIEVE');
      expect(steGen.fact.filingCloseDate).toBe('2027-01-05');
      expect(steGen.fact.feeCents).toBe(2500);
    }

    const pacificFire = byId.get('DeT5X74wgcOCQ2AgM56h-0');
    expect(pacificFire?.accepted).toBe(true);
    if (pacificFire?.accepted) {
      expect(pacificFire.fact.unitName).toBe('PACIFIC FIRE PROTECTION DISTRICT');
      expect(pacificFire.fact.filingCloseDate).toBe('2027-01-05');
      expect(pacificFire.fact.feeCents).toBe(10000);
    }

    // Ironton prints a January 26 withdrawal deadline; filing close must stay January 5.
    const ironton = byId.get('VVh11txdA7MplVC1eong-0');
    expect(ironton?.accepted).toBe(true);
    if (ironton?.accepted) {
      expect(ironton.fact.unitName).toBe('IRONTON');
      expect(ironton.fact.filingOpenDate).toBe('2026-12-15');
      expect(ironton.fact.filingCloseDate).toBe('2027-01-05');
      expect(ironton.fact.customClosingDate).toBe(false);
    }

    // Ste. Genevieve multi-district omnibus notice must not attach to a single ambulance district.
    const steGenOmnibus = byId.get('HfWc6wTvPFWxOJ2m9ms7-0');
    expect(steGenOmnibus?.accepted).toBe(false);
    if (steGenOmnibus && !steGenOmnibus.accepted) {
      expect(steGenOmnibus.reason).toBe('multi_unit_omnibus_notice');
    }
  });

  it('ignores holiday closures, voter registration closes, and handles two-column headers, split schedules, and boilerplate headings', () => {
    const extraUnits: readonly MoCensusUnit[] = [
      { censusId: '290101', kind: 'muni', name: 'TROY', county: 'LINCOLN' },
      { censusId: '290102', kind: 'muni', name: 'WASHINGTON', county: 'FRANKLIN' },
      { censusId: '290103', kind: 'muni', name: 'ST. CLAIR', county: 'FRANKLIN' },
      { censusId: '290104', kind: 'school', name: 'CARROLLTON R-VII', county: 'CARROLL' },
      {
        censusId: '290105',
        kind: 'fire',
        name: 'SOUTHERN JACKSON COUNTY FIRE PROTECTION DISTRICT',
        county: 'JACKSON',
      },
      {
        censusId: '290106',
        kind: 'fire',
        name: 'KEARNEY FIRE AND RESCUE PROTECTION DISTRICT',
        county: 'CLAY',
      },
      { censusId: '290107', kind: 'school', name: 'GRAIN VALLEY R-5', county: 'JACKSON' },
      { censusId: '290108', kind: 'school', name: 'WASHINGTON', county: 'FRANKLIN' },
      {
        censusId: '290109',
        kind: 'special',
        name: 'LABADIE CREEK WATERSHED SEWER DISTRICT',
        county: 'FRANKLIN',
      },
    ];

    // Holiday closure range must not override labeled Opening/Closing dates.
    const troy = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Troy Free Press',
        countyHint: 'Lincoln',
        publishedDate: '2026-12-09',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'NOTICE OF CANDIDATE FILING City of Troy, Missouri General Municipal Election April 06, 2027. ' +
          'Opening Date for Filing: Tuesday, December 15, 2026, at 8:00 am\n' +
          'Closing Date for Filing: Tuesday, January 05, 2027, at 5:00 pm\n' +
          'City Hall will be closed from December 24, 2026 through January 1, 2027.',
      },
      { censusUnits: extraUnits, targetElectionYear: 2027 },
    );
    expect(troy.accepted).toBe(true);
    if (troy.accepted) {
      expect(troy.fact.filingOpenDate).toBe('2026-12-15');
      expect(troy.fact.filingCloseDate).toBe('2027-01-05');
      expect(troy.fact.customClosingDate).toBe(false);
    }

    // Two-column header ("OPENING DATE FOR FILING: CLOSING DATE FOR FILING:")
    const washington = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'The Missourian',
        countyHint: 'Franklin',
        publishedDate: '2026-12-10',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'DECLARATION OF CANDIDACY FOR APRIL 6, 2027 ELECTION CITY OF WASHINGTON, MISSOURI\n' +
          'OPENING DATE FOR FILING: CLOSING DATE FOR FILING:\n' +
          'TUESDAY, DECEMBER 15, 2026 TUESDAY, JANUARY 5, 2027',
      },
      { censusUnits: extraUnits, targetElectionYear: 2027 },
    );
    expect(washington.accepted).toBe(true);
    if (washington.accepted) {
      expect(washington.fact.filingOpenDate).toBe('2026-12-15');
      expect(washington.fact.filingCloseDate).toBe('2027-01-05');
    }

    // Voter registration closing date (March 10) must not override filing close (January 5).
    const stClair = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'The Missourian',
        countyHint: 'Franklin',
        publishedDate: '2026-11-26',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'Public Notice City of St. Clair Candidate Filing for April 6, 2027 Election. ' +
          'Said filing will be open from and after Tuesday, December 15th, 2026, at 8:00 a.m. and continue to be open until Tuesday, January 5th, 2027, at which time filing for office will close at 4:30 p.m. ' +
          'Voter registration for said election will close at 4:30 p.m. on March 10, 2027.',
      },
      { censusUnits: extraUnits, targetElectionYear: 2027 },
    );
    expect(stClair.accepted).toBe(true);
    if (stClair.accepted) {
      expect(stClair.fact.filingOpenDate).toBe('2026-12-15');
      expect(stClair.fact.filingCloseDate).toBe('2027-01-05');
    }

    // Split-holiday schedule extends December close to the resumed January 5 closing date.
    const carrollton = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Carrollton Democrat',
        countyHint: 'Carroll',
        publishedDate: '2026-11-25',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'NOTICE OF ELECTION Carrollton R-VII School District will accept declarations of candidacy for the April 6, 2027 election. ' +
          'The District offices will be open for filing beginning December 15, 2026 through December 18, 2026. ' +
          'The District offices will also be open for filing on January 4, 2027 from 8:00 a.m. to 4:00 p.m. and January 5, 2027 from 8:00 a.m. to 5:00 p.m.',
      },
      { censusUnits: extraUnits, targetElectionYear: 2027 },
    );
    expect(carrollton.accepted).toBe(true);
    if (carrollton.accepted) {
      expect(carrollton.fact.filingOpenDate).toBe('2026-12-15');
      expect(carrollton.fact.filingCloseDate).toBe('2027-01-05');
    }

    // Boilerplate-prefixed fire & school district names match their Census units cleanly.
    const sjFire = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Examiner',
        countyHint: 'Jackson',
        publishedDate: '2026-12-03',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'PUBLIC NOTICE FOR ELECTION OF ONE DIRECTOR OF THE SOUTHERN JACKSON COUNTY FIRE PROTECTION DISTRICT ' +
          'election on April 6, 2027. Candidates must file a Declaration of Candidacy together with a filing fee of one hundred dollars ($100.00).',
      },
      { censusUnits: extraUnits, targetElectionYear: 2027 },
    );
    expect(sjFire.accepted).toBe(true);
    if (sjFire.accepted) {
      expect(sjFire.fact.censusId).toBe('290105');
      expect(sjFire.fact.feeCents).toBe(10000);
    }

    const kearneyFire = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Courier Tribune (MO)',
        countyHint: 'Clay',
        publishedDate: '2026-12-03',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'Notice of Filing for Board of Director positions for the Kearney Fire and Rescue Protection District ' +
          'for the April 6, 2027 election. A fifty dollar filing fee is required.',
      },
      { censusUnits: extraUnits, targetElectionYear: 2027 },
    );
    expect(kearneyFire.accepted).toBe(true);
    if (kearneyFire.accepted) {
      expect(kearneyFire.fact.censusId).toBe('290106');
      expect(kearneyFire.fact.feeCents).toBe(5000);
    }

    const gvSchool = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'Examiner',
        countyHint: 'Jackson',
        publishedDate: '2026-12-03',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'Public Notice of Filing: Persons wishing to file as a candidate for election to the Board of Education for the Grain Valley R-5 School District ' +
          'for the April 6, 2027 election.',
      },
      { censusUnits: extraUnits, targetElectionYear: 2027 },
    );
    expect(gvSchool.accepted).toBe(true);
    if (gvSchool.accepted) expect(gvSchool.fact.censusId).toBe('290107');

    const washSchool = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'The Missourian',
        countyHint: 'Franklin',
        publishedDate: '2026-12-03',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text: 'NOTICE OF DECLARATION OF CANDIDACY Filing dates for candidates for the Board of Education of the School District of Washington for the April 6, 2027, election.',
      },
      { censusUnits: extraUnits, targetElectionYear: 2027 },
    );
    expect(washSchool.accepted).toBe(true);
    if (washSchool.accepted) expect(washSchool.fact.censusId).toBe('290108');

    // Chronologically impossible typo closing year (2025) is nulled instead of stored.
    const labadie = extractMoFilingNotice(
      {
        source: 'column_api',
        newspaper: 'The Missourian',
        countyHint: 'Franklin',
        publishedDate: '2026-12-10',
        sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
        text:
          'NOTICE OF CANDIDATE FILING Notice is hereby given that the Labadie Creek Watershed Sewer District of Franklin County will hold an election on Tuesday, April 6, 2027. ' +
          'Filing from December 15, 2026 through January 5, 2025.',
      },
      { censusUnits: extraUnits, targetElectionYear: 2027 },
    );
    expect(labadie.accepted).toBe(true);
    if (labadie.accepted) {
      expect(labadie.fact.censusId).toBe('290109');
      expect(labadie.fact.filingOpenDate).toBe('2026-12-15');
      expect(labadie.fact.filingCloseDate).toBeNull();
    }
  });
});
