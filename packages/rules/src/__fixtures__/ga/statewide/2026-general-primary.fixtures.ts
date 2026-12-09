import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import {
  BIENNIAL_OFFICES,
  EXECUTIVE_OFFICES,
  GOVERNOR,
  PSC_3,
  PSC_5,
  SENATOR,
  US_SENATOR,
  cases,
  cycle,
} from './offices.ts';

// The Secretary of State's 2026 Election Calendar and Highlights, as the Fayette County elections
// office publishes it: the year's elections table and the qualifying week for party candidates.
const QUOTE_DATES =
  'General Primary Election/Nonpartisan Election 05/19/2026 04/20/2026 General Primary Election/Nonpartisan Runoff 06/16/2026 04/20/2026 *05/18/2026 General Election/Special Election 11/03/2026 10/05/2026 General Election/Special Election Runoff 12/01/2026 10/05/2026';
const QUOTE_QUALIFYING =
  'March 2, 2026 – 9AM through March 6, 2026 – 12PM CANDIDATE QUALIFYING WEEK/PERIOD FOR MAY PRIMARY AND NOVEMBER GENERAL The qualifying period for a candidate to file and qualify to appear on the ballot. O.C.G.A. § 21-2-132(d)';
const OFFICES: readonly (readonly [string, Office])[] = [
  ...EXECUTIVE_OFFICES,
  ['psc-3', PSC_3],
  ['psc-5', PSC_5],
  ...BIENNIAL_OFFICES,
  ['us-senate', US_SENATOR],
];
const YEAR = cycle('2026-05-19', '2026-06-16', '2026-11-03', '2026-12-01');

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: '2026 Election Calendar and Highlights',
    url: 'https://fayettecountyga.gov/Documents/Departments/Elections/2026%20Elections%20Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'bddaafbe18e7dd6f8420e371af9870dcf8dddad7469b6def6d705a06c1b77b17',
  },
  contests: [
    { id: 'ga-2026-governor-contests', office: GOVERNOR, year: 2026, expect: YEAR, quote: QUOTE_DATES },
    { id: 'ga-2026-psc-3-contests', office: PSC_3, year: 2026, expect: YEAR, quote: QUOTE_DATES },
    { id: 'ga-2026-psc-5-contests', office: PSC_5, year: 2026, expect: YEAR, quote: QUOTE_DATES },
    { id: 'ga-2026-senate-contests', office: SENATOR, year: 2026, expect: YEAR, quote: QUOTE_DATES },
  ],
  cases: cases(
    2026,
    { date: '2026-05-19', kind: 'primary', party: 'democratic' },
    OFFICES,
    'primary',
    { track: 'party_primary', opensOn: '2026-03-02', closesOn: '2026-03-06', closesTime: '12:00' },
    QUOTE_QUALIFYING,
  ),
};
