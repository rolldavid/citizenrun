// The Secretary of State's County, City, and District Candidate Manual (Rev. 01/2024), as Columbia
// County's elections office publishes it: no regular district election in 2024, and the district
// filing window of the 20 May 2025 regular district election.
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_BOARD } from './offices.ts';

const ELECTION = { date: '2025-05-20', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State, County, City, and District Candidate Manual (Rev. 01/2024), published by Columbia County',
    url: 'https://www.columbiacountyor.gov/media/Election/Manuals/CANDIDATEcounty-city-district-candidates_1-2024.pdf',
    retrievedOn: '2026-12-09',
    sha256: '77a03b582c7d41ba65b08aaa15374ae748726659cb4448066c694808d75dd57a',
  },
  contests: [
    {
      id: 'or-2024-school-no-regular-district-election',
      office: COLLEGE_BOARD,
      year: 2024,
      expect: [],
      quote: 'Regular district elections are generally held in May of odd numbered years.',
    },
    {
      id: 'or-2025-school-regular-district-election',
      office: COLLEGE_BOARD,
      year: 2025,
      expect: [ELECTION],
      quote: '2025 Local Elections Calendar Last day for March 11 May 20 August 26 November 4',
    },
  ],
  cases: [
    {
      id: 'or-2025-school-district-filing',
      office: COLLEGE_BOARD,
      contest: ELECTION,
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2025-02-08',
          closesOn: '2025-03-20',
          closesTime: '17:00',
          withdrawalDeadline: '2025-03-20',
        },
      ],
      quote:
        'not later than 5:00:00 pm of the day the document or fee is due. Primary Election General Election Regularly Scheduled District Election First Day to File February 1, 2024 July 18, 2024 February 8, 2025 Last Day to File March 12, 2024 August 27, 2024 March 20, 2025 Last Day to Withdraw March 12, 2024 August 27, 2024 March 20, 2025',
    },
  ],
};
