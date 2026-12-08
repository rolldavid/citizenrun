// The November 5, 2024 general election and the close of the general election qualifying period,
// by which the supervisors' nominating petitions are due (Ga. Comp. R. & Regs.
// 600-9-1-.04(2)(d)(i)), from the Secretary of State's 2024 election calendar as Decatur County
// publishes it on its own host. Decatur County lies in the Flint River district.
import type { RulesFixture } from '../../../types.ts';
import { FLINT_RIVER_DECATUR } from './offices.ts';

const CONTEST = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: 'Decatur County, Georgia: 2024 Georgia State Elections Calendar (Secretary of State)',
    url: 'https://www.decaturcountyga.gov/wp-content/uploads/2023/12/2024-Georgia-State-Elections-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: '2e70903e499a48016612013ebf7d79319a083f71bfa3a3fe5263521f1a8a7f05',
  },
  contests: [
    {
      id: 'ga-2024-contests-flintRiverDecatur',
      office: FLINT_RIVER_DECATUR,
      year: 2024,
      expect: [CONTEST],
      quote: 'November 5, 2024 ELECTION DAY DATE OF GENERAL ELECTION',
    },
  ],
  cases: [
    {
      id: 'ga-2024-swcd-flintRiverDecatur-petition',
      office: FLINT_RIVER_DECATUR,
      contest: CONTEST,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-03-08',
          closesTime: '12:00',
          petitionDue: '2024-03-08',
        },
      ],
      quote:
        'March 8, 2024 12:00 noon LAST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL',
    },
  ],
};
