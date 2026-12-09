// The Secretary of State's 2023 Regular City Election and City Runoff Election Candidate's Calendar,
// as the Poweshiek County Auditor publishes it: filing from Monday, August 28 to 5 p.m. on Thursday,
// September 21, and withdrawal by 5 p.m. on Tuesday, September 26, for the November 7 election.
import type { RulesFixture } from '../../../types.ts';
import { petitionCases, regularContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title:
      'Poweshiek County Auditor: 2023 Regular City Election and City Runoff Election Candidate’s Calendar (Iowa Secretary of State, revised 5/2023)',
    url: 'https://poweshiekcounty.iowa.gov/files/city_election_candidates_calendar_2023_53608.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'f99405ce995706b40bda28830806c584c788aadf0b31e23650cced9fbd4c6f35',
  },
  contests: regularContests(
    'ia-2023-muni-regular',
    2023,
    '2023-11-07',
    'Tuesday, November 7 Regular City Election Day Polls are open from 7 a.m. until 8 p.m.',
  ),
  cases: petitionCases(
    'ia-2023-muni-petition',
    '2023-11-07',
    {
      opensOn: '2023-08-28',
      closesOn: '2023-09-21',
      closesTime: '17:00',
      withdrawalDeadline: '2023-09-26',
    },
    'Monday, August 28 Regular City Election Candidate Filing Begins First day to file nomination papers with the county auditor or designated city clerk. §376.4(1)(a) Thursday, September 21 5:00 p.m. Regular City Election Candidate Filing Deadline Last day to file nomination papers with the county auditor or designated city clerk. Deadline is 5 p.m. §376.4(1)(a) Tuesday, September 26 5:00 p.m. Regular City Election Candidate Withdrawal Deadline Last day for candidates to withdraw by filing a written request with the county auditor or designated city clerk. Deadline is 5 p.m.',
  ),
};
