// The municipal elections Shelby County's election commission held with the regular November
// election of 2026, on its key dates: the election of November 3 for Bartlett, Collierville,
// Germantown and Millington. The qualifying deadline it prints is not a case: the part does not
// compute it, because its section was not read in an official text.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Shelby County Election Commission: Key Dates, November 3, 2026',
    url: 'https://electionsshelbytn.gov/wp-content/uploads/2026/03/Nov-3-2026-Key-Dates-3.3.26.pdf',
    retrievedOn: '2026-12-04',
    sha256: '8ba7a62230f90c4a176790c8e5fdd2dbccf68cc784ee4f1494207eb93a0424fe',
  },
  contests: municipalContests(
    2026,
    '2026-11-03',
    ['bartlettMayor', 'bartlettAldermen', 'collierville', 'germantown', 'millington'],
    'General Election & Municipal Elections Tuesday, November 3, 2026',
  ),
  cases: [],
};
