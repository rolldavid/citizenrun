// The municipal elections Shelby County's election commission held with the regular November
// election of 2022, on its key dates: the election of November 8 for Bartlett, Collierville,
// Germantown and Millington. The qualifying deadline it prints is not a case: the part does not
// compute it, because its section was not read in an official text.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Shelby County Election Commission: November 2022 Dates and Offices',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2025/09/November-2022-Dates-and-Offices-Updated_6.pdf',
    retrievedOn: '2026-12-04',
    sha256: '5aaed7bba949e2c1a07a76dc84f1183bd834b2aa910d69c8bc3511b1833aef2d',
  },
  contests: municipalContests(
    2022,
    '2022-11-08',
    ['bartlettMayor', 'bartlettAldermen', 'collierville', 'germantown', 'millington'],
    'General Election & Municipal Elections Tuesday, November 8, 2022',
  ),
  cases: [],
};
