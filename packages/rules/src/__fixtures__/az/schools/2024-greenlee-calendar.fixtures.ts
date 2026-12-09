// Greenlee County's 2024 Election Dates: the nomination paper window before the July 30 primary
// (Laws 2024, ch. 1, § 20) and the write-in deadlines of the primary and the November 5 general,
// at which the county's superintendent of schools was elected. The calendar opens the window on
// Saturday, March 2, the 150th day as it falls; the newer calendar opens it on the Monday after
// (D-962), so only the window's last day is this year's case.
import type { RulesFixture } from '../../../types.ts';
import { COUNTY_SUPERINTENDENT } from './offices.ts';

const WINDOW = 'Candidate Nomination Petitions & Papers March 2, 2024 – April 1, 2024';
const PRIMARY = { date: '2024-07-30', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County Elections, 2024 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2024-Election-Dates.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'e29c842789ee5e85e1b8aa69e3457cd3d4f126da1a1f454bb849481e736d1ad9',
  },
  contests: [],
  cases: [
    {
      id: 'az-2024-county-superintendent-primary',
      office: COUNTY_SUPERINTENDENT,
      contest: PRIMARY,
      expect: [
        { track: 'party_primary', closesOn: '2024-04-01', closesTime: '17:00' },
        { track: 'write_in', closesOn: '2024-06-20' },
      ],
      quote: `${WINDOW} … Last Day to File Nomination Papers for Write-In Candidates June 20, 2024 … PRIMARY ELECTION DAY July 30, 2024`,
    },
    {
      id: 'az-2024-county-superintendent-general',
      office: COUNTY_SUPERINTENDENT,
      contest: GENERAL,
      expect: [
        { track: 'independent', closesOn: '2024-04-01', closesTime: '17:00' },
        { track: 'write_in', closesOn: '2024-09-26' },
      ],
      quote: `${WINDOW} … Last Day to File Nomination Papers for Write-In Candidates September 26, 2024 … GENERAL ELECTION DAY November 5, 2024`,
    },
  ],
};
