// The regular municipal election of 2020 in the City of Phenix City's notice of election: the
// election of August 25, its runoff of October 6, and qualifying from July 7 to July 21.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, qualifyingCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title: 'City of Phenix City, Notice of Election of Councilmembers of the City of Phenix City, Alabama (2020)',
    url: 'https://phenixcityal.gov/?p=19721',
    retrievedOn: '2026-12-10',
    sha256: '66fe701ea6592db04466458fb8582a3e3ff422d248de9a0a5ccd6460be30bea4',
  },
  contests: municipalContests(
    2020,
    { election: '2020-08-25', runoff: '2020-10-06' },
    ['mayor', 'council', 'phenixDistrict'],
    'Notice is hereby given that on Tuesday, August 25, 2020, an election … If necessary, a runoff election will be held on Tuesday, October 6, 2020.',
  ),
  cases: qualifyingCases(
    2020,
    { election: '2020-08-25', opens: '2020-07-07', closes: '2020-07-21' },
    ['mayor', 'council', 'phenixDistrict'],
    'Notice is hereby given that on Tuesday, August 25, 2020, an election … beginning July 7, 2020 through the close of business on July 21, 2020.',
  ),
};
