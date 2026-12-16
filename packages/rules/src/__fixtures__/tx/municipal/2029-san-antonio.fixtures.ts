// The City of San Antonio's next general election, 6 November 2029, from the City Clerk's candidate
// page; the page names it as the next one, so the city's offices have no general in 2027.
import type { RulesFixture } from '../../../types.ts';
import { generals } from './offices.ts';

const NEXT = 'The Next General Election will be held November 6, 2029.';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title: 'City of San Antonio, Office of the City Clerk, Candidate Information',
    url: 'https://www.sa.gov/Directory/Departments/OCC/Government/Elections-Campaign-Finance/Candidate',
    retrievedOn: '2026-12-09',
    sha256: 'e6c732f035e16ec9d39d80e7f35e4c7e62742e47fd8640318ee9d4ec23cd8918',
  },
  contests: [
    ...generals(2027, null, ['sanAntonioMayor', 'sanAntonioCouncilDistrict'], NEXT),
    ...generals(2029, '2029-11-06', ['sanAntonioMayor', 'sanAntonioCouncilDistrict'], NEXT),
  ],
  cases: [],
};
