// The 2026 general election from the Greenlee County 2026 Election Dates: the nomination petition
// other than by primary, filed in the primary's window (A.R.S. 16-341(C)), and the write-in
// nomination paper's last day (16-312(B)).
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2026 } from './calendars.ts';
import { EXECUTIVE_YEAR_FILERS } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const WINDOW = 'Candidate Nomination Petitions & Papers February 23, 2026 – March 23, 2026';
const WRITE_IN = 'Nomination Papers for Write-In Candidates June 8, 2026 - September 4, 2026';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2026,
  contests: [],
  cases: EXECUTIVE_YEAR_FILERS.flatMap(([name, office]) => [
    {
      id: `az-2026-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2026-02-23', closesOn: '2026-03-23' }],
      quote: WINDOW,
    } as const,
    {
      id: `az-2026-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-09-04' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
