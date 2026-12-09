// The 2026 primary from the Greenlee County 2026 Election Dates: the nomination paper and petition
// window (A.R.S. 16-311(A), 16-314(A)) and the write-in nomination paper's last day (16-312(B)).
// The 150th day before the 21 July primary, Saturday 21 February, is printed as Monday 23 February.
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2026 } from './calendars.ts';
import { EXECUTIVE_YEAR_FILERS } from './offices.ts';

const PRIMARY = { date: '2026-07-21', kind: 'primary' } as const;
const WINDOW = 'Candidate Nomination Petitions & Papers February 23, 2026 – March 23, 2026';
const WRITE_IN = 'Nomination Papers for Write-In Candidates February 23, 2026 – May 22, 2026';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2026,
  contests: [],
  cases: EXECUTIVE_YEAR_FILERS.flatMap(([name, office]) => [
    {
      id: `az-2026-primary-${name}-window`,
      office,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: '2026-02-23', closesOn: '2026-03-23' }],
      quote: WINDOW,
    } as const,
    {
      id: `az-2026-primary-${name}-write-in`,
      office,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2026-05-22' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
