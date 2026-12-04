// The municipal elections Shelby County's election commission held with the regular November
// election of 2024, on its key dates: the election of November 5 for the aldermen of Bartlett,
// Collierville, Germantown and Millington. The qualifying deadline it prints is not a case: the
// part does not compute it, because its section was not read in an official text.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Shelby County Election Commission: Key Dates, November 5, 2024',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2025/09/Nov-2024-Key-Dates-Logo-letterhead-rev-4.1.24.pdf',
    retrievedOn: '2026-12-04',
    sha256: '695c489b2c40441a1bb916554de34d7bd1d8346553173be37b25e647dc280640',
  },
  contests: municipalContests(
    2024,
    '2024-11-05',
    ['bartlettAldermen', 'collierville', 'germantown', 'millington'],
    'General Election & Municipal Elections Tuesday, November 5, 2024',
  ),
  cases: [],
};
