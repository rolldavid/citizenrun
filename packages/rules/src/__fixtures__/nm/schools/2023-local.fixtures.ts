// The November 7, 2023 regular local election, at which the local school boards are elected: the
// Secretary of State's 2023 Regular Local Election Candidate Guide (a Wayback Machine copy of its
// own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { LOVINGTON_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'New Mexico Secretary of State, 2023 Regular Local Election Candidate Guide, Version 1.0, published August 22, 2023 (web.archive.org capture 20240725135543)',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2023/08/2023-Regular-Local-Election-Candidate-Guide.pdf',
    retrievedOn: '2026-12-07',
    sha256: '707ca2aa4878aa4b97cec4b8fb187874ef67f5e406371c376cddde0add6740c6',
  },
  contests: [
    {
      id: 'nm-2023-local-school-board',
      office: LOVINGTON_BOARD,
      year: 2023,
      expect: [{ date: '2023-11-07', kind: 'general', party: null }],
      quote:
        'November 7, 2023: ELECTION DAY A Regular Local Election shall be held on the first (1st) Tuesday after the first (1st) Monday in November of each odd-numbered year.',
    },
  ],
  cases: [
    {
      id: 'nm-2023-local-lovingtonBoardOfEducation',
      office: LOVINGTON_BOARD,
      contest: { date: '2023-11-07', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2023-08-29',
          closesOn: '2023-08-29',
          closesTime: '17:00',
          withdrawalDeadline: '2023-09-05',
        },
        { track: 'write_in', opensOn: '2023-09-05', closesOn: '2023-09-05', closesTime: '17:00' },
      ],
      quote:
        'August 29, 2023: CANDIDATE FILING DAY A candidate for a position that will be filled at a local election shall file a declaration of candidacy with the proper filing officer (County Clerk’s Office, in the county where the candidate is registered to vote) during the period commencing at 9:00 a.m. on the seventieth (70) day before the date of the local election and ending at 5:00 p.m. on the same day. … September 5, 2023: WRITE-IN CANDIDATE FILING DAY A person desiring to be a write-in candidate for an office shall file with the proper filing officer a declaration of candidacy. The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third (63) day preceding the date of the election. … September 5, 2023: LAST DAY TO WITHDRAW A candidate seeking to withdraw from a local election shall withdraw no later than the sixty-third (63) day before that election',
    },
  ],
};
