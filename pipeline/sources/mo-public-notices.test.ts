import { describe, expect, it } from 'vitest';
import {
  COLUMN_TEXT_LIMIT,
  buildMoColumnSearchBody,
  extractMoFilingNotice,
  mergeMoNoticeFacts,
  parseMoAspxListHtml,
  parseMoColumnSearchJson,
} from './mo-public-notices.ts';
import type { MoCensusUnit } from './mo-public-notices.ts';

const SAMPLE_MO_UNITS: readonly MoCensusUnit[] = [
  { censusId: '107580', kind: 'muni', name: 'VANDALIA', county: 'AUDRAIN' },
  { censusId: '107603', kind: 'muni', name: 'LIBERTY', county: 'CLAY' },
  { censusId: '107711', kind: 'muni', name: 'MAPLEWOOD', county: 'ST LOUIS' },
  { censusId: '201001', kind: 'school', name: 'BLUE SPRINGS R-IV', county: 'JACKSON' },
  { censusId: '202001', kind: 'muni', name: 'SPRINGFIELD', county: 'GREENE' },
  { censusId: '202002', kind: 'muni', name: 'SPRINGFIELD', county: 'LINCOLN' },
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

  it('parses Column API JSON hits', () => {
    const payload = {
      results: [
        {
          id: 'col-99',
          newspaperName: 'Courier Tribune (MO)',
          county: 'Clay',
          publishedDate: '2026-12-09',
          content:
            'NOTICE OF CANDIDATE FILING: City of Liberty, Clay County, Missouri general municipal election on April 6, 2027.',
        },
      ],
    };
    const notices = parseMoColumnSearchJson(payload);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      source: 'column_api',
      noticeId: 'col-99',
      countyHint: 'Clay',
      publishedDate: '2026-12-09',
    });
  });
});

describe('mo-public-notices extraction, Census unit matching, and safety guards', () => {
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
    expect(res.fact.seats.filter((s) => !s.isShortTerm)).toHaveLength(3);
    expect(
      res.fact.seats.some(
        (s) => s.wardOrDistrict === 'Ward 2' && s.isShortTerm && s.termYears === 1,
      ),
    ).toBe(true);
    expect(res.fact.placeToFile?.location).toContain('Office of the City Clerk');
    expect(res.fact.placeToFile?.hours).toContain('8:00 a.m. to 5:00 p.m.');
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
