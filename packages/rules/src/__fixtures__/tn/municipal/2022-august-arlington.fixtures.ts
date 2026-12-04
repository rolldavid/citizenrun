// The Town of Arlington's municipal election held with the regular August election of 2022, on the
// Shelby County Election Commission's key dates: the election of August 4 and the qualifying
// deadline of April 7 at noon, with the withdrawal deadline of April 14.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, petitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title:
      'Shelby County Election Commission: Key Dates and Offices to be Elected, August 2022 Election, with Arlington',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2025/09/Key-Dates-and-Offices-to-be-Elected-August-2022-Election-with-Arlington-and-Revised-Senate-Date_0.pdf',
    retrievedOn: '2026-12-04',
    sha256: '220a062bcb81ee46fc38bb804790dfa393db6564c39e8164a2c2ad3566ff5263',
  },
  contests: municipalContests(
    2022,
    '2022-08-04',
    ['arlingtonAldermen'],
    'Election Day Thursday, August 4, 2022',
  ),
  cases: petitionCases(
    2022,
    { election: '2022-08-04', deadline: '2022-04-07', withdrawal: '2022-04-14' },
    ['arlingtonAldermen'],
    'Qualifying Deadline Thursday, April 7, 2022 12:00 Noon** for all except State Senate Qualifying Deadline— TN Senate Thursday, May 5, 2022 12:00 Noon Withdrawal Deadline Thursday, April 14, 2022',
  ),
};
