import { describe, expect, it } from 'vitest';
import {
  NY_SCHOOL_NOTICES_KEY,
  NY_SCHOOL_NOTICES_WINDOW,
  SOURCE_IDS,
  buildNySchoolVoteColumnQueries,
  deriveNyBoardSizeFromAnnualNotices,
  extractNySchoolVoteNotice,
  isExpiringMemberActiveOn,
} from './ny-school-notices.ts';

describe('New York school & library trustee notices (DN-94)', () => {
  it('builds April 1 to May 15 Column queries for both school boards and library trustees', () => {
    expect(SOURCE_IDS).toEqual(['ny-school-notices']);
    expect(NY_SCHOOL_NOTICES_KEY).toBe('ny-school-notices');
    expect(NY_SCHOOL_NOTICES_WINDOW).toEqual({
      startMonth: 4,
      startDay: 1,
      endMonth: 5,
      endDay: 15,
    });

    const queries = buildNySchoolVoteColumnQueries(2026);
    expect(queries).toHaveLength(3);
    expect(queries.map((q) => [q.words, q.boardKind, q.fromDate, q.toDate])).toEqual([
      ['annual school', 'school_board', '2026-04-01', '2026-05-15'],
      ['board of education', 'school_board', '2026-04-01', '2026-05-15'],
      ['library trustee', 'library_board', '2026-04-01', '2026-05-15'],
    ]);
    expect(queries.map((q) => [q.stateCode, q.stateName])).toEqual([
      ['NY', 'New York'],
      ['NY', 'New York'],
      ['NY', 'New York'],
    ]);
    expect(() => buildNySchoolVoteColumnQueries(1995)).toThrow();
  });

  it('extracts school board seats up, full term length, expiring incumbents ending June 30, and strips PII', () => {
    const noticeText = `
      NOTICE OF ANNUAL SCHOOL DISTRICT PUBLIC HEARING, BUDGET VOTE AND ELECTION
      Bethlehem Central School District, Albany County, New York.
      PLEASE TAKE NOTICE that the Annual Election will be held on May 19, 2026
      for the purpose of electing three (3) members of the Board of Education for
      a full term of three (3) years commencing July 1, 2026, to fill the vacancies
      caused by the expiration of the terms of Alex Mercer, Jordan Vance, and Morgan Ellis.
      In addition, voters will fill one (1) seat for a 1-year unexpired term.
      Nominating petitions must be filed with the District Clerk Casey Lin at
      100 Oak St, Delmar, NY, clerk@example.invalid or (555) 111-2222 no later than April 20, 2026.
    `;

    const parsed = extractNySchoolVoteNotice({
      title: 'Annual School Budget Vote and Board Election',
      text: noticeText,
      publishedOn: '2026-04-08',
      sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
    });

    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({
      districtName: 'Bethlehem Central School District',
      boardKind: 'school_board',
      county: 'Albany County',
      electionYear: 2026,
      electionDate: '2026-05-19',
      seatsUpForFullTerm: 3,
      unexpiredSeatsUp: 1,
      termYears: 3,
      filingDeadline: '2026-04-20',
    });

    expect(parsed?.piiTokensStripped).toBeGreaterThanOrEqual(3);
    expect(parsed?.expiringMembers).toEqual([
      {
        name: 'Alex Mercer',
        termEnd: '2026-06-30',
        role: 'expiring_incumbent',
        seatsNewHolder: false,
        boardKind: 'school_board',
      },
      {
        name: 'Jordan Vance',
        termEnd: '2026-06-30',
        role: 'expiring_incumbent',
        seatsNewHolder: false,
        boardKind: 'school_board',
      },
      {
        name: 'Morgan Ellis',
        termEnd: '2026-06-30',
        role: 'expiring_incumbent',
        seatsNewHolder: false,
        boardKind: 'school_board',
      },
    ]);

    // District Clerk is never mistakenly extracted as an expiring board member.
    expect(parsed?.expiringMembers.some((m) => m.name === 'Casey Lin')).toBe(false);

    // Expiring incumbents are active on June 30, NEVER seated after June 30.
    const firstMember = parsed?.expiringMembers[0];
    expect(firstMember).toBeDefined();
    if (firstMember !== undefined) {
      expect(isExpiringMemberActiveOn(firstMember, '2026-06-30')).toBe(true);
      expect(isExpiringMemberActiveOn(firstMember, '2026-07-01')).toBe(false);
    }
  });

  it('extracts school-district public library trustee notices (DN-94 library trustee addition)', () => {
    const noticeText = `
      LEGAL NOTICE — LIBRARY BUDGET VOTE AND TRUSTEE ELECTION
      Ossining Public Library, Westchester County, New York.
      Notice is hereby given that on May 19, 2026 qualified voters will elect
      two (2) trustees of the Ossining Public Library for a full term of three (3) years
      commencing July 1, 2026, for the seats currently held by Samir Patel and Elena Novak.
      Petitions must be filed by April 20, 2026 at PO Box 412 or (555) 333-4444.
    `;

    const parsed = extractNySchoolVoteNotice({
      title: 'Public Library Trustee Election Notice',
      text: noticeText,
      publishedOn: '2026-04-05',
      sourceUrl: 'https://api.column.us/v1/column/default/search/public-notices',
    });

    expect(parsed).toMatchObject({
      districtName: 'Ossining Public Library',
      boardKind: 'library_board',
      county: 'Westchester County',
      electionYear: 2026,
      electionDate: '2026-05-19',
      seatsUpForFullTerm: 2,
      unexpiredSeatsUp: 0,
      termYears: 3,
      filingDeadline: '2026-04-20',
    });
    expect(parsed?.piiTokensStripped).toBeGreaterThanOrEqual(2);
    expect(parsed?.expiringMembers).toEqual([
      {
        name: 'Samir Patel',
        termEnd: '2026-06-30',
        role: 'expiring_incumbent',
        seatsNewHolder: false,
        boardKind: 'library_board',
      },
      {
        name: 'Elena Novak',
        termEnd: '2026-06-30',
        role: 'expiring_incumbent',
        seatsNewHolder: false,
        boardKind: 'library_board',
      },
    ]);
  });

  it('rejects non-election notices such as bid invitations', () => {
    const bidNotice = `
      NOTICE TO BIDDERS — Lake Placid Central School District
      Sealed bids for roof replacement will be opened on May 19, 2026.
    `;
    expect(
      extractNySchoolVoteNotice({
        title: 'Notice to Bidders',
        text: bidNotice,
        publishedOn: '2026-04-10',
      }),
    ).toBeNull();
  });

  it('derives NY school board sizes strictly from 3 consecutive years (3-year terms) or 5 consecutive years (5-year terms)', () => {
    // Verified 3-year rolling sums from ny-school-notices.csv:
    // Lake Placid CSD (census:117819): 2 + 2 + 3 = 7
    expect(
      deriveNyBoardSizeFromAnnualNotices([
        {
          unitKey: 'census:117819',
          districtName: 'Lake Placid Central School District',
          boardKind: 'school_board',
          electionYear: 2024,
          seatsUpForFullTerm: 2,
          termYears: 3,
        },
        {
          unitKey: 'census:117819',
          districtName: 'Lake Placid Central School District',
          boardKind: 'school_board',
          electionYear: 2025,
          seatsUpForFullTerm: 2,
          termYears: 3,
        },
        {
          unitKey: 'census:117819',
          districtName: 'Lake Placid Central School District',
          boardKind: 'school_board',
          electionYear: 2026,
          seatsUpForFullTerm: 3,
          termYears: 3,
        },
      ]),
    ).toEqual({
      unitKey: 'census:117819',
      districtName: 'Lake Placid Central School District',
      boardKind: 'school_board',
      seats: 7,
      termYears: 3,
      years: [2024, 2025, 2026],
      seatsByYear: { '2024': 2, '2025': 2, '2026': 3 },
      formula: '2+2+3=7',
    });

    // Sullivan West CSD (census:196262): 3 + 3 + 3 = 9
    expect(
      deriveNyBoardSizeFromAnnualNotices([
        {
          unitKey: 'census:196262',
          districtName: 'Sullivan West Central School District',
          boardKind: 'school_board',
          electionYear: 2024,
          seatsUpForFullTerm: 3,
          termYears: 3,
        },
        {
          unitKey: 'census:196262',
          districtName: 'Sullivan West Central School District',
          boardKind: 'school_board',
          electionYear: 2025,
          seatsUpForFullTerm: 3,
          termYears: 3,
        },
        {
          unitKey: 'census:196262',
          districtName: 'Sullivan West Central School District',
          boardKind: 'school_board',
          electionYear: 2026,
          seatsUpForFullTerm: 3,
          termYears: 3,
        },
      ])?.seats,
    ).toBe(9);

    // Whitesboro CSD (census:117869): 3 + 2 + 2 = 7
    expect(
      deriveNyBoardSizeFromAnnualNotices([
        {
          unitKey: 'census:117869',
          districtName: 'Whitesboro Central School District',
          boardKind: 'school_board',
          electionYear: 2024,
          seatsUpForFullTerm: 3,
          termYears: 3,
        },
        {
          unitKey: 'census:117869',
          districtName: 'Whitesboro Central School District',
          boardKind: 'school_board',
          electionYear: 2025,
          seatsUpForFullTerm: 2,
          termYears: 3,
        },
        {
          unitKey: 'census:117869',
          districtName: 'Whitesboro Central School District',
          boardKind: 'school_board',
          electionYear: 2026,
          seatsUpForFullTerm: 2,
          termYears: 3,
        },
      ])?.seats,
    ).toBe(7);

    // 5-year term board with full 5 consecutive years: 1+2+1+2+1 = 7
    expect(
      deriveNyBoardSizeFromAnnualNotices(
        [
          [2022, 1],
          [2023, 2],
          [2024, 1],
          [2025, 2],
          [2026, 1],
        ].map(([yr, seats]) => ({
          districtName: 'Northport Central School District',
          boardKind: 'school_board' as const,
          electionYear: yr ?? 2026,
          seatsUpForFullTerm: seats ?? 1,
          termYears: 5,
        })),
      ),
    ).toMatchObject({
      seats: 7,
      termYears: 5,
      formula: '1+2+1+2+1=7',
    });

    // 5-year term board with ONLY 3 years (Hermon-DeKalb pattern) MUST return null.
    expect(
      deriveNyBoardSizeFromAnnualNotices([
        {
          unitKey: 'census:181622',
          districtName: 'Hermon-DeKalb Central School District',
          boardKind: 'school_board',
          electionYear: 2024,
          seatsUpForFullTerm: 2,
          termYears: 5,
        },
        {
          unitKey: 'census:181622',
          districtName: 'Hermon-DeKalb Central School District',
          boardKind: 'school_board',
          electionYear: 2025,
          seatsUpForFullTerm: 2,
          termYears: 5,
        },
        {
          unitKey: 'census:181622',
          districtName: 'Hermon-DeKalb Central School District',
          boardKind: 'school_board',
          electionYear: 2026,
          seatsUpForFullTerm: 1,
          termYears: 5,
        },
      ]),
    ).toBeNull();

    // Non-consecutive years (missing 2025) MUST return null.
    expect(
      deriveNyBoardSizeFromAnnualNotices([
        {
          districtName: 'Gap Central School District',
          boardKind: 'school_board',
          electionYear: 2023,
          seatsUpForFullTerm: 2,
          termYears: 3,
        },
        {
          districtName: 'Gap Central School District',
          boardKind: 'school_board',
          electionYear: 2024,
          seatsUpForFullTerm: 2,
          termYears: 3,
        },
        {
          districtName: 'Gap Central School District',
          boardKind: 'school_board',
          electionYear: 2026,
          seatsUpForFullTerm: 3,
          termYears: 3,
        },
      ]),
    ).toBeNull();

    // Out-of-bounds school board sum (4 + 4 + 4 = 12 > 9) MUST return null.
    expect(
      deriveNyBoardSizeFromAnnualNotices([
        {
          districtName: 'Oversize Central School District',
          boardKind: 'school_board',
          electionYear: 2024,
          seatsUpForFullTerm: 4,
          termYears: 3,
        },
        {
          districtName: 'Oversize Central School District',
          boardKind: 'school_board',
          electionYear: 2025,
          seatsUpForFullTerm: 4,
          termYears: 3,
        },
        {
          districtName: 'Oversize Central School District',
          boardKind: 'school_board',
          electionYear: 2026,
          seatsUpForFullTerm: 4,
          termYears: 3,
        },
      ]),
    ).toBeNull();
  });
});
