// The 2026 nonpartisan election, as Decatur County publishes the Secretary of State's 2026 Election Calendar and Highlights (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SUPERIOR_ATLANTA, SUPREME } from './offices.ts';

const ELECTIONS =
  'General Primary Election/Nonpartisan Election 05/19/2026 04/27/26 – 05/15/26 04/20/2026 General Primary Election/Nonpartisan Runoff 06/16/2026';
const QUALIFYING =
  'March 2, 2026 – 9AM through March 6, 2026 – 12PM CANDIDATE QUALIFYING WEEK/PERIOD FOR MAY PRIMARY AND NOVEMBER GENERAL';

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: 'Decatur County, Georgia: Office of the Secretary of State, 2026 Election Calendar and Highlights',
    url: 'https://www.decaturcountyga.gov/wp-content/uploads/2025/12/2026-Elections-Calendar_0.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'c5b550110fa655f83e72df61898735914668a5b6ac285ec4caf93af1606aaac3',
  },
  contests: [
    {
      id: 'ga-2026-supreme-contests',
      office: SUPREME,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'general', party: null },
        { date: '2026-06-16', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ga-2026-nonpartisan-superior',
      office: SUPERIOR_ATLANTA,
      contest: { date: '2026-05-19', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-03-02', closesOn: '2026-03-06', closesTime: '12:00' },
      ],
      quote: `${QUALIFYING} … ${ELECTIONS}`,
    },
  ],
};
