// The 2024 nonpartisan election, as Decatur County publishes the Secretary of State's 2024 Election Calendar (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { STATE_COURT_FULTON, SUPREME } from './offices.ts';

const ELECTION = 'General Primary / Nonpartisan Election May 21, 2024';
const RUNOFF = 'General Primary / Nonpartisan Runoff June 18, 2024';
const OPENS =
  'March 4, 2024 9:00 am FIRST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL';
const CLOSES =
  'March 8, 2024 12:00 noon LAST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL';

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: 'Decatur County, Georgia: Office of the Secretary of State, 2024 Election Calendar',
    url: 'https://www.decaturcountyga.gov/wp-content/uploads/2023/12/2024-Georgia-State-Elections-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: '2e70903e499a48016612013ebf7d79319a083f71bfa3a3fe5263521f1a8a7f05',
  },
  contests: [
    {
      id: 'ga-2024-supreme-contests',
      office: SUPREME,
      year: 2024,
      expect: [
        { date: '2024-05-21', kind: 'general', party: null },
        { date: '2024-06-18', kind: 'general_runoff', party: null },
      ],
      quote: `${ELECTION} … ${RUNOFF}`,
    },
  ],
  cases: [
    {
      id: 'ga-2024-nonpartisan-state-court',
      office: STATE_COURT_FULTON,
      contest: { date: '2024-05-21', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2024-03-04', closesOn: '2024-03-08', closesTime: '12:00' },
      ],
      quote: `${OPENS} … ${CLOSES} … ${ELECTION}`,
    },
  ],
};
