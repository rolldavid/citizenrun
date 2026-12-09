// The Secretary of State's 2024 State Election Comprehensive Calendar, as the Decatur County Board
// of Elections publishes it: the nonpartisan election held with the general primary of 21 May 2024,
// its runoff of 18 June, and the qualifying week of 4 to 8 March.
import type { RulesFixture } from '../../../types.ts';
import { FULTON_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: '2024 State Election Comprehensive Calendar (Decatur County Board of Elections)',
    url: 'https://www.decaturcountyga.gov/wp-content/uploads/2023/12/2024-Georgia-State-Elections-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: '2e70903e499a48016612013ebf7d79319a083f71bfa3a3fe5263521f1a8a7f05',
  },
  contests: [
    {
      id: 'ga-2024-nonpartisan-fultonBoardOfEducation-contests',
      office: FULTON_BOARD,
      year: 2024,
      expect: [
        { date: '2024-05-21', kind: 'general', party: null },
        { date: '2024-06-18', kind: 'general_runoff', party: null },
      ],
      quote:
        'General Primary / Nonpartisan Election May 21, 2024 April 29 – May 17 04/22/2024 General Primary / Nonpartisan Runoff June 18, 2024',
    },
  ],
  cases: [
    {
      id: 'ga-2024-nonpartisan-fultonBoardOfEducation',
      office: FULTON_BOARD,
      contest: { date: '2024-05-21', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2024-03-04', closesOn: '2024-03-08', closesTime: '12:00' },
      ],
      quote:
        'March 4, 2024 9:00 am FIRST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL … March 8, 2024 12:00 noon LAST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL',
    },
  ],
};
