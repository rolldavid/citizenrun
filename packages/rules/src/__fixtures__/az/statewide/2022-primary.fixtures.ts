// The 2022 primary from the Greenlee County 2022 Election Dates: the nomination paper and petition
// window (A.R.S. 16-311(A), 16-314(A)) and the write-in nomination paper's last day (16-312(B)).
// The 150th day before the 2 August primary, Saturday 5 March, is printed as Monday 7 March.
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2022 } from './calendars.ts';
import { EXECUTIVE_YEAR_FILERS } from './offices.ts';

const PRIMARY = { date: '2022-08-02', kind: 'primary', party: 'republican' } as const;
const WINDOW = 'Candidate Nomination Petitions & Papers March 7, 2022 – April 4, 2022';
const WRITE_IN = 'Last Day to File Nomination Papers for Write-In Candidates June 23, 2022';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2022,
  contests: [],
  cases: EXECUTIVE_YEAR_FILERS.flatMap(([name, office]) => [
    {
      id: `az-2022-primary-${name}-window`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2022-03-07', closesOn: '2022-04-04' }],
      quote: WINDOW,
    } as const,
    {
      id: `az-2022-primary-${name}-write-in`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2022-06-23' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
