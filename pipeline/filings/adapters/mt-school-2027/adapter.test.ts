import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import { MT_SCHOOL_2027_SOURCE_ID, mtSchool2027, parseMtSchool2027 } from './adapter.ts';

describe('mt-school-2027 adapter', () => {
  it('registers metadata, converts workbook JSON to filings, and validates HTML notices', () => {
    expect(mtSchool2027.id).toBe(MT_SCHOOL_2027_SOURCE_ID);
    expect(mtSchool2027.state).toBe('MT');
    expect(mtSchool2027.coversLocalOffices).toBe(true);

    const parsed = parseMtSchool2027(
      new TextEncoder().encode(
        JSON.stringify({
          openings: [],
          tabs: [
            {
              tabTitle: 'Billings #2',
              totalOpenings: 3,
              observedCandidates: 1,
              watchStatus: 'county_list_verify_district_clerk',
            },
          ],
          skippedStruckOrHidden: 0,
          candidates: [
            {
              tabTitle: 'Billings #2',
              candidateName: 'Jamie Trustee',
              positionLabel: 'Elementary SMD #4',
              termYears: 3,
              electionDate: '2027-05-04',
              status: 'listed_on_county_worksheet',
              scopeNote: 'county_list_may_lag_district_clerk',
              locator: 'A8',
            },
          ],
        }),
      ),
    );
    expect(parsed.rows).toHaveLength(1);
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows[0]?.row.name).toBe('Jamie Trustee');
    expect(parsed.rows[0]?.row.election_date).toBe('2027-05-04');

    const htmlNotice = `<p>Election of (2) trustees for three-year elementary terms on May 4, 2027.</p>`;
    const noticeRes = parseMtSchool2027(new TextEncoder().encode(htmlNotice));
    expect(noticeRes.listedEmpty).toBe(true);

    expect(() => parseMtSchool2027(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toThrow(
      FilingFormatError,
    );
  });
});
