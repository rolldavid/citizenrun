// The general municipal election of 2021 on the Secretary of State's 2021 calendar as DeKalb
// County published it (an archived copy of the county's own page, D-955): the election of
// November 2 and its runoff of November 30, and the municipal qualifying period of August 16 to 20.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, qualifyingCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title:
      'DeKalb County, 2021 State Elections & Voter Registration Calendar (web.archive.org capture 20260212224742)',
    url: 'https://www.dekalbcountyga.gov/sites/default/files/users/user2778/2021_State_Calendar_(Short).pdf',
    retrievedOn: '2026-12-08',
    sha256: 'b4593ecdc0a6fa1e2567e15d727cea5fb667d0b22c3879dc9c349212407f8d3c',
  },
  contests: municipalContests(
    2021,
    { election: '2021-11-02', runoff: '2021-11-30' },
    ['atlantaMayor', 'atlantaCouncil', 'governingBody'],
    'General Election/Special Election Date October 4, 2021 November 2, 2021 General Election/Special Election Runoff Date October 4, 2021 November 30, 2021',
  ),
  cases: qualifyingCases(
    2021,
    { election: '2021-11-02', opens: '2021-08-16', closes: '2021-08-20' },
    ['atlantaMayor', 'atlantaCouncil', 'governingBody'],
    'August 16th – 20th Municipal Qualifying Period - No less than three days and no more than five days.',
  ),
};
