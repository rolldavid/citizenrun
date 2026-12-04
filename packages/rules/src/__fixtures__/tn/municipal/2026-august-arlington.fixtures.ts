// The Town of Arlington's municipal election held with the regular August election of 2026, on the
// Shelby County Election Commission's key dates: the election of August 6 and the qualifying
// deadline of March 10 at noon, the second Tuesday in March, with the withdrawal deadline of
// March 17 (the sheet prints both weekdays as Thursday; the dates are what is compared).
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, petitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Shelby County Election Commission: Key Dates and Offices to be Elected, August 6, 2026',
    url: 'https://electionsshelbytn.gov/wp-content/uploads/2025/12/Key-Dates-and-Offices-to-be-Elected-August-2026-11.13.25-inter.pdf',
    retrievedOn: '2026-12-04',
    sha256: '56558054c55d16cd91f33523750df8698f0d3f01fb1b96ddc32da59ff672ed06',
  },
  contests: municipalContests(
    2026,
    '2026-08-06',
    ['arlingtonAldermen'],
    'Election Day Thursday, August 6, 2026',
  ),
  cases: petitionCases(
    2026,
    { election: '2026-08-06', deadline: '2026-03-10', withdrawal: '2026-03-17' },
    ['arlingtonAldermen'],
    'Qualifying Deadline Thursday, March 10, 2026 12:00 Noon Withdrawal Deadline Thursday, March 17, 2026 12:00 Noon',
  ),
};
