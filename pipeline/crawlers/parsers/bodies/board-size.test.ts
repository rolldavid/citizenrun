import { describe, expect, it } from 'vitest';
import {
  boardSelectionBasis,
  extractBoardSizeHits,
  extractCourtSizeHits,
  extractNumberedSeats,
  isForeignSchoolCommitteeHeading,
  readBoardSizeFromPages,
  sliceTextForSchoolDistrict,
} from './board-size.ts';

describe('board size extraction from page text', () => {
  it('reads explicit totals and head-plus-seat breakdowns', () => {
    const sevenMember = readBoardSizeFromPages({
      kind: 'city',
      state: 'OH',
      best: {
        url: 'https://www.fixture.example.gov/council',
        title: 'City Council',
        main: 'Fixtureville is governed by a seven-member City Council elected at large.',
      },
    });
    expect(sevenMember.size).toBe(7);
    expect(sevenMember.head).toBe('tot');

    const breakdown = readBoardSizeFromPages({
      kind: 'city',
      state: 'OH',
      best: {
        url: 'https://www.fixture.example.gov/council',
        title: 'City Council',
        main: 'The City Council consists of six council members and a mayor elected to four-year terms.',
      },
    });
    expect(breakdown.size).toBe(6);
    expect(breakdown.head).toBe('excl');

    const mayorFirst = readBoardSizeFromPages({
      kind: 'city',
      state: 'MI',
      best: {
        url: 'https://www.fixture.example.gov/council',
        title: 'City Council',
        main: 'The governing body consists of a Mayor and five Council Members.',
      },
    });
    expect(mayorFirst.size).toBe(5);
    expect(mayorFirst.head).toBe('excl');
  });

  it('returns null when statements on the page disagree', () => {
    const conflict = readBoardSizeFromPages({
      kind: 'city',
      state: 'OH',
      best: {
        url: 'https://www.fixture.example.gov/council',
        title: 'City Council',
        main: 'The City Council is a five-member body.\nThe City Council consists of seven members.',
      },
    });
    expect(conflict.size).toBeNull();
    expect(conflict.why).toBe('conflict');
  });

  it('guards against historical past-year statements such as 1858 to 1972', () => {
    const countyHistory = readBoardSizeFromPages({
      kind: 'county',
      state: 'WI',
      best: {
        url: 'https://www.fixturecounty.example.gov/board',
        title: 'County Board History',
        main: 'From 1858 to 1972 the county board had 30 members representing each town and ward.',
      },
    });
    expect(countyHistory.size).toBeNull();
    expect(countyHistory.hits).toEqual([]);

    const olderSpan = readBoardSizeFromPages({
      kind: 'city',
      state: 'IL',
      best: {
        url: 'https://www.fixture.example.gov/about',
        title: 'History of City Council',
        main: 'Between 1910 and 1965 the council consisted of 12 aldermen.',
      },
    });
    expect(olderSpan.size).toBeNull();

    const pastTenseYear = readBoardSizeFromPages({
      kind: 'county',
      state: 'NY',
      best: {
        url: 'https://www.fixturecounty.example.gov/board',
        title: 'Board of Supervisors',
        main: 'In 1924 the Board of Supervisors had 22 supervisors.',
      },
    });
    expect(pastTenseYear.size).toBeNull();

    // Historical sentence followed by a current sentence reads only the current size.
    const historyThenCurrent = readBoardSizeFromPages({
      kind: 'county',
      state: 'WI',
      best: {
        url: 'https://www.fixturecounty.example.gov/board',
        title: 'County Board of Supervisors',
        main: 'From 1858 to 1972 the county board had 30 members. Today the County Board consists of 15 supervisors.',
      },
    });
    expect(historyThenCurrent.size).toBe(15);
  });

  it('rejects quorum, ranges, and subcommittee statements', () => {
    expect(
      extractBoardSizeHits(
        'city',
        'A quorum of the City Council consists of four members present.',
      ),
    ).toEqual([]);
    expect(
      extractBoardSizeHits('city', 'The City Council may consist of between 5 and 9 members.'),
    ).toEqual([]);
    expect(
      extractBoardSizeHits('city', 'The Planning Commission consists of seven members.'),
    ).toEqual([]);
  });

  it('falls back to side pages when the roster page is silent and reads consecutive numbered seats', () => {
    const fromSide = readBoardSizeFromPages({
      kind: 'school_district',
      state: 'TX',
      best: {
        url: 'https://www.fixtureisd.example.org/board',
        title: 'Board of Trustees',
        main: 'Meet our Board of Trustees below.',
      },
      sides: [
        {
          url: 'https://www.fixtureisd.example.org/about',
          title: 'About the Board',
          main: 'Fixture ISD is governed by a seven-member Board of Trustees.',
        },
      ],
    });
    expect(fromSide.size).toBe(7);
    expect(fromSide.role).toBe('side');

    const numbered = extractNumberedSeats(
      'school_district',
      'Place 1: Jordan Mercer\nPlace 2: Avery Vance\nPlace 3: Casey Quinn\nPlace 4: Morgan Reyes\nPlace 5: Taylor Brooks',
      'TX',
    );
    expect(numbered?.label).toBe('place');
    expect(numbered?.count).toBe(5);

    const withAtLarge = extractNumberedSeats(
      'city',
      'District 1: Jordan Mercer\nDistrict 2: Avery Vance\nDistrict 3: Casey Quinn\nAt-Large: Morgan Reyes',
      'TX',
    );
    expect(withAtLarge).toBeNull();
  });

  it('distinguishes elected and appointed board selection statements', () => {
    const appointed = boardSelectionBasis(
      'special_district',
      'The five members of the Board of Commissioners are appointed by the County Commissioners Court.',
    );
    expect(appointed.appointed.length).toBe(1);
    expect(appointed.elected.length).toBe(0);

    const elected = boardSelectionBasis(
      'special_district',
      'The District is governed by a five-member Board of Directors locally elected to four-year terms.',
    );
    expect(elected.appointed.length).toBe(0);
    expect(elected.elected.length).toBe(1);

    const schoolManagers = boardSelectionBasis(
      'school_district',
      'The district is currently governed by an appointed Board of Managers.',
    );
    expect(schoolManagers.appointed.length).toBe(1);
  });

  it('cuts shared regional school committee pages at a second district and reads court judge counts', () => {
    expect(
      isForeignSchoolCommitteeHeading(
        'Summit Ridge Regional School Committee',
        'Ridge Trail Regional School District',
      ),
    ).toBe(true);
    expect(
      isForeignSchoolCommitteeHeading(
        'Ridge Trail Regional School Committee',
        'Ridge Trail Regional School District',
      ),
    ).toBe(false);

    const sharedText = [
      '# Ridge Trail Regional School Committee',
      'The Ridge Trail Regional School Committee consists of 16 representatives, two from each of the eight member towns.',
      '## Summit Ridge Regional School Committee',
      'The Summit Ridge Regional School Committee consists of 6 representatives.',
    ].join('\n');
    expect(
      sliceTextForSchoolDistrict(sharedText, 'Ridge Trail Regional School District'),
    ).not.toContain('Summit Ridge');

    const regionalSize = readBoardSizeFromPages({
      kind: 'school_district',
      state: 'MA',
      unitName: 'Ridge Trail Regional School District',
      best: {
        url: 'https://www.ridgetrailsd.example.org/school-committees',
        title: 'School Committees',
        main: sharedText,
      },
    });
    expect(regionalSize.size).toBe(16);

    const courtSize = readBoardSizeFromPages({
      kind: 'county',
      state: 'GA',
      court: true,
      best: {
        url: 'https://www.pinecrestga.example.gov/821/State-Court',
        title: 'State Court',
        main: 'The State Court of Pinecrest County consists of two judges elected to four-year terms.',
      },
    });
    expect(courtSize.size).toBe(2);

    expect(extractCourtSizeHits('From 1920 to 1955 the State Court had four judges.')).toEqual([]);
    expect(extractCourtSizeHits('The Supreme Court consists of nine justices and judges.')).toEqual(
      [],
    );
  });
});
