// The 2022 general election from the Greenlee County 2022 Election Dates: the nomination petition
// other than by primary, filed in the primary's window (A.R.S. 16-341(C)), and the write-in
// nomination paper's last day (16-312(B)).
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2022 } from './calendars.ts';
import { EXECUTIVE_YEAR_FILERS } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const WINDOW = 'Candidate Nomination Petitions & Papers March 7, 2022 – April 4, 2022';
const WRITE_IN = 'Last Day to File Nomination Papers for Write-In Candidates September 29, 2022';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2022,
  contests: [],
  cases: EXECUTIVE_YEAR_FILERS.flatMap(([name, office]) => [
    {
      id: `az-2022-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2022-03-07', closesOn: '2022-04-04' }],
      quote: WINDOW,
    } as const,
    {
      id: `az-2022-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-09-29' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
