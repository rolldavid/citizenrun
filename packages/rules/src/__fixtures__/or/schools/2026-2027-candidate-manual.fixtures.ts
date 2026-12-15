// The Secretary of State's County, City, and District Candidate Manual (Rev. 11/2025): no regular
// district election in 2026, and the district filing window of the 18 May 2027 regular district
// election, with the earlier deadline of an elected incumbent (ORS 260.034).
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_BOARD } from './offices.ts';

const ELECTION = { date: '2027-05-18', kind: 'general', party: null } as const;

const WINDOW_QUOTE =
  'not later than 5:00:00 pm on the applicable filing deadline. Primary Election General Election Regularly Scheduled District Election First Day to File January 29 July 16 February 6, 2027 Last Day for Candidates to File (other than Elected Incumbents) March 10, 2026 August 25, 2026 March 18, 2027 Last Day for Elected Incumbent Candidates to File March 3, 2026 August 18, 2026 March 11, 2027 Last Day to Withdraw March 10, 2026 August 25, 2026 March 18, 2027';

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title: 'Oregon Secretary of State, County, City, and District Candidate Manual (Rev. 11/2025)',
    url: 'https://sos.oregon.gov/elections/Documents/county-city-district-candidates.pdf',
    retrievedOn: '2026-12-09',
    sha256: '657d55c7e3e33f12ab0683eab4f9cd08ef3632040bc8cfa21ffbccbb6b8b458a',
  },
  contests: [
    {
      id: 'or-2026-school-no-regular-district-election',
      office: COLLEGE_BOARD,
      year: 2026,
      expect: [],
      quote: 'Regular district elections are generally held in May of odd numbered years.',
    },
    {
      id: 'or-2027-school-regular-district-election',
      office: COLLEGE_BOARD,
      year: 2027,
      expect: [ELECTION],
      quote: '2027 Local Elections Calendar Last day for March 9 May 18 August 24 November 2',
    },
  ],
  cases: [
    {
      id: 'or-2027-school-district-filing',
      office: COLLEGE_BOARD,
      contest: ELECTION,
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2027-02-06',
          closesOn: '2027-03-18',
          closesTime: '17:00',
          withdrawalDeadline: '2027-03-18',
        },
      ],
      quote: WINDOW_QUOTE,
    },
    {
      id: 'or-2027-school-incumbent-filing',
      office: COLLEGE_BOARD,
      contest: ELECTION,
      expect: [
        {
          track: 'incumbent',
          opensOn: '2027-02-06',
          closesOn: '2027-03-11',
          closesTime: '17:00',
          withdrawalDeadline: '2027-03-18',
        },
      ],
      quote: WINDOW_QUOTE,
    },
  ],
};
