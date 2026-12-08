// The November 2, 2021 regular local election, at which the local school boards are elected: the
// Secretary of State's 2021 Regular Local Election Candidate Guide (its important dates).
import type { RulesFixture } from '../../../types.ts';
import { LOVINGTON_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'New Mexico Secretary of State, Bureau of Elections, 2021 Regular Local Election Candidate Guide, Version 2.0, published August 4, 2021',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2021/08/2021_RLE-Canddate_Guide.pdf',
    retrievedOn: '2026-12-07',
    sha256: '336a2aca863a9132a695c8faf7b5ef96c724f5579e200d8105e8c168988ab37e',
  },
  contests: [
    {
      id: 'nm-2021-local-school-board',
      office: LOVINGTON_BOARD,
      year: 2021,
      expect: [{ date: '2021-11-02', kind: 'general', party: null }],
      quote:
        'November 2, 2021: ELECTION DAY A Regular Local Election shall be held on the first (1) Tuesday after the first (1) Monday in November of each odd-numbered year.',
    },
  ],
  cases: [
    {
      id: 'nm-2021-local-lovingtonBoardOfEducation',
      office: LOVINGTON_BOARD,
      contest: { date: '2021-11-02', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2021-08-24',
          closesOn: '2021-08-24',
          closesTime: '17:00',
          withdrawalDeadline: '2021-08-31',
        },
        { track: 'write_in', opensOn: '2021-08-31', closesOn: '2021-08-31', closesTime: '17:00' },
      ],
      quote:
        'August 24, 2021: CANDIDATE FILING DAY A candidate for a position that will be filled at a local election shall file a declaration of candidacy with the proper filing officer (County Clerk’s Office) during the period commencing at 9:00 a.m. on the seventieth (70) day before the date of the local election and ending at 5:00 p.m. on the same day. … August 31, 2021: A person desiring to be a write-in candidate for an office shall file with the proper filing officer a declaration of candidacy. The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third (63) day preceding the date of the election. … August 31, 2021: A candidate seeking to withdraw from a local election shall withdraw no later than the sixty-third (63) day before that election',
    },
  ],
};
