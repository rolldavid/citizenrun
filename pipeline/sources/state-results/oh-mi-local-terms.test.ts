import { describe, expect, it } from 'vitest';
import { extractOhMiContestTerm, stripOhMiTermQualifiers } from './oh-mi-local-terms.ts';

describe('OH and MI local contest term and position extraction', () => {
  it('extracts Ohio full-term commencing, FTC, unexpired ending, UTE, and vote-for qualifiers', () => {
    expect(
      extractOhMiContestTerm(
        'County Commissioner - Franklin County Full Term Commencing 01/02/2027',
      ),
    ).toEqual({
      kind: 'full',
      years: null,
      startDate: '2027-01-02',
      endDate: null,
      positions: null,
      singleSeatByTermQualifier: true,
      strippedTitle: 'County Commissioner - Franklin County',
    });

    expect(extractOhMiContestTerm('Member of Council At-Large FTC 1/1/2026')).toEqual({
      kind: 'full',
      years: null,
      startDate: '2026-01-01',
      endDate: null,
      positions: null,
      singleSeatByTermQualifier: true,
      strippedTitle: 'Member of Council At-Large',
    });

    expect(
      extractOhMiContestTerm(
        'Board of Education - Worthington City School District Unexpired Term Ending 12/31/2027',
      ),
    ).toEqual({
      kind: 'short',
      years: null,
      startDate: null,
      endDate: '2027-12-31',
      positions: null,
      singleSeatByTermQualifier: true,
      strippedTitle: 'Board of Education - Worthington City School District',
    });

    expect(extractOhMiContestTerm('Township Trustee - Bath Township UTE 12/31/2027')).toEqual({
      kind: 'short',
      years: null,
      startDate: null,
      endDate: '2027-12-31',
      positions: null,
      singleSeatByTermQualifier: true,
      strippedTitle: 'Township Trustee - Bath Township',
    });

    expect(
      extractOhMiContestTerm('Member of Council At-Large 4-Year Term (Vote for not more than 3)'),
    ).toEqual({
      kind: 'full',
      years: 4,
      startDate: null,
      endDate: null,
      positions: 3,
      singleSeatByTermQualifier: false,
      strippedTitle: 'Member of Council At-Large',
    });
  });

  it('extracts Michigan year-term, partial-term ending, position counts, and strips filing notes', () => {
    expect(
      extractOhMiContestTerm('CHARTER TOWNSHIP OF CANTON TRUSTEE 4 YEAR TERM (4) POSITIONS'),
    ).toEqual({
      kind: 'full',
      years: 4,
      startDate: null,
      endDate: null,
      positions: 4,
      singleSeatByTermQualifier: false,
      strippedTitle: 'CHARTER TOWNSHIP OF CANTON TRUSTEE',
    });

    expect(
      extractOhMiContestTerm(
        'VILLAGE OF BEVERLY HILLS COUNCIL MEMBER PARTIAL TERM ENDING 11/20/2026 (1) POSITION',
      ),
    ).toEqual({
      kind: 'short',
      years: null,
      startDate: null,
      endDate: '2026-11-20',
      positions: 1,
      singleSeatByTermQualifier: false,
      strippedTitle: 'VILLAGE OF BEVERLY HILLS COUNCIL MEMBER',
    });

    expect(
      extractOhMiContestTerm(
        'DETROIT PUBLIC SCHOOLS COMMUNITY DISTRICT BOARD MEMBER 6 YEAR TERMS (2) POSITIONS FILES IN WAYNE COUNTY',
      ),
    ).toEqual({
      kind: 'full',
      years: 6,
      startDate: null,
      endDate: null,
      positions: 2,
      singleSeatByTermQualifier: false,
      strippedTitle: 'DETROIT PUBLIC SCHOOLS COMMUNITY DISTRICT BOARD MEMBER',
    });

    expect(
      extractOhMiContestTerm('CITY OF ANN ARBOR MAYOR TWO-YEAR UNEXPIRED TERM TO FILL VACANCY'),
    ).toEqual({
      kind: 'short',
      years: 2,
      startDate: null,
      endDate: null,
      positions: null,
      singleSeatByTermQualifier: true,
      strippedTitle: 'CITY OF ANN ARBOR MAYOR',
    });
  });

  it('refuses ballot measures, invalid dates, and bare office titles without term words', () => {
    expect(extractOhMiContestTerm('City Tax Levy for a 5 year term')).toBeNull();
    expect(extractOhMiContestTerm('School District Operating Millage 10 Year Renewal')).toBeNull();
    expect(extractOhMiContestTerm('Proposal 24-1 Bond Issue 20 Year Term')).toBeNull();
    expect(extractOhMiContestTerm('State Issue 1 Constitutional Amendment')).toBeNull();
    expect(extractOhMiContestTerm('MAYOR')).toBeNull();
    expect(extractOhMiContestTerm('')).toBeNull();
    // Invalid calendar date (Feb 30) is ignored rather than emitting a bogus ISO date.
    expect(extractOhMiContestTerm('Council Member Full Term Commencing 2/30/2026')).toEqual({
      kind: 'full',
      years: null,
      startDate: null,
      endDate: null,
      positions: null,
      singleSeatByTermQualifier: true,
      strippedTitle: 'Council Member',
    });
  });

  it('strips stacked OH and MI term and position qualifiers cleanly', () => {
    expect(
      stripOhMiTermQualifiers(
        'Judge of Probate Court Non-Incumbent Position 6 Year Term (1) Position',
      ),
    ).toBe('Judge of Probate Court');
    expect(stripOhMiTermQualifiers('Mayor - City of Toledo (Vote for 1)')).toBe(
      'Mayor - City of Toledo',
    );
  });

  it('handles Ohio bare dates, UNEX, UT, UTE without space, broken date spaces, and misspellings', () => {
    expect(
      extractOhMiContestTerm('WATERVILLE TOWNSHIP TRUSTEE (01/01/26)', {
        electionDate: '2025-11-04',
      }),
    ).toMatchObject({
      kind: 'full',
      startDate: '2026-01-01',
      endDate: null,
    });
    expect(extractOhMiContestTerm('SYLVANIA CITY COUNCIL UNEX (12-31-2027)')).toMatchObject({
      kind: 'short',
      endDate: '2027-12-31',
    });
    expect(
      extractOhMiContestTerm('For Member of Board of Education - Elida (UT 12-31-25)'),
    ).toMatchObject({
      kind: 'short',
      endDate: '2025-12-31',
    });
    expect(
      extractOhMiContestTerm(
        'Member of Council - City of Powell (Unexpired term ending 12-31- 2025)',
      ),
    ).toMatchObject({
      kind: 'short',
      endDate: '2025-12-31',
    });
    expect(
      extractOhMiContestTerm('Member of Board of Edu.,(Unepired Term 12-31-25), Anthony Wayne LSD'),
    ).toMatchObject({
      kind: 'short',
      endDate: '2025-12-31',
    });
    expect(extractOhMiContestTerm('Township Fiscal Officer UTE03/31/2028')).toMatchObject({
      kind: 'short',
      endDate: '2028-03-31',
    });
    expect(
      extractOhMiContestTerm('President of Council 12-31-25 Salem City', {
        electionDate: '2023-11-07',
      }),
    ).toMatchObject({
      kind: 'short',
      endDate: '2025-12-31',
    });
  });
});
