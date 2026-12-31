import { describe, expect, it } from 'vitest';
import { FilingFormatError } from '../../types.ts';
import {
  MO_STL_PRIMARY_DATE,
  MO_STL_WARD_3_SLUG,
  parseStLouisPrimaryFilings,
  parseStLouisSchoolFilings,
} from './parse.ts';

describe('City of St. Louis 2027 primary and school board filing parsers', () => {
  it('parses Ward 3 unexpired-term March 2, 2027 primary filings and tolerates 1-point star drift', () => {
    const result = parseStLouisPrimaryFilings(
      [
        {
          officeHeading: 'PRESIDENT OF THE BOARD OF ALDERMEN',
          candidateName: 'Arthur Bennett',
          filedOn: '12/08/2026',
          starMarkerX: 53,
          starMarkerChar: '*',
        },
        {
          officeHeading: 'ALDERPERSON WARD 3 (TO FILL UNEXPIRED TERM)',
          candidateName: 'Beatrice Coleman',
          filedOn: '12/08/2026',
          starMarkerX: 54,
          starMarkerChar: '*',
        },
        {
          officeHeading: 'ALDERPERSON WARD 3 (TO FILL UNEXPIRED TERM)',
          candidateName: 'Caleb Foster',
          filedOn: '12/10/2026',
          starMarkerX: 53,
          starMarkerChar: '*',
        },
        {
          officeHeading: 'ALDERPERSON WARD 6',
          candidateName: 'Diana Morales',
          filedOn: '12/28/2026',
          starMarkerX: 54,
          starMarkerChar: '*',
        },
      ],
      { headerDate: '2026-12-28' },
    );

    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(4);
    expect(result.unexpiredPrimaryCount).toBe(2);
    expect(result.dateConflicts).toEqual([]);

    const ward3 = result.rows.filter((r) => r.officeHint === MO_STL_WARD_3_SLUG);
    expect(ward3).toHaveLength(2);
    expect(
      ward3.map((r) => [r.row.name, r.row.election_date, r.row.status, r.electionKind]),
    ).toEqual([
      ['Beatrice Coleman', MO_STL_PRIMARY_DATE, 'filed', 'primary'],
      ['Caleb Foster', MO_STL_PRIMARY_DATE, 'filed', 'primary'],
    ]);

    // Unexpected star x-coordinate throws FilingFormatError.
    expect(() =>
      parseStLouisPrimaryFilings([
        {
          officeHeading: 'ALDERPERSON WARD 3 (TO FILL UNEXPIRED TERM)',
          candidateName: 'Beatrice Coleman',
          filedOn: '12/08/2026',
          starMarkerX: 90,
          starMarkerChar: '*',
        },
      ]),
    ).toThrow(FilingFormatError);
  });

  it('flags St. Louis school filing dated Dec 28 under a Dec 24 header and holds citywide title off subdistricts', () => {
    const result = parseStLouisSchoolFilings(
      [
        {
          officeHeading: 'ST. LOUIS PUBLIC SCHOOLS BOARD OF EDUCATION',
          candidateName: 'Evelyn Grant',
          filedOn: '12/22/2026',
        },
        {
          officeHeading: 'ST. LOUIS PUBLIC SCHOOLS BOARD OF EDUCATION',
          candidateName: 'Franklin Hayes',
          filedOn: '12/28/2026',
        },
      ],
      { headerDate: '2026-12-24' },
    );

    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(2);
    expect(result.heldCitywideCount).toBe(2);
    expect(result.rows.every((r) => r.officeHint === null)).toBe(true);
    expect(result.dateConflicts).toEqual([
      {
        candidateName: 'Franklin Hayes',
        filedOn: '2026-12-28',
        headerDate: '2026-12-24',
      },
    ]);
  });
});
