// The November 4, 2025 regular local election, at which the local school boards and the community
// college boards are elected: the Secretary of State's 2025 Regular Local Election Candidate Guide.
import type { RulesFixture } from '../../../types.ts';
import { LOVINGTON_BOARD, SAN_JUAN_COLLEGE_BOARD } from './offices.ts';

const FILING_QUOTE =
  'August 26, 2025: CANDIDATE FILING DAY A candidate for a position that will be filled at a local election shall file a declaration of candidacy with the proper filing officer (County Clerk’s Office, in the county where the candidate is registered to vote) between the hours of 9:00 a.m. and 5:00 p.m., on the seventieth (70) day before the date of the local election. … September 2, 2025: WRITE-IN CANDIDATE FILING DAY A person desiring to be a write-in candidate for an office shall file with the proper filing officer a declaration of candidacy. The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third (63) day preceding the date of the election. … September 2, 2025: LAST DAY TO WITHDRAW A candidate seeking to withdraw from a local election shall withdraw no later than the sixty-third (63) day before that election';

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'New Mexico Secretary of State, 2025 Regular Local Election Candidate Guide, Version 1.0, published August 1, 2025',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2025/08/2025-Regular-Local-Election-Candidate-Guide.pdf',
    retrievedOn: '2026-12-07',
    sha256: '6171458844e1099b982cbce356c5acb6d0b079b41411b6cd8de3e3818f04b954',
  },
  contests: [
    {
      id: 'nm-2025-local-school-board',
      office: LOVINGTON_BOARD,
      year: 2025,
      expect: [{ date: '2025-11-04', kind: 'general', party: null }],
      quote:
        'November 4, 2025: ELECTION DAY A Regular Local Election shall be held on the first (1st) Tuesday after the first (1st) Monday in November of each odd-numbered year.',
    },
    {
      id: 'nm-2025-local-college-board',
      office: SAN_JUAN_COLLEGE_BOARD,
      year: 2025,
      expect: [{ date: '2025-11-04', kind: 'general', party: null }],
      quote:
        'November 4, 2025: ELECTION DAY A Regular Local Election shall be held on the first (1st) Tuesday after the first (1st) Monday in November of each odd-numbered year. … School Board District and College Board District candidates',
    },
  ],
  cases: [
    {
      id: 'nm-2025-local-lovingtonBoardOfEducation',
      office: LOVINGTON_BOARD,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2025-08-26',
          closesOn: '2025-08-26',
          closesTime: '17:00',
          withdrawalDeadline: '2025-09-02',
        },
        { track: 'write_in', opensOn: '2025-09-02', closesOn: '2025-09-02', closesTime: '17:00' },
      ],
      quote: FILING_QUOTE,
    },
    {
      id: 'nm-2025-local-sanJuanCollegeBoard',
      office: SAN_JUAN_COLLEGE_BOARD,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2025-08-26',
          closesOn: '2025-08-26',
          closesTime: '17:00',
          withdrawalDeadline: '2025-09-02',
        },
        { track: 'write_in', opensOn: '2025-09-02', closesOn: '2025-09-02', closesTime: '17:00' },
      ],
      quote: FILING_QUOTE,
    },
  ],
};
