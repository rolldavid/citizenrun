// The general municipal election of 2023 on the Secretary of State's 2023 abbreviated calendar as
// the Decatur County Board of Elections and Registration published it: the election of November 7
// and its runoff of December 5, and the municipal qualifying period of August 21 to 25.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, qualifyingCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: 'Decatur County, Georgia Secretary of State 2023 Scheduled Elections, Abbreviated Calendar',
    url: 'https://www.decaturcountyga.gov/wp-content/uploads/2023/06/2023-State-Elections-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: '14e61f9a4fcbc53176295c732fb986340a9de3fd62fc69750f91e454e97b5bca',
  },
  contests: municipalContests(
    2023,
    { election: '2023-11-07', runoff: '2023-12-05' },
    ['governingBody'],
    'General Election/Special Election to Fill a Vacancy & Propose a Question November 7, 2023 October 10, 2023* General Election/Special Election Runoff December 5, 2023',
  ),
  cases: qualifyingCases(
    2023,
    { election: '2023-11-07', opens: '2023-08-21', closes: '2023-08-25' },
    ['governingBody'],
    'August 21, 2023 through August 25, 2023 MUNICIPAL OFFICE CANDIDATE QUALIFYING PERIOD',
  ),
};
