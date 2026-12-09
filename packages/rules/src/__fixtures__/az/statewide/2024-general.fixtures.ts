// The 2024 general election from the Greenlee County 2024 Election Dates: the last day of the
// nomination petition other than by primary (A.R.S. 16-341(C)) and the write-in nomination paper's
// last day (16-312(B)).
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2024 } from './calendars.ts';
import { OTHER_YEAR_FILERS } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const WINDOW = 'Candidate Nomination Petitions & Papers March 2, 2024 – April 1, 2024';
const WRITE_IN = 'Last Day to File Nomination Papers for Write-In Candidates September 26, 2024';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2024,
  contests: [],
  cases: OTHER_YEAR_FILERS.flatMap(([name, office]) => [
    {
      id: `az-2024-general-${name}-independent-closes`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2024-04-01' }],
      quote: WINDOW,
    } as const,
    {
      id: `az-2024-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-09-26' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
