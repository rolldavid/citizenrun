import { describe, expect, it } from 'vitest';
import { hasTermWord, parseContestTerm } from './contest-term.ts';

describe('parseContestTerm', () => {
  it('parses multi-state full-term lengths, commencing dates, and FTC abbreviations', () => {
    expect(parseContestTerm('County Commissioner FTC 1-1-2027')).toEqual({
      kind: 'full',
      years: null,
      start: '2027-01-01',
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Judge of Court of Common Pleas FTC 1-2-27')).toEqual({
      kind: 'full',
      years: null,
      start: '2027-01-02',
      end: null,
      endYear: null,
    });
    expect(
      parseContestTerm('County Commissioner - Adams County Term Commencing 01/02/2025'),
    ).toEqual({
      kind: 'full',
      years: null,
      start: '2025-01-02',
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Board Member Vicksburg Community Schools 6 Year Term')).toEqual({
      kind: 'full',
      years: 6,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('3RD DISTRICT STATE SENATOR 4 YEAR TERM (1) POSITION')).toEqual({
      kind: 'full',
      years: 4,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('TOWNSHIP TRUSTEE 4-YEAR TERM')).toEqual({
      kind: 'full',
      years: 4,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Councilmember (3 Year Term) for White Plains')).toEqual({
      kind: 'full',
      years: 3,
      start: null,
      end: null,
      endYear: null,
    });
    expect(
      parseContestTerm('Keller Independent School District Trustee, Place 4 - Three-Year Term'),
    ).toEqual({
      kind: 'full',
      years: 3,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Canutillo ISD Bd of Trustees at Large, 2 Year')).toEqual({
      kind: 'full',
      years: 2,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Mayor - City of Phoenix 4YR')).toEqual({
      kind: 'full',
      years: 4,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('County Commissioner District 1 - 2 Year Term - Republican')).toEqual({
      kind: 'full',
      years: 2,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Council Member 2-Year Term')).toEqual({
      kind: 'full',
      years: 2,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('City Mayor 4 Year Term')).toEqual({
      kind: 'full',
      years: 4,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('City Councilor, Position 3 (2 year term)')).toEqual({
      kind: 'full',
      years: 2,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('State School Board District 7 (2-Year Term)')).toEqual({
      kind: 'full',
      years: 2,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Selectboard - 3 Year Term (Vote for 2)')).toEqual({
      kind: 'full',
      years: 3,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('FOR LIBRARY TRUSTEE TO SERVE A FULL 6-YEAR TERM')).toEqual({
      kind: 'full',
      years: 6,
      start: null,
      end: null,
      endYear: null,
    });
  });

  it('parses short, unexpired, partial, vacancy, UTE, TFV, and Term Ending titles across states', () => {
    expect(parseContestTerm('New Lebanon Council UTE 12-31-2029')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2029-12-31',
      endYear: 2029,
    });
    expect(parseContestTerm('County Treasurer (UTE 9-2-2029)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2029-09-02',
      endYear: 2029,
    });
    expect(parseContestTerm('U.S. Senator Unexpired Term Ending 01/03/2029')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2029-01-03',
      endYear: 2029,
    });
    expect(
      parseContestTerm('Rockford Public Schools Board Member Partial Term Ending 12/31/2028'),
    ).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2028-12-31',
      endYear: 2028,
    });
    expect(
      parseContestTerm('Board Member Walled Lake Consolidated Schools Term Ending 12/31/2028'),
    ).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2028-12-31',
      endYear: 2028,
    });
    expect(parseContestTerm('Richland Township Clerk Partial Term 12/01/2028')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2028-12-01',
      endYear: 2028,
    });
    expect(parseContestTerm('Albee Township Clerk Partial Term')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('COUNTY BOARD MEMBER DISTRICT TWO 2 YEAR UNEXPIRED TERM')).toEqual({
      kind: 'short',
      years: 2,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Annsville Town Supervisor, 1-Year Term (To Fill a Vacancy)')).toEqual({
      kind: 'short',
      years: 1,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Esopus Councilperson-Unexpired Term')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Councilmember (Unexp.) for Somers')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Council Member (TFV) for Cornwall')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(
      parseContestTerm('City of Forest Hill City Council, Council Member Place 2 (Unexpired Term)'),
    ).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Justice, Supreme Court, Pl 2 Unexp')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('JUSTICE, 1ST COURT OF APPEALS DISTRICT, PLACE 4 - UNEXPI')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Special Election for City Clerk (Aldrich)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('WAYNE COUNTY BOARD OF COMMISSIONERS AT-LARGE (UNEXPIRED)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(
      parseContestTerm('Sacramento Suburban Water District Director, Division 1 - Short Term'),
    ).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('CITY OF SAN DIEGO COUNCILMEMBER DISTRICT 3 SHORT TERM')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('First Selectman Partial Term')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Board of Assessment Appeals To Fill Vacancy')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Des Moines School Director District 2 To Fill a Vacancy')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('SCHOOL BOARD MEMBER - JCPS - 5 (unexpired term)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Sheriff (Unexpired Term)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('DISTRICT COURT JUDGE DISTRICT 20, DEPT 2 UNEXPIRED')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('County Commissioner Unexpired 2-Year Term')).toEqual({
      kind: 'short',
      years: 2,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Village of Brady Board of Trustees - Unexpired 2-Year Term')).toEqual({
      kind: 'short',
      years: 2,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('FOR COUNTY SHERIFF (UNEXPIRED TERM)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('State Senate, District 20 (Unexpired Term)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Sheriff Unexpired Term')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('CIRCUIT COURT JUDGE - UNEXPIRED - DISTRICT 7')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
  });

  it('handles Ohio shorthand, broken date spaces, misspellings, bare dates, year-only, and named months', () => {
    expect(
      parseContestTerm('WATERVILLE TOWNSHIP TRUSTEE (01/01/26)', { electionDate: '2025-11-04' }),
    ).toEqual({
      kind: 'full',
      years: null,
      start: '2026-01-01',
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('SYLVANIA CITY COUNCIL UNEX (12-31-2027)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2027-12-31',
      endYear: 2027,
    });
    expect(parseContestTerm('For Member of Board of Education - Elida (UT 12-31-25)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2025-12-31',
      endYear: 2025,
    });
    expect(parseContestTerm('Bradner Village Mayor (Unexpired Term 12-31-2027)')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2027-12-31',
      endYear: 2027,
    });
    expect(
      parseContestTerm('Member of Council - City of Powell (Unexpired term ending 12-31- 2025)'),
    ).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2025-12-31',
      endYear: 2025,
    });
    expect(
      parseContestTerm('Member of Board of Edu.,(Unepired Term 12-31-25), Anthony Wayne LSD'),
    ).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2025-12-31',
      endYear: 2025,
    });
    expect(
      parseContestTerm('President of Council 12-31-25 Salem City', { electionDate: '2023-11-07' }),
    ).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2025-12-31',
      endYear: 2025,
    });
    expect(parseContestTerm('Township Fiscal Officer UTE03/31/2028')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2028-03-31',
      endYear: 2028,
    });
    expect(parseContestTerm('Minerva Village Mayor UTE')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('City Council District 4 - Term Ending 2028')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: null,
      endYear: 2028,
    });
    expect(parseContestTerm('School Board Member Term Ending December 31, 2028')).toEqual({
      kind: 'short',
      years: null,
      start: null,
      end: '2028-12-31',
      endYear: 2028,
    });
    expect(parseContestTerm('County Commissioner Full Term Commencing Jan. 2, 2027')).toEqual({
      kind: 'full',
      years: null,
      start: '2027-01-02',
      end: null,
      endYear: null,
    });
  });

  it('accepts Tax Collector, Bond County, and Levy County while refusing measures and non-term labels', () => {
    expect(
      parseContestTerm('DEM - Tax Collector - Fixture Twp (4 Year Term) (Vote for 1)'),
    ).toEqual({
      kind: 'full',
      years: 4,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Tax Collector Fixture (2 Year Term)')).toEqual({
      kind: 'full',
      years: 2,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Bond County Board Member 4-Year Term')).toEqual({
      kind: 'full',
      years: 4,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Levy County Commissioner District 1 - 4 Year Term')).toEqual({
      kind: 'full',
      years: 4,
      start: null,
      end: null,
      endYear: null,
    });

    // Non-term cycle label (Indiana) and plain titles without term words.
    expect(parseContestTerm('Msd Of Wayne Township School Board Midterm Cycle')).toBeNull();
    expect(parseContestTerm('MAYOR')).toBeNull();
    expect(parseContestTerm('Arlington Village Mayor')).toBeNull();
    expect(parseContestTerm('Salt Lake City Mayor, UT')).toBeNull();
    expect(parseContestTerm('')).toBeNull();

    // Ballot measures, millages, tax levies, and bonds.
    expect(parseContestTerm('2.07 Mills Ext. & Reded. - PJ - 10 Yrs.')).toBeNull();
    expect(parseContestTerm('Tax Levy Renewal 5 Years')).toBeNull();
    expect(parseContestTerm('City Tax Levy for a 5 year term')).toBeNull();
    expect(parseContestTerm('School District Operating Millage 10 Year Renewal')).toBeNull();
    expect(parseContestTerm('Proposal 24-1 Bond Issue 20 Year Term')).toBeNull();
    expect(parseContestTerm('State Issue 1 Constitutional Amendment')).toBeNull();

    // Invalid calendar date does not produce a bogus ISO date; out-of-range year returns null.
    expect(parseContestTerm('Council Member Full Term Commencing 2/30/2026')).toEqual({
      kind: 'full',
      years: null,
      start: null,
      end: null,
      endYear: null,
    });
    expect(parseContestTerm('Historical Board 25-Year Term')).toBeNull();
  });

  it('flags titles carrying a term word for diagnostics without matching ballot measures', () => {
    expect(hasTermWord('City Council Unexpired Term')).toBe(true);
    expect(hasTermWord('County Commissioner FTC 1/1/2027')).toBe(true);
    expect(hasTermWord('Tax Levy Renewal 5 Years')).toBe(false);
    expect(hasTermWord('MAYOR')).toBe(false);
  });
});
