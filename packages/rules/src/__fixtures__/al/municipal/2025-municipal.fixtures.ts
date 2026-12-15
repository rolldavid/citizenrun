// The regular municipal election of 2025 in the City of Phenix City's notice of election: the
// election of August 26, its runoff of September 23, and qualifying from June 10 to June 24.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, qualifyingCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title: 'City of Phenix City, Notice of Election of Councilmembers of the City of Phenix City, Alabama (2025)',
    url: 'https://phenixcityal.gov/?p=30413',
    retrievedOn: '2026-12-10',
    sha256: 'd4d52d4f453b3805bb5ef4177f447f1b2b5fb6ddc12f584ea9eb0ca22b54d5a4',
  },
  contests: municipalContests(
    2025,
    { election: '2025-08-26', runoff: '2025-09-23' },
    ['mayor', 'council', 'phenixDistrict'],
    'Notice is hereby given that on Tuesday, August 26, 2025, an election … If necessary, a run-off election will be held on September 23, 2025.',
  ),
  cases: qualifyingCases(
    2025,
    { election: '2025-08-26', opens: '2025-06-10', closes: '2025-06-24' },
    ['mayor', 'council', 'phenixDistrict'],
    'Notice is hereby given that on Tuesday, August 26, 2025, an election … beginning June 10, 2025, through close of business June 24, 2025.',
  ),
};
