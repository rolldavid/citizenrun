// The 2024 filing window of the partisan offices, superior court judges and justices of the peace
// among them, as Mohave County Elections' Election Dates page published it on the county's own host,
// read from the Wayback Machine's capture of 16 October 2024 (D-955: the page now shows 2026).
import type { RulesFixture } from '../../../types.ts';
import { MOHAVE_JUSTICE, MOHAVE_SUPERIOR_JUDGE } from './offices.ts';

const WINDOW =
  'All 2024 Candidate Nomination Petitions, Nomination Paper, and Financial Disclosure Statements must be filed together at the Mohave County Elections Office on the following dates, to wit: Primary Election (Partisan offices): March 4, 2024 - April 1, 2024';

const PRIMARY = { date: '2024-07-30', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title:
      'Mohave County Elections, Election Dates (2024), capture of 2024-10-16: https://web.archive.org/web/20241016033235/https://www.mohave.gov/departments/elections/election-dates/',
    url: 'https://www.mohave.gov/departments/elections/election-dates/',
    retrievedOn: '2026-12-08',
    sha256: 'fb4aa737a1e8acd60bc5d450752265a4fd335409e82defead4d454a2db6cf92c',
  },
  contests: [],
  cases: [
    {
      id: 'az-2024-primary-superior',
      office: MOHAVE_SUPERIOR_JUDGE,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2024-03-04', closesOn: '2024-04-01' }],
      quote: WINDOW,
    },
    {
      id: 'az-2024-primary-justice',
      office: MOHAVE_JUSTICE,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2024-03-04', closesOn: '2024-04-01' }],
      quote: WINDOW,
    },
    {
      id: 'az-2024-general-superior-independent',
      office: MOHAVE_SUPERIOR_JUDGE,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2024-03-04', closesOn: '2024-04-01' }],
      quote: WINDOW,
    },
    {
      id: 'az-2024-general-justice-independent',
      office: MOHAVE_JUSTICE,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2024-03-04', closesOn: '2024-04-01' }],
      quote: WINDOW,
    },
  ],
};
